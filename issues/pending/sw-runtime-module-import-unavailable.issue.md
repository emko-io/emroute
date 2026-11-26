# Service-worker runtimes cannot load modules inside a worker (latent)

## Problem

`createEmrouteSW` builds an `Emroute` inside the service worker
(`src/service-worker/emroute.sw.ts:142`). Its runtime's `loadModule` goes
through `CacheRuntime` / `IdbRuntime` (:102-107), which use
`URL.createObjectURL` + `import()` (`runtime/cache.runtime.ts:69`,
`runtime/idb.runtime.ts:80`). The HTML spec disallows both inside a
`ServiceWorkerGlobalScope`:
- `URL.createObjectURL` is not available in service workers;
- `import()` is disallowed there for any URL.

Verified in Chromium (2026-11-24) with a minimal module service worker. It
reported `URL.createObjectURL is not a function` and
*"import() is disallowed on ServiceWorkerGlobalScope by the HTML
specification"*, even for a real URL.

## Why it's latent

`createEmrouteSW` defaults to `spa: "only"`, and in `only` mode
`Emroute.create()` builds no server renderers
(`core/server/emroute.server.ts:97-106`). So the worker never renders a page
and never calls `loadModule`. It breaks only if a consumer passes another mode
to `createEmrouteSW` to render inside the worker. `createEmrouteSW` was not
driven end to end with a non-default mode.

## Options

- Document that the service worker never renders, and reject non-`only` modes
  in `createEmrouteSW`.
- Or drop the `loadModule` overrides that can't work there.

Rendering in the service worker would need modules bundled into the worker
script, which is a design change.

## Severity

Won't/Could. There's no impact with the default configuration. This issue is a
record so that nobody builds on worker-side rendering assuming it works.
