# FetchRuntime imports modules as blob: URLs, so their own imports cannot resolve

## Problem

`FetchRuntime.loadModule()` fetches a module's source text, wraps it in a
`Blob`, and `import()`s the resulting object URL. A module's import specifiers
resolve against the URL it was loaded from — and a `blob:` URL is opaque, so it
is not a usable base. Any non-relative import inside the module throws.

Route modules always import at least `@emkodev/emroute`, and a built bundle has
that rewritten to a real path like `/emroute.js`. So in practice *every* route
module fails to load through this runtime:

```
Failed to resolve module specifier "/emroute.js".
Invalid relative url or base scheme isn't hierarchical.
```

The module is fetched from a perfectly good URL and then deliberately thrown
away in favour of one that cannot resolve anything.

## Where

`runtime/fetch.runtime.ts:48-59`:

```typescript
override async loadModule(path: string): Promise<unknown> {
  const url = `${this.origin}${path}`;
  const response = await fetch(url);
  const js = await response.text();
  const blob = new Blob([js], { type: "application/javascript" });
  const objectUrl = URL.createObjectURL(blob);
  try {
    return await import(objectUrl);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
```

`url` on line 49 is already the correct absolute URL. Lines 50-53 replace it
with a blob whose base is unusable.

Reached from `src/renderer/spa/emroute.app.ts:309`, which registers
`loaders[path] = () => runtime.loadModule(absolute)` for every route — so this
is on the path of every client-side navigation in `root` and `only` mode.

## Repro

Observed on 2026-07-27 in a consumer app (emko-cloud) on emroute 1.13.1, in
`spa: "root"`, driving a real Chromium:

1. Build client bundles; the emitted route modules import `/emroute.js`.
2. Boot the SPA and navigate client-side to any route.
3. The route never renders; the console carries the specifier error above.

Any module with a bare or root-relative import reproduces it. A module whose
only imports are relative (`./foo.js`) also fails, because a relative specifier
needs a hierarchical base too.

## Expected

Import the served URL directly, so the module keeps its real base:

```typescript
override async loadModule(path: string): Promise<unknown> {
  return await import(`${this.origin}${path}`);
}
```

That also drops the `Blob`, the object URL, and the revoke.

If the indirection exists to force cache-busting or to apply a transform before
evaluation, it needs a different mechanism — a query parameter, or rewriting
specifiers to absolute URLs before blobbing. As written the trade is not
available: nothing that imports anything can load this way.

## Impact

`FetchRuntime` is the browser-side runtime for `spa: "root"` and `spa: "only"`,
so this makes client-side route loading unusable for any app whose route
modules import anything — which is all of them, since a `.page.ts` must import
`PageComponent`.

It is invisible in `none`/`leaf` mode (no client router) and invisible on the
server (`BunFsRuntime` and `UniversalFsRuntime` have their own `loadModule`
that imports real paths). It is also invisible until a route module is actually
loaded client-side, so a first SSR paint looks fine and only navigation breaks.

`CacheRuntime` and `IdbRuntime` should be checked for the same pattern.

## Workaround

Consumers can override the prototype before booting:

```typescript
FetchRuntime.prototype.loadModule = async function (path: string) {
  return await import(new URL(path, location.origin).href);
};
```

## Secondary issue in the same function

`URL.revokeObjectURL(objectUrl)` runs in a `finally` that fires as soon as
`import()` resolves. That is safe only because the module graph is already
fetched by then; a dynamic `import()` inside the loaded module that resolved
against the blob URL would find it revoked. Moot once the blob is gone.

## Test status

No existing test covers `FetchRuntime.loadModule` against a module that has
imports. A regression test should load a module whose source contains
`import { X } from "/some.js"` and assert it evaluates.

Verified: `test/unit/fetch.runtime.test.ts:335-354` is the only `loadModule`
test, and its fixture is `export const name = "test";` — no imports. The claim
above holds.

---

## Verification (2026-07-29)

Reviewed against the source on `feat/guide-vps-deploy` at 1.13.1, with the
blob behaviour re-tested in a real Chromium via Playwright.

### Confirmed

- `runtime/fetch.runtime.ts:48-59` matches the excerpt above exactly.
- The blob-base failure is real. A `blob:` URL is a cannot-be-a-base URL, so
  specifier resolution against it throws. Reproduced directly, against a real
  static server, with the error text quoted above appearing verbatim:

  | module source | result |
  | ---- | ---- |
  | `import { X } from "/dep.js"` | `THREW: Failed to resolve module specifier "/dep.js". Invalid relative url or base scheme isn't hierarchical.` |
  | `import { X } from "./dep.js"` | `THREW:` same error |
  | `import { X } from "http://localhost:8731/dep.js"` | OK |
  | no imports | OK |

  Importing the served URL directly (the proposed fix) also returns OK, so the
  fix works for this runtime.
