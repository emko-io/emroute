# Preact Counter

A counter whose interactive layer is a Preact component, mounted into
server-rendered markup on hydrate.

<!--==chunk:tags==-->

hydration, third-party ui, dynamic import, params

<!--==chunk:demo==-->

```demo caption="Default"
{}
```

```demo caption="Custom start and label"
{"start": "12", "label": "taps"}
```

<!--==chunk:doc==-->

## How it works

`renderHTML()` writes a disabled button holding the start value — a real,
readable placeholder rather than an empty mount point. `hydrate()` then
`import()`s Preact and `preact/hooks` on demand, clears the placeholder and
renders a stateful `Counter` into the shadow root.

The dynamic import matters: nothing about Preact is fetched for a visitor
who never hydrates the widget. Under `/md/` the widget collapses to a single
italic line and no third-party code is involved at all.

This is the pattern for wrapping any component library. emroute owns the
route, the SSR output and the element lifecycle; the library owns whatever
happens inside `hydrate()`.

## Parameters

- `start` — initial count, as a string. Defaults to `0`.
- `label` — noun rendered next to the count. Defaults to `clicks`.

## Requirements

The compiled module imports `preact` and `preact/hooks` as bare specifiers.
Your import map (or bundler) has to resolve them — this guide maps both to
`esm.sh`. Everything else the widget needs is already inside the file.
