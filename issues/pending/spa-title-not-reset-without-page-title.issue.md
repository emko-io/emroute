# SPA keeps the previous page's `document.title` when the next page has none

## Problem

After a client-side navigation, `EmrouteApp` sets the title only when the
rendered page provides one: `if (title) document.title = title;`
(`src/renderer/spa/emroute.app.ts:157`). A page with no title therefore keeps
the title of whatever page came before it.

Server rendering behaves differently. The shell's `<title>` is replaced only
when there's a page title (`core/server/emroute.server.ts:309-311`), so a page
with no title gets the app's configured default title. The two renderings
disagree for the same URL.

## Evidence (2026-11-24, Chromium, `root` mode)

`/html/about` → `/app/projects` → `/app/blog` → Back twice: the title stayed
"Blog" on pages that set none. Found while reproducing
`traverse-outside-app-base-leaves-stale-dom.issue.md`.

## Fix sketch

Fall back to the app's default title, the one the server shell uses, when a
page has none. That needs the default available to `EmrouteApp`, from the
initial `document.title` at boot or from config. Check this against ADR-0003
(triple-rendering parity) first.

## Severity

Could. It's cosmetic, but it's visible in tabs, history and bookmarks.
