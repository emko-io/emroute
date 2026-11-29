# `root` and `only` render a blank `/app/` in browsers without the Navigation API

## Problem

`createEmrouteApp()` needs the Navigation API. Without it,
`EmrouteApp.initialize()` (`src/renderer/spa/emroute.app.ts:60-63`) logs
`[EmrouteApp] Navigation API not available` and returns. Nothing else happens:
- `/app/*` serves the shell, and the router slot stays empty.
- No redirect is made to the server-rendered `/html/` equivalent, which `root`
  mode already serves.

`/html/` and `/md/` work in every browser, so `none` and `leaf` are unaffected.

## Who is affected

The API is supported from Chrome/Edge 102, Firefox 147 (January 2026) and
Safari 26.2 (December 2025), including Safari on iOS (MDN compat table, checked
2026-11-27). The gap is browsers older than those. iOS Safari only updates
with the OS, so devices that cannot move to iOS 26.2 are the realistic share.

## Repro (2026-11-27)

The guide on 1.13.3 and on 1.14.0-beta.1, crawled with Playwright's Firefox
146 (build v1509, which has no Navigation API):
- every `/app/*` page loaded with an empty slot and the console warning;
- every `/html/*` page was identical to Chromium.

Both versions behave the same; this is not a regression.

## Options

This is a support-policy decision, not a defect fix:

1. **Document it.** State in the SPA-mode docs that `root` and `only` require
   the Navigation API, with the minimum versions above.
2. **Fall back in `root`.** When `navigation` is missing, `createEmrouteApp`
   replaces the location with the `/html/` equivalent of the current URL. The
   server already renders it, so older browsers get a working multi-page site.
3. **Notice in `only`.** There is no server rendering in `only`, so the only
   fallback is a visible "browser not supported" message instead of a blank
   page.

## Severity

Could. Low reach, and shrinking as the browser versions above age in.

## Unrelated finding from the same session

Playwright's own WebKit build (v2248, which reports "WebKit 26.0") exposes
`navigation` but never settles `committed`/`finished` for an intercepted
navigation. There, `app.navigate()` never resolves and Playwright's `click()`
waits forever. Real Safari resolves both (checked by the maintainer on
2026-11-27), so it is a test-tooling artifact, not an emroute issue. In WebKit
Playwright runs, don't await `app.navigate()`, and use `click({ noWaitAfter:
true })`.

## Resolution

**Won't fix — by design.** (Maintainer decision, 2026-11-29.)

The Navigation API is a baseline requirement of `root` and `only` (ADR-0014),
and every current engine ships it. No fallback is added: neither a redirect to
`/html/` nor a History API path. Browsers older than the versions above are
out of scope; sites that must serve them can use `none` or `leaf`, which need no
client router.
