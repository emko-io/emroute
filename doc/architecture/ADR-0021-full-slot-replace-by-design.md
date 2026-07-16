# ADR-0021: Full-Slot Replace by Design — No Partial Layout Re-rendering

**Status**: Accepted
**Date**: 2026-07-03
**Decision Makers**: Development Team

## Context

`EmrouteApp` renders exactly one `<router-slot>` in the shell (`src/element/slot.element.ts`
is a no-op marker element; `EmrouteApp` queries it once in `initialize()` and never
re-queries it). On every client-side navigation, `SsrRenderer.renderPage()`
(`core/renderer/ssr.renderer.ts`) re-runs `getData`/`renderHTML` for the *entire*
matched route hierarchy — root through leaf — and stitches the results into one
flat string. `injectSlot` replaces each `<router-slot pattern="X">` placeholder
with its child's content rather than wrapping it, and `stripSlots` removes
whatever's left, so nested slot boundaries never survive past server-side string
composition. The client then does a single `this.slot.setHTMLUnsafe(content)`
(`src/renderer/spa/emroute.app.ts`).

The consequence: every navigation tears down and rebuilds the full routed
subtree, including layout levels that didn't logically change (e.g. navigating
between two posts under the same `/blog/:slug` layout destroys and rebuilds the
layout's own DOM, along with any widgets living inside it, losing their live
client state).

The question raised: could the router preserve layout DOM across navigation and
only replace the leaf, the way Next.js App Router avoids re-rendering layouts?

## Decision

No. `EmrouteApp` will continue to replace the full routed subtree on every
navigation. This is the deliberate design, not a gap to close.

Implementing partial re-render would require the router to track render
identity across navigations — diffing hierarchy segments by pattern, deciding
an invalidation policy, keeping nested `<router-slot>` elements alive as real
DOM with stable identity, and re-plumbing SSR adoption and view transitions
around per-segment boundaries. `routeInfo.params` is currently one shared
object passed to every ancestor's `getData` call; segments have no declared
dependency on which params they actually care about, so the only viable
invalidation rule would be pattern-identity ("same ancestor pattern ⇒ assume
unchanged"), which is a real semantic change that silently stops re-running an
ancestor's `getData` on some navigations. That's exactly the kind of hidden
state and blurred responsibility boundary ADR-0008 already rejected for data
caching, and ADR-0012 already rejected for router-level mode logic.

The router's job is matching URLs to components and orchestrating render — not
tracking DOM identity across navigations.

**The escape hatch is two independent mechanisms, both already in place —
neither requires framework changes:**

1. **Widget-internal navigation never reaches the router.** `EmrouteApp`'s
   `navigate` listener explicitly bails out on hash changes —
   `if (event.hashChange) return;` (`emroute.app.ts:67`) — and plain client
   state changes (a tab click toggling visibility, no navigation event at all)
   never touch the Navigation API in the first place. A widget that implements
   its own tabs, accordions, or wizard steps via hash fragments or internal
   state is therefore *never* torn down by page navigation, because
   `handleNavigation()` never runs and `this.slot` is never touched. This holds
   **regardless of where the widget lives** — nested three layouts deep inside
   routed content or standalone in the shell. Nothing about widget placement
   is required for this case; it already works because the router deliberately
   doesn't consider hash/in-widget state changes to be navigation.

2. **Widgets that must survive an actual pathname change** — the user
   navigating from one route to a genuinely different one — are a different
   problem. A real route change always replaces the full `<router-slot>`
   content, so anything inside it is destroyed no matter how self-contained
   its internal state is. The only way to survive *that* is to live outside
   the slot entirely: in the shell (`index.html`). `ComponentElement
   .connectedCallback()` fires once when the browser parses the shell HTML,
   and since `handleNavigation()` only ever touches `this.slot.innerHTML`, a
   shell-level widget is never disconnected or reconnected by client-side
   navigation. Persistent nav bars, cart badges, audio players — anything that
   must outlive an actual route change — should be built this way.

In short: **surviving a click inside the widget is free; surviving a change of
route is not**, and only the second case requires a placement decision.

## Consequences

### Positive

- **No hidden render-identity tracking**: the router stays a pure
  match-and-render pipeline, consistent with ADR-0008's boundary (router
  matches and renders, components own their own lifecycle/state).
