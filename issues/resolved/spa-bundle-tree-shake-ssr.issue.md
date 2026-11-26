# SPA bundle includes SSR-only code

## Problem

When esbuild bundles `emroute.js` (the SPA entry point from `@emkodev/emroute/spa`), it includes SSR-only constructs that are dead code in the browser:

- `SsrShadowRoot` — server-side shadow root stub
- `SsrHTMLElement` — server-side HTMLElement stub
- `HTMLElementBase` — conditional base class (`globalThis.HTMLElement ?? SsrHTMLElement`)
- `STATUS_MESSAGES` — used by SSR renderer only
- Possibly other SSR-only utilities

These exist because `html.util.ts` (and the component classes) are shared between SSR and SPA. esbuild can't tree-shake them because the `HTMLElementBase` conditional reference keeps `SsrHTMLElement` alive.

## Current bundle

~62KB unminified. The SSR stubs are small but conceptually wrong — browser code shouldn't carry server polyfills.

## Possible approaches

1. **Split `html.util.ts`** into `html.util.ts` (shared) and `html-ssr.util.ts` (SSR-only). SPA imports only the shared part. esbuild tree-shakes the rest.

2. **Inline the browser-only base** — `HTMLElementBase` in the SPA entry could just be `HTMLElement` directly (it's always available in the browser). The `?? SsrHTMLElement` fallback is only needed server-side.

3. **Separate entry points** — `src/renderer/spa/mod.ts` could re-export from browser-specific modules that never import SSR code.

4. **`@__PURE__` / `/* #__PURE__ */` annotations** — mark SSR constructors so esbuild can drop them. May not work since `HTMLElementBase` references them at module scope.

## New opportunity: `dist/` and import maps

Since 1.6.3, the package ships compiled `.js` in `dist/`. This opens options:

5. **Conditional export for browser** — add a `"browser"` condition in `package.json` exports that points to a pre-built browser bundle (no SSR). esbuild respects `"browser"` condition during bundling.

6. **Import map in shell** — `writeShell()` generates `index.html` with an import map. It could map `@emkodev/emroute/spa` to a browser-optimized `.js` file from `dist/` that excludes SSR code entirely. The bundler wouldn't even need to resolve it — the browser loads it directly.

7. **Bundle from `dist/*.js` instead of source** — esbuild bundling `.js` (already compiled) may tree-shake better than `.ts` source since the SSR conditionals compile to simpler runtime checks.

## Impact

Low priority — the dead code is small. But it's a cleanliness issue and signals that the SSR/SPA boundary isn't fully separated at the module level.

---

## Resolution (2026-11-17)

- **Verdict:** Accurate, not worth a change.
- **MoSCoW:** Won't.

Still true: the built browser bundle carries the SSR element stubs
(`guide/static/emroute.js` references `SsrHTMLElement`). They are about
100 source lines in a bundle of about 116 kB unminified, and they are there
because the component classes are deliberately one implementation shared by
server and browser.

Every approach listed (splitting `html.util.ts`, a `browser` export
condition, a second prebuilt bundle, import-map redirection) adds a module
boundary or a build variant that has to be kept in step, for a saving nobody
would measure. The issue calls itself a cleanliness item, and that is the
whole of it. No user-visible effect, no fix planned.

The file can move to `issues/resolved/`.

---

## Final resolution (2026-11-24): Won't for the stubs; minify measured instead

**The stubs, measured:**
- `SsrCSSStyleSheet`, `SsrShadowRoot`, `SsrElementInternals` and
  `SsrHTMLElement` (`src/util/html.util.ts:27-190`) cost 2,476 B raw / 773 B
  gzip as a block. Removing them saves 363–567 B gzip (about 1.3–2%).
- They are unreachable in every supported browser context, because
  `globalThis.HTMLElement` and `CSSStyleSheet` always exist there.
- `sideEffects`, `/*#__PURE__*/` and code splitting can't remove them, since
  `HTMLElementBase` references them and the elements extend it. Only swapping
  in a browser-only module would.

Corrections:
- `STATUS_MESSAGES` is **not** SSR-only. In `root` and `only` modes the HTML
  and Markdown renderers run in the browser.
- The bundler is Bun.build, not esbuild.
- The size is 123,963 B now, not about 62 KB.

**What actually moves the needle: `minify: true` in
`scripts/bundle-browser.ts`.** It was tested for regressions in an isolated
worktree on bad9533:

| Variant | raw | gzip -9 | brotli |
|---|---|---|---|
| unminified (today) | 123,963 | 27,397 | 23,546 |
| `minify: true` | 70,060 | 21,153 | 18,700 |
| whitespace + syntax only | 92,533 | 23,695 | 21,040 |

- **Full browser suites, identical in every variant:** none 79/0, leaf 32/0,
  root 35/1 (the known traverse bug), only 55/0. Unit, integration and
  isolation suites don't use the bundle and are unchanged.
- **Real-Chromium probes, diffing the JSON from the two builds:** the only
  difference is `Component.name` (`"Component"` → `"c"`).
- Identical behaviour across: SSR adoption and hydration, `useTemplate` in
  string and DOM form, overlays, Navigation API back/forward, error
  boundaries, 404, and lazy widgets.
- Separately compiled gallery widgets import `@emkodev/emroute` bare and
  extend `WidgetComponent`. Against the minified bundle, `instanceof` holds and
  `__files` and hydration work.
- **Export surface:** the same 24 names.

**Hazard audit:**
- Nothing in emroute uses a class or function `.name` in logic. The widget tag
  comes from the instance property `component.name`, and properties are never
  mangled.
- Export-shape detection checks `prototype.getData` and `__files`.
- `customElements.define` takes names from strings or the manifest.
- `instanceof` is used only against native classes.
- There is no `eval`, `new Function`, `toString` or `import.meta`.
- The only degradation is the error text in
  `core/runtime/abstract.runtime.ts:37,42` and
  `runtime/abstract.runtime.ts:461,468` (`${this.constructor.name}`).

**Bun 1.3.9's `keepNames` does nothing.** Its output is byte-identical to
plain `minify: true`, so no option can preserve names. If readable names in
those errors matter, use `{ whitespace: true, syntax: true }`: about 3.7 KB
gzip saved instead of about 6.2 KB.

Adopting minify is tracked in `bundle-minify.feature.md`, pending the
maintainer's decision. The tested diff is in the worktree at
`.claude/worktrees/minify-test` (only `scripts/bundle-browser.ts` changed).