- `src/renderer/spa/emroute.app.ts:309` registers
  `loaders[path] = () => runtime.loadModule(absolute)` as described, so route
  modules in `root`/`only` do go through this method.
- The same blob pattern exists in `runtime/cache.runtime.ts:62` and
  `runtime/idb.runtime.ts:75` — and additionally in
  `runtime/bun/sqlite/bun-sqlite.runtime.ts:70`, which this issue does not
  mention.
- The `finally`-revoke observation is accurate.

### Refuted — the stated blast radius

The claim that *every* route module fails does not hold, and the premise behind
it is wrong.

- **There is no specifier rewriting anywhere in the codebase.**
  `server/build.util.ts:114-137` maps the emroute specifiers through an
  **import map** (`EMROUTE_EXTERNALS` → `paths.emroute`). The module keeps the
  bare specifier `@emkodev/emroute`; nothing rewrites it to `/emroute.js`.
  Fixture route modules confirm this, e.g.
  `test/browser/fixtures/routes/profile.page.ts:1`.
- **Bare specifiers resolve fine from a blob module.** Import-map lookup does
  not require a hierarchical base. Same browser run as above, with
  `{"imports": {"@emkodev/emroute": "/dep.js"}}` on the page:

  | module source | result |
  | ---- | ---- |
  | `import { X } from "@emkodev/emroute"` (in import map) | **OK** |
  | `import { X } from "some-unmapped-pkg"` | THREW |
  | `import { X } from "/dep.js"` | THREW |

- **`bun test test/browser/root` is 30 pass / 1 fail**, including tests that
  SPA-navigate and load route modules through this exact code path
  (`hydration.test.ts:210`, `:407`, `:441`). The one failure is the
  pre-existing cross-base back-navigation stale-DOM bug, which has its own
  issue file and is documented in commit 3bff606 as staying red until fixed —
  unrelated to module loading. If the "every route module fails" claim were
  true, all 31 would fail.

So the reasoning "a `.page.ts` must import `PageComponent`, therefore all of
them break" is backwards: that import is precisely the case that works.

### Corrected scope

The defect is real but narrower. `loadModule` fails only for a module whose
imports include:

- a root-relative specifier (`/foo.js`), or
- a relative specifier (`./foo.js`), or
- a bare specifier absent from the page's import map.

A module importing only import-mapped bare specifiers — which is the shape the
emroute build produces — loads correctly today. The observed emko-cloud failure
is therefore not framework-wide; the likely cause is a root-relative or
relative import in that app's own modules, or a missing import-map entry.

### Caveat on the proposed fix

Importing the served URL works for `FetchRuntime`, but does **not** transfer to
`IdbRuntime` — module bytes live in IndexedDB and there is no URL to import.
`CacheRuntime` is addressed by a fake URL in a SW cache, so it would need a
service worker to serve it. The "check them for the same pattern" note should
say that the fix cannot simply be shared across the three.

### Still worth fixing

Dropping the blob for `FetchRuntime` is a strict improvement: it removes an
unnecessary fetch-plus-wrap, restores a usable base URL, and removes a
constraint on consumer module authoring that nothing documents. It just is not
the cause of a total outage, and the issue should not be prioritised as one.

---

## Second consequence: module identity (2026-08-01)

The same lines have an effect this issue does not mention. A blob URL is not
just an unusable *base* — it is also a fresh *identity* on every call. ESM
caches evaluated modules by URL, so minting a new object URL per `loadModule`
means the cache never hits and the module is re-fetched and re-evaluated every
time.

That compounds with `ComponentElement.connectedCallback`, which invokes the
lazy loader per element (`src/element/component.element.ts:205-208`) rather
than once per tag name. So N widget elements of the same type cost N fetches
and N module evaluations.

### Measured

A page with three `<widget-spike>` elements under `spa: "only"`, driving a real
Chromium, with a module-scope counter pushed to `globalThis`:

```
fetchesOfWidgetModule: 4
moduleEvals:           4
```

Four, not one — one for the pipeline's own widget resolution plus one per
element. Each copy reported `moduleSeq=2`, i.e. each element got a private
module scope whose counter had only ever been incremented by its own instance.

