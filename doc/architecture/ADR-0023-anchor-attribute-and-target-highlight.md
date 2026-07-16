# ADR-0023: `anchor` Attribute and `:target` for Widget Highlighting

**Status**: Accepted
**Date**: 2026-07-16
**Decision Makers**: Development Team

## Context

An embedded, client-side assistant needs to point the user at something on the
current page — scroll a widget into view and make it visually stand out
("here's the course you asked about"). The assistant already has the two
capabilities it needs for everything else: it can call the same interactors the
UI's forms call (`action="/api/v1/do/something"` → the `doSomething` tool), and
it can navigate between routes. The one gesture it cannot express is *"draw the
user's eye to this specific element on the page I'm already on."*

The obvious shape for that gesture is a JavaScript API — expose the widget
instances behind their `<widget-*>` custom elements, let each widget declare an
action contract, enumerate the current route's widgets, and invoke a
`highlight()` method by an opaque id (opaque because DOM references cannot cross
a `postMessage` boundary to an iframe-hosted assistant). That path is real, but
it is large: it forces `ComponentElement.component` (`src/element/component.element.ts:56`)
to become public, introduces a per-widget action schema, a live catalog, an
id-lifetime protocol (every widget is destroyed and rebuilt on navigation per
ADR-0021's full-slot replace), a grant policy for which actions an untrusted
iframe may call, and JSON-serializable return-value constraints. All of that
buys a feature — arbitrary widget method invocation — that is not actually
required. The required feature is *highlight*, and highlight is not
widget-specific: it is generic DOM behavior (scroll into view, apply a visual
treatment) that no widget author should have to implement.

The platform already provides this behavior natively. A URL fragment
(`#some-id`) scrolls the matching element into view with no script, and the
`:target` CSS pseudo-class styles it. The SPA router already leaves this alone:
`EmrouteApp` bails out of interception on `event.hashChange`
(`src/renderer/spa/emroute.app.ts:67`), so a same-document fragment change
triggers the browser's native scroll and `:target` matching with zero emroute
involvement. What is missing is only a way to *put a stable, predictable id on a
widget* — especially from Markdown, where authors cannot write raw HTML
attributes.

Two constraints from the existing code bear on that:

- **SSR preserves the author's attribute string verbatim.** The widget host is
  re-emitted as `<${tagName}${attrs} ssr>` in `resolveWidgetTags`
  (`core/util/widget-resolve.util.ts:124`), so an `anchor="…"` attribute already
  survives to the rendered DOM — but spelled `anchor`, untranslated.
- **Unreserved attributes become params.** Both the SSR parser
  (`parseAttrsToParams`, `core/util/widget-resolve.util.ts`) and the client
  element (`connectedCallback`, `src/element/component.element.ts:227`) turn every
  non-reserved attribute into a `getData`/render param. So `anchor` would leak
  into `params` unless it is reserved (`RESERVED_ATTRS`,
  `core/util/html.util.ts:12`).

## Decision

Add highlighting as a **no-JS, native-browser convention**, not a JavaScript
API. Do not expose widget instances, do not add an action contract, do not build
a widget catalog inside emroute.

1. **Accept an `anchor` attribute on widget hosts.** Reserve `anchor` so it does
   not become a param. When present, emit `id="anchor-{value}"` on the host
   element — in the SSR host emission (`resolveWidgetTags`) and when applying
   attributes on the client (`ComponentElement.connectedCallback`). The value is
   an opaque string the author composes; for entity-in-a-loop rendering the
   author appends the entity's (already-prefixed, unique) uuid,
   e.g. `anchor="course-${course.id}"` → `id="anchor-course-<uuid>"`.

2. **Highlighting is `:target`.** The consumer styles
   `widget-name:target { … }` (or `[id^="anchor-"]:target { … }`) in their own
   CSS. Emroute ships no highlight visual — the app decides what "highlighted"
   looks like, exactly as it already decides the lifecycle `:state()` visuals.

3. **The gesture is fragment navigation.** To highlight, navigate to
   `#anchor-{value}`. The browser scrolls it into view and `:target` styles it.
   No emroute verb, no method call. An iframe-hosted assistant asks its host page
   to set the fragment; the host uses the platform (`location.hash` /
   `navigation.navigate`), and emroute's existing `hashChange` bypass leaves the
   native behavior intact.

4. **`anchor` is the Markdown-reachable spelling of `id`.** In `.page.html` an
   author can already write `id="anchor-foo"` directly. The `anchor` attribute
   earns its place in Markdown widget blocks, where raw HTML attributes are not
   available but params are: `{"anchor": "foo"}` → `id="anchor-foo"`.

### Scope boundary

Emroute owns the `anchor → id` translation **for widget hosts only**. Anchoring
plain Markdown content (a heading, a paragraph) is the Markdown renderer's
concern (emkoma). Emroute defines the `anchor-` id-prefix convention; it does not
render Markdown and does not translate anchors outside widget hosts.

## Consequences

### Positive

- **No client JavaScript required.** Works in `none` mode (static SSR, no bundle)
  as well as `leaf`/`root`/`only`. A plain link, a crawler, or a machine reading
  `/html/` can all deep-link to a widget.
- **No new API surface.** `ComponentElement.component` stays private; no action
  contract, no catalog, no grant policy, no id-lifetime protocol, no
  serialization rules. The iframe boundary is satisfied by shipping *nothing* JS
  across it — only a fragment string.
- **The visual stays the app's decision**, via a standard pseudo-class authors
  already know, consistent with the existing `:state()` styling convention.
- **Reload- and share-safe.** The highlight lives in the URL, so it survives
  reload and is shareable.
- **Assistant flow needs no new discovery mechanism.** The assistant already
  reads the `/md/` view; anchors appear there, and it navigates to them.

### Negative

- **The highlight is sticky and mutates the URL.** `:target` requires the
  fragment to remain in the URL, so the anchor persists until the next fragment
  navigation. For an assistant "look here" gesture this is arguably correct UX
  (it stays highlighted while the user looks), but it is a real behavior change
  from a self-clearing transient effect. A JS `:state(highlighted)` with a
  timeout would avoid the URL change at the cost of requiring JS and
  reintroducing a verb — explicitly rejected here.
- **This is highlight only.** Fragments cannot express widget-specific verbs. If
  a future need is genuine method invocation on a widget, that is a separate,
  larger design (the JS action path described in Context) — this ADR
  deliberately does not lay groundwork for it.
- **Anchor uniqueness is the author's responsibility.** Collisions are possible
  (the consumer owns `index.html` and may reuse an id). The `anchor-` prefix
  reduces but does not eliminate this; uniqueness in the entity-loop case comes
  from the uuid, not from emroute.

### Neutral

- On first SSR load with a fragment for a `lazy` widget below the fold, the host
  island is emitted before its content fills (`resolveWidgetTags` wraps rendered
  inner HTML in the host tag), so the scroll lands on an in-place element whose
  content arrives shortly after. Acceptable, and clean if the widget renders a
  skeleton.

## References

- Code: `core/util/widget-resolve.util.ts:124` (SSR host emission),
  `src/element/component.element.ts:227` (client attribute parsing),
  `core/util/html.util.ts:12` (`RESERVED_ATTRS`),
  `src/renderer/spa/emroute.app.ts:67` (`hashChange` bypass)
- Related ADRs: ADR-0021 (full-slot replace — why widgets/ids do not survive
  navigation), ADR-0019 (`:state()` styling convention parallel)
- External: `:target` pseudo-class; URL fragment navigation

## Notes

Alternative considered and rejected: a JavaScript widget API — public
`component` access, per-widget `actions` contract, `app.widgets()` catalog, and
`app.highlight(id)` / `invoke(id, action, args)` over a `postMessage` bridge with
opaque ids and a grant policy. Rejected because it solves a problem the product
does not have (arbitrary widget method invocation) and violates the no-JS-first,
native-browser-functionality goal for the single gesture actually needed. The
seam is recorded here: verb #2, if it is widget-specific, brings back the schema,
the catalog, the grant policy, and component exposure together — it is not a
small extension of this decision.
