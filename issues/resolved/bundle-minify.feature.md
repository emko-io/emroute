# Minify the browser bundle

## Proposal

Add `minify: true` to `Bun.build` in `scripts/bundle-browser.ts`, next to
`format: "esm"` and `sourcemap: "linked"`. That takes `dist/emroute.js` from
27.4 KB to 21.2 KB gzip (−23%), and from 124 KB to 70 KB raw.

## Evidence (2026-11-24)

The full regression study is recorded in
`issues/resolved/spa-bundle-tree-shake-ssr.issue.md`, final resolution:
- the browser suites are identical in all four modes;
- the probe JSON differs only in `Component.name`;
- the export surface is unchanged;
- cross-bundle widgets work.

The scripts and logs were in the session scratchpad, which is temporary.

## Costs

- Class names are mangled, and Bun 1.3.9's `keepNames` has no effect. The only
  visible effect: the "not implemented for X" runtime error names a mangled
  class.
- Mangled locals are harder to read in DevTools. The source map keeps
  line/column mapping with `sourcesContent`, but its `names` are empty. See
  `bundle-sourcemap-not-shipped.issue.md`: consumers don't receive the map at
  all today.
- Middle ground: `{ whitespace: true, syntax: true }` keeps names and saves
  3.7 KB gzip instead of 6.2 KB.

## Not proposed

Minifying consumer modules in `buildClientBundles` / `transpileModule`. They
are transpiled per request, not bundled, and the gain is small.

## Status

Pending the maintainer's decision.

---

## Adopted in 1.14.0 (2026-11-27)

The middle ground was chosen: `minify: { whitespace: true, syntax: true }` in
`scripts/bundle-browser.ts`. Names are kept, so the mangled-class-name and
DevTools-readability costs above do not apply. The browser bundle is 13%
smaller gzipped. Verified in all four browser suites, through the guide (194
page loads, 0 differences against 1.13.3), and in bun/node/deno consumers.
