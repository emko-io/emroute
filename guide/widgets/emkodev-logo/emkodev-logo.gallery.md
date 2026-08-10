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

```demo caption="Outlined"
{"outline": "#001a66", "outline-width": 6, "size": "6rem"}
```

```demo caption="Recoloured"
{"frame": "#12263a", "accent": "#f2d492", "signal": "#7bd389", "size": "6rem"}
```

<!--==chunk:doc==-->

## How it works

The artwork lives in `emkodev-logo.widget.html` as a single
`<template id="logo">`: a rounded rect for the frame and two paths for the
glyphs. Its path data is the export copied through verbatim — no coordinate
was rounded, refitted or approximated, because a logo that is "almost" the
right shape is the wrong shape. Every `fill` literal was replaced by a
`<slot>`.

`renderHTML()` calls `experimentalUseTemplate(context.files.html, "logo")`
once and fills those slots with the requested colours, each passed through
`escapeHtml()` first — the values arrive from host attributes, so they are
untrusted text landing inside attribute values. Nothing else happens: there
is no `getData()`, no `hydrate()`, no client state. The widget renders
identically under `/html/` with JavaScript disabled and under `/app/`.

## Parameters

- `frame` — the rounded square behind the glyphs. Defaults to `#0044FF`.
- `accent` — the arc and the dot. Defaults to `white`.
- `signal` — the chevron and the bar. Defaults to `#D4FD41`.
- `outline` — stroke drawn around every glyph. Defaults to `none`, so no
  outline is painted and it costs nothing when unused. Set it to any colour
  to turn it on.
- `outline-width` — weight of that stroke, in viewBox units, so it stays
  proportional at any `size`. Defaults to `2`. Ignored while `outline` is
  `none`.
- `size` — width and height of the square mark. A bare number is read as
  pixels (`size="64"` → `64px`); anything else is used as written
  (`size="6rem"`). Defaults to `8rem`.

## Under /md/

`renderMarkdown()` returns `[:e]` — the mark written out in the four
characters it is drawn from. That is the whole markdown representation:
a reader piping `/md/` into a terminal gets the logo's name in its own
notation instead of twelve kilobytes of path data.

## The outline is a stroke, not geometry

The export originally carried the outline as a second, offset copy of each
glyph — two extra filled paths that cost 25 KB, three times the shapes they
traced. Painting it with `stroke` and `paint-order="stroke fill"` instead
costs 114 bytes of markup, turns it off by default, and scales with the
viewBox, so it holds its weight at 16 px as well as at 256 px. A baked
offset does not: it thins away as the mark shrinks.

That, plus dropping the page background, took the file from 110 KB to
under 13 KB with no visible change to the mark.
