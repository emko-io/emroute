# Pipeline re-queries the route and widget manifests on every lookup

## Problem

`Pipeline` holds no cache. Every route lookup re-queries
`/routes.manifest.json` and rebuilds a `RouteTrie` from it; every widget lookup
re-queries `/widgets.manifest.json` and re-parses the array.

Against a filesystem runtime this is a cheap read and nobody notices. Against
`FetchRuntime` — the browser-side runtime for `spa: "root"` and `spa: "only"` —
each one is a network round trip. A single client-side navigation performs
several, and a page with widgets performs one more per widget.

## Where

`core/pipeline/pipeline.ts:72-76`:

```typescript
private async getResolver(): Promise<RouteTrie> {
  const response = await this.runtime.query(ROUTES_MANIFEST_PATH);
  const tree: RouteNode = response.status === 404 ? {} : await response.json();
  return new RouteTrie(tree);
}
```

Five call sites, each doing `await this.getResolver()` and discarding the trie:

| Line | Method |
| ---- | ------ |
| 81   | `match()` |
| 93   | `findRoute()` |
| 102  | `findErrorBoundary()` |
| 109  | `getStatusPage()` |
| 116  | `getErrorHandler()` |

And the same shape for widgets, `core/pipeline/pipeline.ts:142-147`:

```typescript
private async findWidgetEntry(name: string): Promise<WidgetManifestEntry | undefined> {
  const response = await this.runtime.query(WIDGETS_MANIFEST_PATH);
  if (response.status === 404) return undefined;
  const entries: WidgetManifestEntry[] = await response.json();
  return entries.find((e) => e.name === name);
}
```

called by both `findWidgetModulePath()` and `loadWidgetModule()` — so resolving
one widget can fetch the manifest twice.

There is no memoisation anywhere in the class: no field holds a parsed trie or
manifest between calls.

## Repro

Observed on 2026-07-27 in a consumer app (emko-cloud) on emroute 1.13.1, in
`spa: "root"`. The app's API server runs a 100-request-per-minute rate limiter
keyed on client IP. After a handful of client-side navigations the limiter
started returning 429, including for `/routes.manifest.json` — and a 429 there
renders the page as an error, because `match()` sees an unparseable manifest.

It presents as "the SPA works for a few clicks and then pages start failing",
which reads like a session or auth problem rather than a fetch-volume one.

## Expected

Cache the parsed trie and widget manifest on the `Pipeline` instance, and
invalidate on write. The manifests only change when `command()` rewrites them,
which `AbstractRuntime` already funnels through known paths
(`ROUTES_MANIFEST_PATH`, `WIDGETS_MANIFEST_PATH`), so invalidation has a clear
hook.

Rough shape:

```typescript
#resolver?: RouteTrie;

private async getResolver(): Promise<RouteTrie> {
  if (this.#resolver) return this.#resolver;
  const response = await this.runtime.query(ROUTES_MANIFEST_PATH);
  const tree: RouteNode = response.status === 404 ? {} : await response.json();
  this.#resolver = new RouteTrie(tree);
  return this.#resolver;
}
```

An in-flight promise should be cached rather than the resolved value, so
concurrent lookups on a cold cache coalesce into one request instead of racing.

Note `Emroute.create({ routeTree })` does not solve this — it only skips a
verification fetch at boot; `getResolver()` still goes to the runtime on every
call afterwards.

## Impact

- **Browser (`FetchRuntime`)**: the real cost. Multiplies request count per
  navigation, wastes latency on the critical path, and can trip rate limiting
  or quota on the consumer's own server. Worse on high-latency links, where each
  redundant round trip is directly visible as navigation delay.
- **Service worker (`CacheRuntime`, `IdbRuntime`)**: repeated store reads and
  JSON parses per navigation.
- **Server (`BunFsRuntime`, `UniversalFsRuntime`)**: a redundant file read and
  trie construction per lookup on every request. Not fatal, but it is per-request
  allocation that a long-lived server should not be doing.