### Why it matters

- **Module-level state is per element, not shared.** A widget module that
  memoises a parsed template, a `CSSStyleSheet`, or a lookup table at module
  scope gets one copy per element and silently loses the sharing it was written
  for. Nothing documents this, and it looks like a correctly-shared cache in
  every server-side test.
- **The whole import graph is re-evaluated N times.** A widget that imports a
  charting or drag library pays for it once per instance on the page.
- Per-element instance *isolation* still holds — mutating one element's
  attributes left its siblings untouched — but it holds by accident of the
  duplication, not because instances are separated within one module.

### Interaction with the fix

Importing the served URL directly, as `## Expected` proposes, fixes this too:
ESM dedupes by URL, so the module evaluates once no matter how many elements
mount. The caveat in `## Caveat on the proposed fix` is unchanged — `IdbRuntime`
has no URL to dedupe on, so it would need its own module cache keyed by path
rather than relying on the loader.

Worth fixing `ComponentElement` independently regardless: caching the resolved
component class per tag name would collapse N loader calls to one even while
the blob remains.

---

## Resolution (2026-11-17)

- **Verdict:** Confirmed defect, narrower than filed.
- **MoSCoW:** Should.

The 2026-07-29 and 2026-08-01 sections stand; nothing in
`runtime/fetch.runtime.ts:48-59` has changed. Two generic consequences, both
independent of the app that first hit it:

1. A module loaded through `FetchRuntime` cannot use a relative or
   root-relative import. Nothing documents that constraint.
2. Each `loadModule()` call mints a new module identity, so a widget module is
   fetched and evaluated once per element and module-scope state is not
   shared. `.claude/mode-matrix-and-cost.md` §5 measured this as most of the
   remaining per-navigation request count.

The "every route module fails" claim remains refuted; the consumer's outage
was its own import shape, and no fix is owed for that.

Scope when fixed: `FetchRuntime.loadModule()` becomes `import(url)`. Nothing
else.

- `IdbRuntime`, `CacheRuntime` and `BunSqliteRuntime` keep the blob. They have
  no URL to import, and their modules are single merged files.
- No per-tag cache in `ComponentElement`. With a real URL the browser's module
  map already dedupes; adding our own cache would be a second source of truth
  (ADR-0008).

Should, not Must: the shape the emroute build emits loads correctly today.

---

## Browser verification (2026-11-18)

Run against the working tree with Playwright Chromium through the real SPA,
in `root` and `only`, served by `BunFsRuntime`. Results were identical in
both modes.

**Runtime.** Both modes boot on `FetchRuntime`
(`__emroute_app.server.runtime.constructor.name`). In `only` there was no
service worker, no IndexedDB database and no Cache storage, so every module
load on the default boot path goes through the blob.

**Module identity**, three `<widget-probe>` elements on one page:

| Step | `loadModule` calls for the widget | Evaluations |
| --- | --- | --- |
| Fresh load of `/app/counter` | 4 | 4 |
| Navigate away | +0 | +0 |
| Navigate back | +4 | +4 |
| `root`: `/html/counter`, then hydration | 3 | 3 |

Each element hydrated in a private copy of the module; module-scope state was
not shared. Route modules behave the same way and are re-evaluated on every
navigation. `bun test test/isolation`: 16 pass, 1 fail, the test pinned red
for this (`component-element.test.ts:119`).

**Imports:**

| Module | Under `/app/` | Direct `import(url)` of the same file |
| --- | --- | --- |
| page, `import "./helper.ts"` | error page: `Failed to resolve module specifier` | OK |
| page, `import "/lib/helper.js"` | same error | OK |
| page, bare specifier not in the import map | error | error, same text |
| page, bare specifier in the import map | renders | OK |
| widget, `import "./helper.ts"` | empty shadow root, `hydrate()` never runs | OK |

**Corrections to the text above, including the 2026-11-17 resolution:**

- **"The shape the emroute build emits loads correctly today" is wrong.**
  There is no bundling step for route and widget modules: they are transpiled
  per request and their specifiers are served verbatim. A page or widget with
  a sibling helper import is ordinary authoring, renders under `/html/`, and
  fails under `/app/`. The fixtures pass only because they import nothing but
  `@emkodev/emroute`.
- **The failures are silent.** Nothing reached the console in any failing
  case. A page shows an in-slot error; a widget shows nothing at all, and on
  an SSR page it stays visible but never hydrates. The original repro's "the
  console carries the specifier error" does not hold today.
