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

---

## Resolution (2026-11-17)

- **Verdict:** Half by design, half real but minor.
- **MoSCoW:** Could (fixed-point check only); Won't (logger default).

Two separate requests; they get different answers.

**Silent by default: by design, Won't.** The no-op default logger is the
decision recorded in `issues/resolved/pluggable-logger.feature.md` and in
`core/type/logger.type.ts`. The framework does not write to the console on a
host's behalf; a host that wants the warning passes `logger`. Special-casing
one message to `console.warn` would be an exception to a rule that has none.

**Re-resolving a widget's own output: real, Could.** `resolveRecursively`
(`core/util/widget-resolve.util.ts`) is unchanged, and a widget whose
`renderMarkdown()` returns its own fence does run ten times. The work is
bounded by `MAX_WIDGET_DEPTH`, the output is correct, and returning your own
fence is unusual, so this is a cost, not a fault.

If it is ever touched, the change is a fixed-point check: when `resolve()`
returns the block it was given, stop. That is a string comparison at depth 1.
Name-and-params cycle tracking along the chain is more machinery than the
problem has earned; the depth guard already terminates real cycles.

Whether "a widget renders as itself under `/md/`" is a supported pattern
stays undecided. Nothing here needs the answer.

---

## Verification and fix (2026-11-24)

**Re-verified, with a worse case than filed.**
- In `/html/`, a widget whose `getData()` rejects, or an unknown widget, makes
  `resolve()` return the original tag (`core/util/widget-resolve.util.ts`).
  That tag has no `ssr` attribute, so every depth resolves it again.
- A failing widget therefore ran `getData` **10 times per request**: 52 ms
  became 512 ms with a 50 ms failing upstream. It logged the error 10 times and
  ended with a false "possible circular dependency" warning.
- The browser fixture's `/about` already contains a failing widget.

Corrections:
- **The Workaround above and the 2026-11-17 resolution are wrong:**
  `Emroute.create()` has no `logger` option, so "pass a logger" does nothing
  (measured: 0 calls). Filed separately as
  `emroute-create-logger-option-missing.issue.md`.
- The resolution's fixed-point check helps HTML only in the failing and
  unknown cases. An HTML widget that renders its own tag still hits the depth
  limit, because the injected host `<style>` makes its output differ from the
  tag.

**Fixed on branch `fix/widget-depth-fixed-point`, commit 9419bdf. Not merged;
no version bump.**
- `resolveRecursively` takes an optional `source` accessor and stops
  descending when a widget resolves to exactly its source text.
  `resolveWidgetTags` passes the matched tag; the markdown renderer passes
  `block.fullMatch`.
- 5 new unit tests. 4 fail without the fix; the fifth, a 3-level chain, guards
  that output stays unchanged.
- 222 responses (every guide sitemap page and every browser-fixture route,
  `/html/` and `/md/`, 154 resolved widget hosts) are byte-identical before and
  after, with the clock frozen.
- Suites: unit 772/0, integration 34/0, isolation 16/1 (the deliberately red
  test), browser none 75/0, leaf 15/0, root 30/1 (the traverse bug), only 52/0.
  All identical to main except the new tests.

**Fixed in 1.13.3** (2026-11-26), merged to `main` in 3556751.
