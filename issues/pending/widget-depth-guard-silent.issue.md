# Widget depth guard is silent by default and re-resolves render output

## Problem

`resolveRecursively` re-parses the **output** of `resolve()`, so a widget whose
`renderMarkdown()` returns a fence for itself is re-resolved at every depth until
the guard trips. There is no cycle or fixed-point detection — only a depth
counter — and the guard's sole signal is `logger.warn`, which is a no-op unless
the host opted into a logger.

The result is a widget that resolves 10 times instead of once, emits nothing, and
returns output that looks plausible. Nothing distinguishes "this widget renders as
itself" (a fixed point, arguably legitimate) from "these widgets nest in a cycle"
(a bug the guard exists to catch).

This is not hypothetical. Instrumenting a widget's `renderMarkdown()` to return
its own fence and requesting a page with 3 such fences produced **30
`renderMarkdown()` calls (exactly 10 per fence) and zero log lines** — the three
fences resolve independently via `Promise.all`, each its own 10-deep chain, so the
cost is linear in fence count rather than exponential. The final `/md/` body was
clean and round-trippable; the only symptom is 10x the work, invisibly.

## Where

`core/util/widget-resolve.util.ts` — `resolveRecursively()` recurses on rendered
output (~line 42):

```typescript
let rendered = await resolve(widget);
rendered = await resolveRecursively(rendered, parse, resolve, replace, depth + 1, logger);
```

The guard at the top of the same function is the only backstop
(`MAX_WIDGET_DEPTH = 10`, line 15):

```typescript
if (depth >= MAX_WIDGET_DEPTH) {
  logger.warn(
    `Widget nesting depth limit reached (${MAX_WIDGET_DEPTH}). ` +
      'Possible circular dependency or excessive nesting.',
  );
  return content;
}
```

That `logger.warn` reaches a no-op by default:

- `core/type/logger.type.ts:15` — `export const defaultLogger: Logger = { error: noop, warn: noop };`
  ("Default: no-op (silent degradation)")
- `core/pipeline/pipeline.ts:65` — `this.logger = options.logger ?? defaultLogger;`
- `core/renderer/ssr.renderer.ts:35` — `this.logger = pipeline.logger;`

So unless a `logger` is passed to `Emroute.create()`, hitting the depth limit
produces no output on any channel, not even stderr.

## Expected

Two separable changes:

1. **Detect cycles by identity, not just depth.** Track the widget name (and
   ideally params) along the resolve chain. Re-entering the same widget is either
   a fixed point to stop at cheaply, or a genuine cycle to report — both are
   answerable at depth 1 rather than depth 10.

2. **Give the depth guard a signal that survives the default config.** A
   diagnostic-only guard whose only output is `warn` is inert for any host that
   has not opted into a logger, which is the default. Silent degradation is
   reasonable for expected-but-recoverable conditions; "possible circular
   dependency" is a bug report and should be hard to miss. `console.warn` as the
   default for this branch, or a non-silent default logger, would both work.

Worth deciding explicitly whether a widget rendering as itself is *supported*. It
currently works — the guard bails and returns the fence unresolved, which is
exactly the fence the author wanted — but it works by exhausting a safety net
rather than by design. It is a plausible thing to want: it keeps a widget's
identity and params intact through the SSR-markdown target instead of flattening
them to lossy prose, which matters when the `/md/` consumer is a client that could
re-hydrate the fence.

## Impact

Silent 10x amplification of `getData()` + `renderMarkdown()` for any
self-referential widget. Harmless where `getData()` returns `null`; ten redundant
fetches per fence per request for any data-backed widget, with no diagnostic
anyone would notice without instrumenting their own widget code.

More broadly, every depth-limit hit in production is currently undetectable under
the default configuration.

## Workaround

Pass a real `logger` to `Emroute.create()` — this makes the existing warning
observable, though it does not reduce the redundant work.
