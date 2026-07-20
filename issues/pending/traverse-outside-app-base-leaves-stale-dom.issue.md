# Back/forward to a history entry outside the app base leaves stale DOM

## Problem

In `root` mode the SPA boots on server-rendered `/html/` documents. Once it has
taken over and pushed an `/app/…` entry into that same document's history,
pressing Back returns to the `/html/` entry — but only the URL changes. The
rendered content stays on the previous `/app/` page.

The cause is that the `navigate` listener declines to intercept any destination
outside the app base, and treats "don't intercept" as equivalent to "let the
browser do a full navigation". That equivalence holds for `push`/`replace`, but
not for `traverse`: traversing to an entry that belongs to the *same document*
is a same-document navigation, so declining to intercept does not reload
anything. The Navigation API just updates the URL and the DOM is left untouched.

Result: URL says `/html/`, page still shows the `/app/about` content.

## Where

`src/renderer/spa/emroute.app.ts:75-76` — the guard in the `navigate` listener:

```typescript
const url = new URL(event.destination.url);
if (!this.isAppPath(url.pathname)) return;

event.intercept({
  scroll: "manual",
  handler: async () => {
    await this.handleNavigation(url, event.signal);
    event.scroll();
  },
});
```

`isAppPath()` (`emroute.app.ts:119-121`) is true only for the app base itself or
its descendants:

```typescript
private isAppPath(pathname: string): boolean {
  return pathname === this.appBase || pathname.startsWith(this.appBase + "/");
}
```

So for a Back into a `/html/` entry, the early `return` at line 76 fires and
nothing re-renders. `event.navigationType` (already declared in
`src/type/navigation-api.d.ts:49` as `"push" | "replace" | "reload" | "traverse"`)
is never consulted, so the handler cannot distinguish the two cases.

## Repro

Verified live on 2026-07-20 against a `root`-mode test server:

```
1. goto /html/                          h1 = "emroute"
2. __emroute_app.navigate("/app/about") h1 = "About"     url = /app/about
3. goBack()                             h1 = "About"  ← wrong    url = /html/
```

Scoped with a matrix — the bug requires the traversal to cross the base path:

| Mode   | Journey                     | After Back                    |
| ------ | --------------------------- | ----------------------------- |
| `root` | `/html/` → `/app/about`     | url `/html/`, h1 `About`  ❌  |
| `root` | `/app/` → `/app/about`      | url `/app/`, h1 `emroute` ✅  |
| `only` | `/app/` → `/app/about`      | url `/app/`, h1 `emroute` ✅  |

Back/forward within the app base is correct in both modes. Navigating between
two `/html/` pages is also fine — those destinations are not app paths, are not
intercepted, and are `push` navigations, so the browser performs a real document
load and Back then traverses between separate documents normally.

## Expected

When a `traverse` targets a same-document entry outside the app base, the router
should hand control back to the browser with a real document load rather than
silently no-op — e.g. intercept and assign `location.href = event.destination.url`,
so the `/html/` entry is re-fetched and server-rendered as it was originally.

The distinction to encode: declining to intercept is only a safe "let the browser
handle it" for `push`/`replace`. For `traverse` it means "do nothing at all".

## Impact

`root` mode only, and only for users whose session *starts* on an SSR `/html/`
document — e.g. arriving from a search engine or a no-JS/crawler-facing link —
who then use the SPA and press Back. Sessions that start at `/app/` never build a
cross-base history entry and are unaffected.

Severity is user-visible when triggered: the page shows content that does not
match its URL, and a reload "fixes" it, which makes it look intermittent. No data
loss or error — a stale render.

Not reachable in `none`/`leaf` modes (no emroute router at all) or in `only` mode
(no server-rendered base path in the same document).

The guide is not affected: it runs `spa: "none"` for `/html/` + `/md/` and a
separate `spa: "only"` app for `/app/`, so no single document ever holds both an
`/html/` and an `/app/` entry.

## Workaround

Consumers can register their own `navigate` listener that intercepts
`traverse` events whose destination falls outside the app base and forces
`location.assign(event.destination.url)`. Listener order matters — it must not
rely on the framework's own listener, which returns early for these URLs.

## Test status

`test/browser/root/hydration.test.ts` — `"browser back/forward works after
hydration"` already covers this and legitimately fails; its
`waitForFunction(h1 === "emroute")` after `goBack()` never becomes true and burns
its own 5s timeout.

Until 2026-07-20 this was misleading: the test chains four sequential 5s waits and
exceeded bun's default 5s *per-test* timeout, so bun killed it mid-flight, which
closed the shared browser and cascaded into 3 unrelated tests in the same file
failing with `Target page, context or browser has been closed`. That looked like
four separate broken tests. The test has since been given its own 30s timeout, so
the suite now reports 172 pass / 1 fail and the single failure points at this bug.

Expect that one test to stay red until this is fixed.
