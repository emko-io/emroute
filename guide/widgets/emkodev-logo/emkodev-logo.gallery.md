# emkodev Logo

The emkodev mark as inline SVG, with every colour role exposed as an
attribute and no JavaScript involved at any point.

<!--==chunk:tags==-->

svg, no javascript, params, theming

<!--==chunk:demo==-->

```demo caption="Default"
{}
```

```demo caption="Small"
{"size": "64"}
```

```demo caption="Recoloured"
{"frame": "#12263a", "accent": "#f2d492", "signal": "#7bd389", "outline": "#000033", "size": "6rem"}
```

<!--==chunk:doc==-->

## How it works

The artwork lives in `emkodev-logo.widget.html` as a single
`<template id="logo">`. Its path data is the Figma export copied through
verbatim — no coordinate was rounded, refitted or approximated, because a
logo that is "almost" the right shape is the wrong shape. Two things were
changed: the `viewBox` is cropped to the mark itself
(`326 60 861 861`, the rounded square) instead of the 1512×982 Figma page,
and the white page-background rectangle is gone. Every `fill` and `stroke`
literal was replaced by a `<slot>`.

`renderHTML()` calls `experimentalUseTemplate(context.files.html, "logo")`
once and fills those slots with the requested colours, each passed through
`escapeHtml()` first — the values arrive from host attributes, so they are
untrusted text landing inside attribute values. Nothing else happens: there
is no `getData()`, no `hydrate()`, no client state. The widget renders
identically under `/html/` with JavaScript disabled and under `/app/`.

The four `<mask>` elements are kept. They are not export scaffolding: each
one clips the thin half-transparent black inner stroke that Figma drew on
the glyph shapes, and dropping them visibly changes the mark.

## Parameters

- `frame` — the rounded square behind the glyphs. Defaults to `#603A68`.
- `accent` — the pink shapes: the dot, the tick and the arc. Defaults to
  `#F7A6A6`.
- `signal` — the green shapes: the chevron and the bar. Defaults to
  `#67C079`.
- `outline` — ink of the inner stroke drawn on every glyph, rendered at
  half opacity. Defaults to `black`.
- `size` — width and height of the square mark. A bare number is read as
  pixels (`size="64"` → `64px`); anything else is used as written
  (`size="6rem"`). Defaults to `8rem`.

## Under /md/

`renderMarkdown()` returns `[:e]` — the mark written out in the four
characters it is drawn from. That is the whole markdown representation:
a reader piping `/md/` into a terminal gets the logo's name in its own
notation instead of a hundred kilobytes of path data.

## Size

Preserving the export exactly costs bytes: the compiled module is around
110 KB, nearly all of it one glyph's inner-stroke outline. That is a
deliberate trade — the mark is correct to the coordinate. If you need a
lighter asset for body text, use `[:e]` or a separately drawn favicon
rather than a simplified copy of this file.
