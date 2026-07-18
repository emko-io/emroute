# Vendoring third-party dependencies

emroute resolves browser modules through a standard [import
map](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script/type/importmap):
a bare specifier like `import x from "some-lib"` resolves to whatever URL the
map points at. This works out of the box when a dependency is **already
browser-ready ESM** — you map it to a CDN URL or a local file and you are done.

The friction starts when a dependency is **not** browser-ready ESM: it ships
CommonJS, raw TypeScript, deep subpath exports, a Web Worker entry, or pulls in
transitive dependencies of its own. A URL in the import map can't fix that — the
file the browser fetches has to be real ESM first.

emroute does **not** ship a bundler and never bundles your dependencies for you.
That is deliberate — the framework stays import-map-first, dependency-free, and
multi-platform. Turning a non-ESM dependency into a served ESM file is a
**consumer build step**, and it is smaller than it looks: you need a bundler
with an `external` list, nothing more.

This doc describes the minimal, no-framework, no-Vite approach.

## The import map is the control surface

Every decision comes down to one question per dependency:

- **Is it in the import map?** Then it is *external* — the browser resolves it at
  runtime, and your build must **not** bundle it (or you double-load it).
- **Is it vendored?** Then your build wrote a real ESM file into `/vendor/` and
  added the import-map entry that points a bare specifier at it.

So a vendoring build reads the import map to know what to leave external, and
writes back an entry for whatever it materializes. The map stays the single
source of truth.

## Decision tree

1. **Dependency already ships browser-ready ESM** (e.g. a `dist/` of `.js`
   modules) → **copy it, no bundler.** Copy the ESM into `/vendor/<name>` and add
   one import-map line.
2. **Dependency is CJS / raw TS / subpaths / worker / has transitive deps** →
   **bundle it** with `external` set to your import-map keys.

### Strategy 1 — copy (zero tools)

```ts
// vendor.ts — for deps that already publish browser ESM (e.g. emkoma).
import { cpSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve the dependency's shipped ESM directory, copy it under /vendor.
const dist = dirname(fileURLToPath(import.meta.resolve("@emkodev/emkoma/render")));
cpSync(dist, "./vendor/emkoma", { recursive: true });
```

Then add the entry to your committed `importmap.json`:

```json
{
  "imports": {
    "@emkodev/emkoma/render": "/vendor/emkoma/render.js"
  }
}
```

`buildClientBundles` merges your `importmap.json` entries losslessly with
emroute's own — you do not need to re-inject them afterwards.

### Strategy 2 — bundle (Bun.build, zero dependencies)

`Bun.build` is native to Bun, so this adds **no packages**. It reads your import
map to decide what to leave external, bundles each vendor entry into `/vendor`,
and writes the import-map entry back.

```ts
// vendor.ts — bundle non-ESM deps; nothing from emroute is involved.
import { readFileSync, writeFileSync } from "node:fs";

const VENDOR: Record<string, string> = {
  // bare specifier : entry file to bundle
  widgetlib: "./node_modules/widgetlib/src/index.ts",
};

const map = JSON.parse(readFileSync("./importmap.json", "utf8")) as {
  imports: Record<string, string>;
};

// Anything already mapped is external: match the exact id and its subpaths.
const external = Object.keys(map.imports).flatMap((e) => [e, `${e}/*`]);

for (const [name, entry] of Object.entries(VENDOR)) {
  const out = await Bun.build({
    entrypoints: [entry],
    outdir: "./vendor",
    naming: `${name}.js`,
    format: "esm",
    target: "browser",
    external,
  });
  if (!out.success) {
    for (const log of out.logs) console.error(log);
    process.exit(1);
  }
  map.imports[name] = `/vendor/${name}.js`; // feed the map back
}

writeFileSync("./importmap.json", JSON.stringify(map, null, 2) + "\n");
```

Run it as a build step (`bun vendor.ts`) before starting the server. The output
`/vendor/widgetlib.js` has its CJS/transitive dependencies inlined, while every
specifier that was in the import map (emroute, emkoma, …) is left as a bare
`import` the browser resolves through the map at runtime. No double-bundling of
the framework.

### Node / Deno portability — swap in esbuild

If your build runs somewhere without `Bun.build`, use `esbuild` — a single
dependency (one binary) that already works across Node, Deno, and Bun. The only
change is the build call; the import-map wiring is identical.

```ts
import * as esbuild from "esbuild";
// ...same map + external as above...
await esbuild.build({
  entryPoints: [entry],
  outfile: `./vendor/${name}.js`,
  bundle: true,
  format: "esm",
  target: "es2022",
  external,
});
```

## Workers

A TypeScript module worker is just another entry to bundle. Give it its own
`VENDOR` entry (or `Bun.build` call) with `target: "browser"`, and reference the
emitted file by URL from your code:

```ts
new Worker(new URL("/vendor/my.worker.js", location.origin), { type: "module" });
```

Both `Bun.build` and `esbuild` emit the worker as a self-contained ESM file, so
there is nothing special to configure beyond pointing an entry at it.

## Notes and trade-offs

- **Shared dependencies.** If two vendored bundles both pull in the same library,
  it is duplicated across their outputs. To share it, *map* that library
  (make it external) and vendor it once as its own entry — the import map is
  exactly where you make that call.
- **Multiple vendor deps** become multiple entries → multiple import-map entries.
  Any code-split chunks a bundler emits are relative, same-origin under
  `/vendor/`, so they need no import-map entry of their own.
- **Keep `external` in sync with the map.** The `external` list must mirror your
  import-map keys (plus their subpaths) so the bundler never inlines something
  you also resolve at runtime.
- **`importmap.json` is yours.** Commit it with your vendored entries. emroute
  augments it losslessly with its own externals and never drops yours — do not
  re-inject entries in your build script.

## What emroute deliberately does not do

- It does not ship or require a bundler (no Vite, no esbuild in core).
- It does not resolve or bundle your dependencies.
- It does not own `importmap.json` — it only guarantees its own entries are
  present and preserves yours.

Vendoring is a small, optional consumer build step whose only contract with the
framework is the import-map file. Use `Bun.build`, `esbuild`, or a plain copy —
whichever fits your platform — and keep it entirely outside emroute.