No correctness bug — every fetch returns the same manifest — so nothing fails
until an external limit reacts to the volume.

## Workaround

Consumers can patch the prototype with a memoised version before boot. Fragile,
since it depends on the private method name.

## Test status

Not covered. A regression test can install a counting runtime and assert that N
navigations issue one manifest query, not N.

---

## Verification (2026-07-29)

Reviewed against the source on `feat/guide-vps-deploy` at 1.13.1, and measured
with a counting runtime wrapped around `BunFsRuntime` over the browser
fixtures.

### Confirmed

- `Pipeline` holds no cache. Both excerpts match the source exactly, and no
  field in the class stores a parsed trie or manifest between calls.
- The five `getResolver()` call sites are at exactly the lines claimed —
  `core/pipeline/pipeline.ts` lines 81, 93, 102, 109, 116.
- `findWidgetEntry()` at `core/pipeline/pipeline.ts:142-147` matches.
- Measured queries per single `handleRequest`, counting only manifest paths:

  | request | `routes.manifest.json` | `widgets.manifest.json` |
  | ---- | ---- | ---- |
  | `/html/` | 2 | 0 |
  | `/html/about` | 3 | 1 |
  | `/html/hydration` | 3 | 1 |
  | `/md/about` | 3 | 1 |

  So "a single client-side navigation performs several" is accurate — it is
  2-3 for the route manifest, plus one per distinct widget.
- `Emroute.create({ routeTree })` does not help, as stated. It is used only at
  `core/server/emroute.server.ts:76-84` to skip the boot verify-fetch, and is
  never passed into `Pipeline`.

### Refuted — the "twice per widget" claim

> called by both `findWidgetModulePath()` and `loadWidgetModule()` — so
> resolving one widget can fetch the manifest twice

`findWidgetModulePath()` has **no callers anywhere in the repo** — the only
matches are its own definition at `pipeline.ts:138`, a compiled copy in
`guide/static/emroute.js:804`, and two CHANGELOG entries. Widget resolution
runs `loadWidget()` → `loadWidgetModule()` → a single `findWidgetEntry()`.

Both renderers additionally memoise per render pass
(`core/renderer/html.renderer.ts:73`, `core/renderer/md.renderer.ts:88`), so a
widget used repeatedly in one page still costs one lookup. The measurement
above confirms it: one query per widget-bearing page, not two.

The cost is one manifest fetch per *distinct* widget on the page, which is what
the Problem section says. Only the sentence quoted above is wrong.

### Overstated — the invalidation hook

> `AbstractRuntime` already funnels through known paths … so invalidation has a
> clear hook

`command()` lives on `Runtime` (`runtime/abstract.runtime.ts:82`), which has no
write-notification mechanism — no callback, listener, or event. `Pipeline` does
not own `command()` and has no way to observe writes today. Adding invalidation
means introducing that notification path, not just editing a call site. Worth
scoping before estimating the fix.

### Unverified

The emko-cloud 429 repro is external to this repo and could not be checked. It
is plausible given the measured request multiplier. Note that a browser's HTTP
cache would absorb the repeat manifest fetches if the consumer served cache
headers on those paths — `FetchRuntime.query()` uses a plain `fetch()` with no
`cache` override — so the observed rate-limiting also implies the manifests are
served uncached.

### Assessment

The core report stands: the missing memoisation is real, measurable, and worth
fixing, and the suggested shape (cache the in-flight promise, not the resolved
value) is right. Fix the "twice" sentence and soften the invalidation claim.

---

## Resolution (2026-11-17)

- **Verdict:** Measurement confirmed; proposed fix rejected by design.
- **MoSCoW:** Won't.

The numbers are right and were re-measured in
`.claude/mode-matrix-and-cost.md` §5. The remedy is not available:

- ADR-0008 and ADR-0021 keep cached state out of the router and `Pipeline`
  on purpose.
- This exact change was built on 2026-08-10 and reverted after review found
  a lost-update bug (a cached manifest made `mergeRouteIntoManifest` write a
  stale tree back) and stale modules after writes. The invalidation hook the
  issue assumes does not exist, as the 2026-07-29 section already noted.

