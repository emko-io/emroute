# ADR-0020: Browser API Adoption Plan

**Status**: Living document
**Date**: 2026-03-15
**Updated**: 2026-03-15

## Context

emroute targets modern browsers (same baseline as `@scope`, `adoptedStyleSheets`,
Popover API). Several newer browser APIs align naturally with the framework's
architecture — shadow DOM widgets, SPA routing, overlay service — and could
replace manual implementations or unlock new capabilities with minimal code.

This document tracks which APIs to adopt, how, and in what order.

## APIs

### Container queries — tried twice, reverted (1.12.3). Opt-in only.

**Baseline**: Widely available (Chrome 105, Firefox 110, Safari 16)

Setting `container-type: inline-size` on every widget host — so consumers get
`@container` in companion CSS for free — was shipped in 1.3.4, reverted,
shipped again in 1.11.0, and reverted for good in 1.12.3.

`container-type: inline-size` implies **size containment**: the host can no
longer derive its width from its children. Widgets therefore collapsed to zero
width in flex and grid contexts unless sized from outside. `content-visibility:
auto` was removed at the same time — it collapsed off-screen widgets that had no
`contain-intrinsic-size`.

The version of this section written before 1.11.0 anticipated the mechanism and
misjudged its reach: it called intrinsic sizing an edge case needing a
`no-container` opt-out. In flex and grid layouts it is the common case.

Worth recording because it rules out the obvious fix: 1.12.2 moved the base
styles into `@layer emroute-base` precisely so companion CSS could override
them. That corrected cascade priority and changed nothing here — containment
alters layout semantics regardless of which rule wins the cascade.

The base `:host` styles are now `display: block` plus the `hidden` safeguard,
and nothing else. Widgets that want container queries opt in per widget:

```css
/* nav.widget.css */
:host { container-type: inline-size; }

@container (max-width: 600px) {
  .site-nav { flex-direction: column; }
}
```

---

### `:has()` + custom states — document

**Priority**: Medium (documentation only, no code changes)
**Baseline**: Widely available (Chrome 105, Firefox 121, Safari 15.4)

Combining `:has()` with the framework's custom states (`:state()`) enables
powerful layout-level styling from light DOM:

```css
/* Layout adapts when any child widget is loading */
.content:has(> widget-feed:state(loading)) {
  min-height: 400px;
}

/* Hide legend while chart has an error */
widget-chart:state(error) ~ .chart-legend {
  display: none;
}

/* Parent card highlights when its widget is ready */
.card:has(> widget-preview:state(ready)) {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}
```

No framework changes needed — this works today. Add examples to the styling
documentation.

---

### `AbortSignal.timeout()` — adopt

**Priority**: Medium
**Baseline**: Widely available (Chrome 103, Firefox 100, Safari 16)

Widgets already receive an `AbortSignal` in `getData()`. Adding a `timeout`
attribute lets consumers cap data fetches declaratively:

```html
<widget-feed timeout="5000"></widget-feed>
```

**Implementation**: In `ComponentElement`, compose the existing abort signal
with a timeout signal:

```ts
const timeout = this.getAttribute('timeout');
const signals = [this.abortController.signal];
if (timeout) signals.push(AbortSignal.timeout(Number(timeout)));
const signal = AbortSignal.any(signals);
```

Requires `AbortSignal.any()` (Chrome 124, Firefox 124, Safari 17.4).

---

### CSS anchor positioning — evaluate

**Priority**: Low
**Baseline**: Chrome 125, Firefox 131, Safari 18

The overlay service currently uses JavaScript for popover positioning relative
to trigger elements. CSS anchor positioning (`anchor-name`, `position-anchor`,
`position-area`) could replace this:

```css
.trigger {
  anchor-name: --my-trigger;
}

[data-overlay-popover] {
  position-anchor: --my-trigger;
  position-area: block-end span-inline-end;
}
```

**Consideration**: The overlay service already works and handles edge cases
(viewport overflow, stacking, animations). Anchor positioning simplifies the
common case but may not cover all scenarios. Evaluate when the overlay service
next needs changes.

---

### `CloseWatcher` — adopt

**Priority**: Medium
**Baseline**: Chrome 120, Firefox 132, Safari 18.2

Unified close signal for escape key and Android back button. The overlay
service likely handles escape via `keydown` listener — `CloseWatcher` provides
this plus platform back navigation:

```ts
const watcher = new CloseWatcher();
watcher.onclose = () => overlay.dismiss();
```

Replaces manual `keydown` listeners. Gives Android users back-button dismissal
for free.

---

## Decision

Container queries stay opt-in per widget — the framework sets no
`container-type` on hosts. Document `:has()` patterns. Evaluate the others as
opportunities arise.

## References

- Container queries: [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries)
- `:has()`: [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/:has)
- `AbortSignal.timeout()`: [MDN](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static)
- CSS anchor positioning: [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_anchor_positioning)
- `CloseWatcher`: [MDN](https://developer.mozilla.org/en-US/docs/Web/API/CloseWatcher)
- Code: `src/element/component.element.ts`, `src/overlay/overlay.service.ts`
