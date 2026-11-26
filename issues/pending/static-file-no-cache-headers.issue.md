# Static files served without Cache-Control headers

## Problem

`BunFsRuntime.read()` only sets `Content-Type`, `Content-Length`, and `Last-Modified` headers on static file responses. No `Cache-Control` or `ETag` headers are set.

Without explicit cache directives, browsers use heuristic freshness and must revalidate on every navigation. This means widget JS, manifest JSON, vendor bundles, CSS, and all other static assets are re-fetched on every page load.

## Where

`runtime/bun/fs/bun-fs.runtime.ts` — the `read()` method (around line 95):

```typescript
const headers: HeadersInit = {
  'Content-Type': CONTENT_TYPES.get(ext) ?? 'application/octet-stream',
  'Content-Length': content.byteLength.toString(),
};
if (info.mtime) {
  headers['Last-Modified'] = info.mtime.toUTCString();
}
```

## Expected

Static file responses should include appropriate `Cache-Control` headers. Suggested strategy:

- **Manifests** (`*.manifest.json`): `no-cache, must-revalidate` — always revalidate since they change on rebuild
- **Widget/route JS, vendor bundles**: `public, max-age=86400` or use content-hashed filenames with immutable cache
- **HTML shell** (`index.html`): `no-cache`

An `ETag` based on file content hash would also enable efficient conditional requests (304 responses).

## Impact

Every SPA navigation re-downloads all widget JS and manifest files from scratch instead of serving from browser cache.

## Workaround

Subclass `BunFsRuntime` and override `handle()` to add headers after calling `super.handle()`. Since `handle()` returns a standard `Response`, headers can be set via `new Response(response.body, response)` before returning.

---

## Resolution (2026-11-17)

- **Verdict:** Not a framework defect.
- **MoSCoW:** Won't.

The observation is accurate: the filesystem and SQLite runtimes send
`Content-Type`, `Content-Length` and `Last-Modified` and nothing else. The
conclusion drawn from it is not.

- The stated impact is wrong. A response with `Last-Modified` and no
  `Cache-Control` is heuristically cacheable; browsers do not re-download it
  on every navigation.
- A freshness policy is a deployment decision. Emitted filenames are not
  content-hashed, so a framework default of `max-age=86400` would serve stale
  widget code for a day after every deploy, to every consumer, silently. The
  safe default is the current one.
- The consumer already owns the place to set it: `server.ts` wraps
  `handleRequest()`, and a CDN or reverse proxy in front does it better.

Hard-coding a cache policy per file type inside a `Runtime` would be a
consumer-specific tuning shipped as a framework default.

The one generic piece is conditional requests: answering `If-Modified-Since`
with `304`, since `Last-Modified` is already sent. Nobody has asked for it,
and it is not what this issue requests. Not opening it now.

The file can move to `issues/resolved/`.

---

## Verification (2026-11-24): the 2026-11-17 resolution is wrong. Reopened.

**Headers, measured** (BunFs, UniversalFs and BunSqlite runtimes, real
requests):
- Static files from all three runtimes send `Content-Type`, `Content-Length`
  and `Last-Modified`, with no `Cache-Control` and no `ETag`.
  - Sites: `runtime/bun/fs/bun-fs.runtime.ts:78-86` (static), `:105-117`
    (transpiled); `runtime/universal/fs/universal-fs.runtime.ts:81-89`;
    `runtime/bun/sqlite/bun-sqlite.runtime.ts:113-119`.
- Generated manifests (`/routes.manifest.json` etc.) send **no
  `Last-Modified`** (`Response.json`, `runtime/abstract.runtime.ts:624-674`), so
  they can never be cached.
- `If-Modified-Since` and `If-None-Match` are **never answered with 304**. The
  full body is sent every time; nothing in `runtime/`, `core/` or `server/`
  handles them. `emroute.server.ts:231-232` would also drop a 304, because it
  passes on only `status === 200`.
- `serveTranspiled` takes `Last-Modified` from the `.ts` file only, while the
  body inlines companion `.html`/`.md`/`.css` files. After a companion edit,
  the server sends new content with the old date.

**Browser behaviour, measured in Chromium** (heuristic freshness: fresh for
about a tenth of `Date − Last-Modified`):
- **Stale code after an edit.** With files 30 days old, editing
  `greeting.widget.ts` (and separately a companion `.html`) left the **same
  profile showing the old content** across `goto`, SPA navigation, reload and
  a new tab, with zero server hits. Only a fresh profile saw the edit.
- **Full re-downloads right after a deploy.** With files seconds old, every
  navigation sent `If-Modified-Since` and got a full 200: about 124 KB of
  `emroute.js` each time.
- **Manifests every navigation.** 8–12 full-body requests (18–31 KB) per
  navigation or reload, forever.

Corrections:
- The resolution said "browsers do not re-download it on every navigation":
  only true for files old enough to count as fresh.
- It called the current default safe and said `max-age` "would serve stale
  code": the current default **already serves stale code**, and reload doesn't
  fix it.
- It said "nobody has asked for 304": the issue asks for ETag.
- The original issue's "re-fetched on every page load" is also wrong as
  stated. Old-enough files are not requested at all.

**What real consumers do** (verified in their repos):

| Consumer | Handling |
|---|---|
| emkai-assistant-widget demo (`packages/demo/server.ts:329-337`) | Wraps `handleRequest` with a blanket `cache-control: no-cache`, added in 1cfaeb6 after hitting this bug: *"A stale copy silently defeated a route edit"* (`TEST-REPORT-2026-07-14.md:81-84`). Without 304s, every request still re-downloads the full body. |
| emkoord (`src/static/static.handler.ts`) | Has a correct implementation: weak ETag `W/"size-mtime"`, `If-None-Match` ahead of `If-Modified-Since`, 304 for GET/HEAD only, default `public, max-age=0, must-revalidate` (configurable), from commit af70826. But emroute traffic never goes through it (`src/platforms/server.ts:361-362`). |
| pipeshaker hardkore-api/app (scaffold lineage) | Nothing; middleware sets no cache headers. Pins emroute 1.12.0-beta.4. |
| emroute guide (production) | Nothing; Caddy only does `encode` + `reverse_proxy`. Its `.ts` override sends no `Last-Modified`, which avoids staleness by accident. |
| emkode (desktop, `spa: "only"`) | Doesn't use the emroute server. |

No consumer uses hashed filenames or version queries. The `emkode init`
template (a private remote repo) was not inspected.

**Why this belongs in the Runtime and is not "framework caching":**
- Only the Runtime knows each file's mtime and size, and for manifests there is
  no validator a consumer wrapper could build.
- Answering conditional requests stores nothing. It reports "unchanged", in
  the layer that owns the resource, so it is consistent with ADR-0008 and the
  "cache in the layer that owns the resource" rule.
- The proposed per-type `max-age` defaults remain rejected: filenames are not
  hashed.

**Fix sketch (port emkoord's logic, about 50 lines):**
- In the runtimes' `read()`: a weak ETag (`W/"size-mtime"`, mtime floored to
  seconds) plus `Cache-Control: no-cache` (or `max-age=0, must-revalidate`).
- For transpiled or merged output, base the ETag on the output, or on the max
  mtime of the `.ts` file and its companions.
- For generated manifests, base the ETag on the JSON text.
- Answer matching `If-None-Match` / `If-Modified-Since` on GET/HEAD with a 304.
- Let 304s through `emroute.server.ts`.
- Consumers with hashed assets can still add `immutable` themselves.

**Severity: Should.** It's silent stale code for existing visitors after every
deploy, that reload doesn't fix, and a consumer already lost time to it.
