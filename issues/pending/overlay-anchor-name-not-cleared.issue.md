# Overlay popover attaches to a stale anchor after opening on a second element

## Problem

`popover()` sets `anchor-name: --overlay-anchor` inline on each anchor element
(`src/overlay/overlay.service.ts:432-434`) and never removes it, neither from
the previous anchor nor on close (`closePopover()` :487, `hidePopoverImmediate()`
:469). After the popover has been opened on two elements, both carry the same
anchor name. CSS anchor positioning resolves a duplicated name to the **last**
element in tree order. So a popover opened on an anchor that comes earlier in
the DOM is positioned next to the stale, later one.

This is the default path in every browser that supports anchor positioning
(`supportsAnchor`, :166).

## Evidence (2026-11-24, Chromium)

Anchor X was opened first, then anchor Y, which is earlier in the DOM. Y's
bottom-left is at (20,41), but the popover rendered at (401,325), X's position.
X still had `anchor-name: --overlay-anchor`.

## Fix sketch

Keep the current anchor in the service closure. Remove its `anchor-name`
before assigning the name to a new anchor, and in `closePopover()` and
`hidePopoverImmediate()`:

```ts
let currentAnchor: HTMLElement | null = null;
currentAnchor?.style.removeProperty("anchor-name");
currentAnchor = options.anchor;
```

Add a browser test: open on X, close, open on Y (earlier in the DOM), and
assert that the popover sits under Y.

## Severity

Should. The popover appears next to the wrong element after ordinary use, on
the default code path.