- **An unmapped bare specifier is not a blob consequence.** It fails
  identically on a direct import. It is a missing import-map entry and is out
  of scope here.
- **The four `fetch()` calls were one network request** in this setup; the
  browser's heuristic cache served the rest, since `Last-Modified` is sent.
  The evaluation count and the unshared state are real regardless.
- **`import(url)` changes module lifetime.** A module then evaluates once per
  page lifetime, so module-scope state in route and widget modules persists
  across client-side navigations where today it is reset each time. That is
  what authors expect, but it is a behaviour change and belongs in the
  changelog.

Fix scope is unchanged: `FetchRuntime.loadModule()` only. The rating stays
Should, and it is the first of the Shoulds: a correct page fails in two of
the four SPA modes with no diagnostic. It is not raised to Must only because
the fix changes module lifetime, which deserves a deliberate decision rather
than a patch release by default.

Not run: the fix inside the framework, a consumer-written service-worker
setup with the IDB or Cache runtimes, `UniversalFsRuntime` as the server, a
cold HTTP cache.

---

## Verification (2026-11-24)

Confirmed in Chromium 145 with the real `FetchRuntime` from `dist/emroute.js`:

| Specifier in the loaded module | blob import (today) | `import(url)` |
|---|---|---|
| bare, import-mapped (`@emkodev/emroute`, `@app/x.js`) | OK | OK |
| `./x.js`, `../x.js`, `/x.js` | **throws**: "Invalid relative url or base scheme isn't hierarchical" | OK |
| dynamic `import("./x.js")` | rejects | OK |
| `new URL("./x", import.meta.url)` | throws (`import.meta.url` is `blob:`) | OK |

**End to end** (`root` mode, BunFsRuntime, shipped bundle):
- A page importing `../lib/helper.ts` renders under `/html/` but shows a
  module-resolution error in the slot under `/app/`, on both SPA navigation and
  cold load. Nothing is written to the console.
- A widget doing the same never hydrates: the error is swallowed at
  `src/element/component.element.ts:226-233`.
- With `loadModule` patched to `import(origin + path)`, every case passes.
- Root-relative imports (`/lib/x.ts`) are not viable for modules rendered on
  both sides anyway: the server resolves them against the filesystem root and
  returns 500.

**Who is unaffected:** apps whose modules import only `@emkodev/emroute` or
import-map prefixes. That covers every test fixture and the guide; the guide's
`"@guide/": "/util/"` mapping is effectively the workaround. The root browser
suite passes 35/36, and its one failure is the unrelated traverse bug.

Corrections:
- "Rewritten to a real path like `/emroute.js`": wrong. It's an import map, and
  the bare specifier stays as written.
- "Every route module fails": wrong.
- "The console carries the specifier error": wrong today. Nothing is logged.
- The 2026-11-17 resolution's "IdbRuntime/CacheRuntime keep the blob" is moot
  inside a service worker, where neither `createObjectURL` nor `import()` is
  allowed. See `sw-runtime-module-import-unavailable.issue.md`.
- A trade-off not mentioned so far: with `import(url)`, the browser caches
  modules by URL. So code written through `command()` during a page's lifetime
  is no longer picked up without a version query. Today the blob re-fetches on
  every load.

**Status: undecided.** The defect is real and narrow, and its fix changes
module lifetime from "re-evaluated per load" to "evaluated once per page".
That semantic change needs a deliberate decision before any fix. At minimum,
document the constraint (only bare or import-mapped imports in route and
widget modules) and log the swallowed hydration error.

---

## Fixed in 1.14.0 (2026-11-27)

Shipped with exactly the scope in the 2026-11-17 resolution:
`FetchRuntime.loadModule(path)` is now ``import(`${this.origin}${path}`)``.
`IdbRuntime`, `CacheRuntime` and `BunSqliteRuntime` keep the blob.

- Relative and root-relative imports in route and widget modules resolve under
  `/app/`.
- One module identity per URL. A widget module is fetched and evaluated once
  per page lifetime, not once per element. This is a documented behaviour
  change in the 1.14.0 changelog.
- `test/unit/fetch.runtime.test.ts` now imports through a real origin and
  asserts one instance and no fetch.
- Measured with 50 ms per request: a client-side navigation across the fixture
  routes went from 156 requests to 47; on the guide from 594 to 198 (Chromium)
  and from 824 to 198 (WebKit). Output is unchanged on the guide (194 page
  loads) and in bun/node/deno across all four modes.
