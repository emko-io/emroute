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

---

## Update (2026-11-27)

Still present in 1.14.0-beta.1. Seen in real Safari's console while testing
the guide: `Failed to load resource: 404 /static/emroute.js.map`. It appears
only with DevTools open; visitors never request the map. Every published
version since at least 1.12.0 ends `dist/emroute.js` with the comment and ships
the map in the package; neither copy step forwards it.

1.14 adopted the *light* minify (`whitespace` + `syntax`, see
`resolved/bundle-minify.feature.md`), which keeps names. So the severity
escalation above ("Should if minify is adopted") does not apply: framework
frames stay readable without the map.

Recommendation: drop the reference (`sourcemap: "none"` in
`scripts/bundle-browser.ts`, or an unlinked external map) rather than ship
250 kB of map plus framework source to every consumer. Severity stays Could.
