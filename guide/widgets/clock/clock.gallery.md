# Clock

A wall clock that renders a complete timestamp on the server and starts
ticking once the browser hydrates it.

<!--==chunk:tags==-->

hydration, timer, shadow dom, no params

<!--==chunk:demo==-->

```demo caption="Ticking now"
{}
```

<!--==chunk:doc==-->

## How it works

`getData()` captures `new Date().toISOString()` — on the server under
`/html/` and `/md/`, in the browser under `/app/`. `renderHTML()` emits a
`<time datetime>` element carrying that instant, so the markup is already
correct before any JavaScript runs.

`hydrate()` then starts a one-second interval that rewrites the element's
text and `datetime` attribute, and `destroy()` clears the interval when the
widget leaves the DOM. Without JavaScript the clock still renders — it just
shows the moment the page was built.

## hydrate() must be idempotent

`hydrate()` is not called once per element. It runs after every render that
reaches the ready state, so a host calling the element's public `reload()`
gets a second call — while `destroy()` only runs when the element leaves the
DOM. Anything installed in `hydrate()` therefore has to be torn down at the
*top* of `hydrate()`, not just in `destroy()`.

That is what `stop()` is for here, and why `hydrate()` opens with it. Without
that line each `reload()` would strand the previous interval, and every
stranded one would keep writing to the same `<time>` node forever. Copy the
shape for any widget that registers a timer, listener or observer.

## Parameters

None. The widget takes no attributes.

The `anchor` attribute shown on the [Anchor & Highlight](anchor-demo) page
is not a widget parameter — emroute reads it off any widget host and turns
it into an `id`, so `:target` highlighting works without the widget knowing.

## Styling

`clock.widget.css` is scoped to the shadow root: it styles `:host` and the
inner `<time>`. The colour comes from `--brand-light`, which is inherited
from the host application, so the clock picks up your accent without being
told about it.
