# `Emroute.create()` has no `logger` option, though the deprecation notice says to use it

## Problem

`setLogger()` is deprecated with the message *"Pass `logger` in Emroute.create()
config instead"* (`core/type/logger.type.ts:17-22`), and CHANGELOG.md (~:600)
says the same. The option was never added. Commit e9cdc9a added `logger` to
`PipelineOptions` only.

- The `Emroute.create()` config type (`core/server/emroute.server.ts:54-66`) has
  no `logger` field.
- The `Pipeline` is built without one (`:89-93`), so it falls back to
  `options.logger ?? defaultLogger` (`core/pipeline/pipeline.ts:80`), which is
  the no-op logger.
- `BootOptions` in `src/renderer/spa/emroute.app.ts` has none either.

So for anyone using `Emroute`, which is every documented setup, every
`logger.error` and `logger.warn` in the renderers is unreachable. That includes
widget render failures (`core/util/widget-resolve.util.ts:122`) and the widget
depth guard. Passing `{ logger }` to `Emroute.create()` compiles in JS, is
silently ignored, and logs nothing.

## Evidence (2026-11-24)

The same app was rendered two ways:
- through `Emroute.create({ logger })`: 0 logger calls;
- through `new Pipeline({ logger })` plus renderers built by hand: 3 depth
  warnings.

## Expected

The no-op default stays. That is a deliberate decision
(`issues/resolved/pluggable-logger.feature.md`). What's missing is a way to
supply a logger through the public entry points.

## Fix sketch

- Add `logger?: Logger` to the `Emroute.create()` config and pass it into
  `new Pipeline({...})`.
- Add it to `BootOptions` and forward it the same way.
- Add a test: a logger passed to `Emroute.create()` receives the warning from a
  failing widget.

## Severity

Should. It's a documented API that doesn't exist, and server-side diagnostics
are invisible to every `Emroute` user. The fix is small and additive.

---

## History check (2026-11-24)

Checked whether the missing option was deliberate. Nothing in the record says so:
1. **1.0.0, `pluggable-logger.feature.md` (CC-10):** a module-level logger
   with `setLogger()`, deliberately "no injection plumbing, no constructor
   options".
2. **e9cdc9a (2026-03-04), "Logger DI":** the module-level singleton was
   deleted. Its commit message says "inject via PipelineOptions", and
   `logger?: Logger` went into `PipelineOptions`. The same commit created
   `EmrouteConfig` and moved the `new Pipeline({...})` call, but forwarded
   only `runtime`, `contextProvider` and `moduleLoaders`.
3. **6229c8c (same day):** the deprecated `setLogger()` alias was restored
   with the text "Pass `logger` in Emroute.create() config instead", and
   1.8.0-beta.1's CHANGELOG states the same.

So the stated intent of 2026-03-04 was a `logger` option on
`Emroute.create()`. The 1.0.0 "no constructor options" stance applied to the
singleton design, which that commit removed. No ADR, issue or note argues
against the option. The past session transcripts couldn't be read, so this
rests on git and in-repo records only.

### Browser vs server (checked 2026-11-25)

The memory was that a unified logger was hard to make work in both places.
The record shows two separate things:
- **The hardkore `StructuredLogger`** (`~/Code/Work/emko/*/hardkore/.../logger.ts`)
  read `process.env.LOG_LEVEL` in its constructor, wrapped in a try/catch
  "for browser context where process is undefined". Its latest copy
  (project-teplo) drops the env read: entry points call `setMinLevel`, and
  the getInstance singleton is gone. That was a problem with that logger's
  implementation.
- **emroute's own browser debug logger** (`src/util/logger.util.ts`, from
  1.5.0) was gated by `localStorage` and was a different object from the
  server `Logger`. It was deleted in 2c4610d (2026-03-03) along with the old
  SPA code, one day before e9cdc9a.

The current `Logger` interface (`error`, `warn`) touches no environment. The
host supplies the implementation separately on the server and in the browser,
so the hardkore problem doesn't apply. hardkore's `StructuredLogger` already
satisfies the interface structurally. Nothing found ties the missing option
to that problem.

---

## Fix (2026-11-25)

**Fixed on branch `fix/emroute-create-logger-option`, commit b0e40b1. Not
merged; no version bump.**
- `Emroute.create()` config and `BootOptions` take `logger?: Logger` and
  forward it to the `Pipeline`, in the same style as `extendContext`. That's
  6 source lines; no exports changed.
- Added a CHANGELOG `[Unreleased]` entry and a `logger` row in the
  `guide/routes/server.page.md` options table.
- `test/unit/emroute.logger.test.ts` has 6 tests:
  - page `getData()` throwing (HTML, MD);
  - widget `getData()` throwing (HTML);
  - missing `<router-slot>` (HTML, MD);
  - output identical with and without a logger.

  With main's source the first five fail and the last one passes; on the
  branch all 6 pass.
- Byte-identity, no logger: 222 of 222 responses identical to main (guide
  sitemap plus fixtures, `/html/` and `/md/`). With a logger passed, output is
  also identical, and the logger received 49 calls.
- Suites: unit 773/0, integration 34/0, typecheck clean. Browser suites match
  main: none 75/0, leaf 15/0 (10 skipped), root 30/1 (the traverse bug), only
  52/0.

Deliberately not changed (each would change behaviour; separate decisions):
- the no-op default;
- the direct `console.*` calls in the server, `Pipeline`, runtime, SPA and
  service worker;
- ~~in `/md/`, a widget whose `getData()` throws is not logged~~. Fixed in a
  follow-up commit on the same branch (below).

**Follow-up commit 8095080:** `md.renderer.ts` now calls `logger.error` with
`[SSR MD] Widget "<name>" render failed` before returning
`renderMarkdownError(e)`, matching `/html/`.
- New test: it fails without the change and passes with it (7/7 in the file).
- Crawl without a logger: 220 of 222 responses identical to main. The other 2
  are `/html/server` and `/md/server`, which carry the new guide row. With a
  logger, output is identical, and it received 50 calls (49 before).
- Unit 774/0, integration 34/0, typecheck clean. Browser suites were not
  re-run for this commit.

**Fixed in 1.13.3** (2026-11-26), merged to `main` in 3556751.