- **No invalidation ambiguity**: nothing silently skips re-running `getData`
  based on a pattern-identity heuristic that could be wrong for a given route.
- **Two simple, teachable rules instead of a framework feature**: internal
  widget navigation (tabs, accordions) is free by construction; surviving a
  real route change means living in the shell. No diffing logic, no
  invalidation policy to learn.
- **Zero new code**: both mechanisms work today; no changes to
  `ssr.renderer.ts`, `html.renderer.ts`, `md.renderer.ts`, or `EmrouteApp`.

### Negative

- **A widget's internal navigation must stay internal.** If a tab's content
  needs its own shareable/bookmarkable URL (a real pathname, not a hash), it
  has to become an actual route — at which point it's a page navigation again
  and loses the free survival property.
- **Widgets inside routed content still get torn down on an actual route
  change**, even if nested deep in an unchanged layout, if their own state
  changes don't stay contained to hash/internal transitions. There's no
  partial credit for "mostly unchanged" layouts short of moving the persistent
  part to the shell.
- **Shell-level widgets are SSR-less**: `resolveWidgetTags` only runs against
  routed page/layout content, never against the shell. A shell widget gets no
  `ssr` attribute, no `exposeSsrData`, no server-rendered markup — it's pure
  CSR, hydrating on first `connectedCallback`. Consumers moving a widget from
  a page into the shell to get persistence trade away its SSR pass.
- **Only applies to `root`/`only` modes.** `leaf` mode has no client router —
  every navigation is a full page load, so neither mechanism applies there.

### Neutral

- The `isLeaf` field on `ComponentContext` and the `pattern` attribute
  round-trip through SSR composition remain purely a server-side stitching
  concern — no client-visible nested slot identity is implied by their
  existence.

## Notes

If an application genuinely needs React/Preact-style fine-grained
reconciliation — persistent component trees that survive route changes,
virtual-DOM diffing, fully independent client-side routing — emroute is not
trying to become that. Two honest options exist, and both are already
supported without any change to the router:

- Use React/Preact/etc. directly for the whole app, outside emroute's routing
  model entirely.
- Embed that framework **inside a widget's shadow DOM** and let it own
  whatever internal navigation/reconciliation it wants there. `ComponentElement`
  imposes no opinion on what happens inside a widget's boundary — only on how
  the widget itself is loaded, hydrated, and (if placed outside
  `<router-slot>`) whether it survives a page-level route change. This is the
  same boundary ADR-0005 draws for widgets generally: emroute owns matching
  URLs to components and orchestrating SSR; what a widget renders inside
  itself is its own business.

Building general-purpose reconciliation into the router itself would mean
re-implementing a large slice of what those frameworks already do well,
inside a router whose stated job (ADR-0008, ADR-0012) is deliberately
narrower. Not worth it.

## References

- Code: `core/renderer/ssr.renderer.ts` (`renderPage`, `injectSlot`, `stripSlots`)
- Code: `src/renderer/spa/emroute.app.ts:67` (`if (event.hashChange) return;` —
  hash navigation is explicitly excluded from interception)
- Code: `src/renderer/spa/emroute.app.ts` (`handleNavigation`)
- Code: `src/element/slot.element.ts` (`RouterSlot`)
- Code: `src/element/component.element.ts` (`connectedCallback`)
- Related: ADR-0005 (Unified Component-Widget Model) — widgets as the
  independent, self-contained unit this escape hatch relies on
- Related: ADR-0008 (No Data Caching in the Router) — same "router matches and
  renders, components own their lifecycle" boundary
- Related: ADR-0012 (Keep It Simple) — router behavior stays orthogonal to
  server/bundling concerns; no mode-specific navigation logic
