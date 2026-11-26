# `emroute.js.map` is not copied to consumers, so `sourceMappingURL` 404s

## Problem

`bun run build` emits `dist/emroute.js` with
`//# sourceMappingURL=emroute.js.map` and a map that includes
`sourcesContent`. But:
- `buildClientBundles` (`server/build.util.ts:56-58`) copies only `emroute.js`
  into the consumer's runtime;
- the guide's `scripts/sync-bundle.ts` does the same.

So every consumer serves a `sourceMappingURL` that points at a 404. DevTools
shows a failed map fetch, and framework frames can't be mapped back to source.

## Fix sketch

Copy `emroute.js.map` next to `emroute.js` in both places when it exists. Or
deliberately strip the `sourceMappingURL` comment, if shipping maps isn't
wanted. Either is better than a dangling reference.

## Severity

Could today. It becomes Should if `bundle-minify.feature.md` is adopted,
because the map is then the only way to read framework frames.