What remains is not a `Pipeline` problem:

- The reported failure was a consumer's rate limiter reacting to uncached
  manifest responses. Serving those paths with validators or a short
  `max-age` is the consumer's call and absorbs the repeats in the browser's
  HTTP cache, with no framework state.
- The larger share of per-navigation requests is the blob identity defect,
  tracked in `fetch-runtime-blob-module-imports.issue.md`.

If the manifest read count is ever attacked again, it belongs in a `Runtime`
that owns the manifest and knows when it changes, as its own designed change
with tests, not as memoisation here.

The file can move to `issues/resolved/`. Note it is still untracked.

---

## Verification (2026-11-24)

**Measurement re-confirmed against bad9533.** Counts are Runtime queries per
render, from `test/isolation/counting.runtime.ts`, and HTTP requests per
client-side navigation, from a real `Bun.serve` + `FetchRuntime` +
`htmlRenderer.render()`:

| Route | HTTP per navigation | manifest share |
|---|---|---|
| `/about` | 9 | 4 |
| `/widgets-html` | 13 | 7 |
| `/mixed-widgets` | 11 | 6 |
| 4-deep route | 12 | 7 |
| 404 | 4 | 2 |

- The routes-manifest count is `1 + hierarchy.length`, plus one on error and
  404 paths.
- The widgets manifest is fetched once per distinct widget **per route
  segment**: the memo is created inside `renderRouteContent`
  (`core/renderer/html.renderer.ts:73`).
- Server-side cost is negligible, because the Runtime already holds the
  manifest `Response`. The cost is client-side (`root` / `only`) only.

**The objection on record stands.** On 2026-08-10 a `Memo<T>` with
version-based invalidation was added to `Pipeline`, rejected outright, and
reverted after reviews found a lost-update bug (`mergeRouteIntoManifest`
merged into a stale cached tree) and stale modules after writes. See
`.claude/mode-matrix-and-cost.md` §5. The project rule: no caching or
memoisation in the router or `Pipeline`; cache in the layer that owns the
resource (the Runtime), or not at all.

**A different shape, offered only as an option and not adopted:** read the
manifests once per `render()` call and pass the value down as an argument.
- No state outlives the call, there's nothing to invalidate, and no `Memo`
  type is involved.
- `mergeRouteIntoManifest` reads through `Runtime.handle()`, never through
  `Pipeline`, so it can't reproduce the lost-update bug.
- Measured in scratch at 50 ms RTT: 9→7, 13→8, 11→7, 12→6 and 4→3 requests;
  440→105 ms on the deep route.
- Caveat: a `command()` landing mid-render isn't seen by that render.

Whether "read once per render and pass it down" still counts as the
memoisation the project rejected is the maintainer's call. Until decided:
**Won't**, as resolved on 2026-11-17.

Corrections to the 2026-11-17 resolution:
- "HTTP caching absorbs the repeats": validators or `no-cache` still cost one
  conditional round trip per lookup. Only `max-age > 0` removes requests,
  traded for staleness.
- The framework-generated manifest responses carry no headers at all
  (`runtime/abstract.runtime.ts:637`, `:655`).

---

## Partly fixed in 1.14.0 (2026-11-27)

The maintainer adopted the per-render option from the 2026-11-24 section.
`Pipeline.readManifestsOnce()` returns lazy reads scoped to one `render()` call.
They are passed down as an argument, nothing outlives the call, and `Pipeline`
holds no state.
- `test/isolation/runtime-ops.test.ts` has a new budget: one render reads each
  manifest at most once.
- Server rendering is 21–25% faster (interleaved A/B).
- Together with the `FetchRuntime` fix, client navigation requests dropped as
  recorded in `fetch-runtime-blob-module-imports.issue.md`.

Reads across renders and navigations are unchanged, by design (ADR-0008,
ADR-0021). The remaining lever is HTTP caching of the manifest responses, which
is the consumer's call (see `static-file-no-cache-headers.issue.md`).
