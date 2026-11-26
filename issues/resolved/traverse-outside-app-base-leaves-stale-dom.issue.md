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

---

## Resolution (2026-11-17)

- **Verdict:** Confirmed defect.
- **MoSCoW:** Should.

Real. The guard at `src/renderer/spa/emroute.app.ts:75-76` is unchanged and
never consults `event.navigationType`, and the test that covers it
(`test/browser/root/hydration.test.ts:469`) is still red.

It is a defect rather than documented behaviour: `root` mode's contract is
that a session may start on an SSR `/html/` document and continue in `/app/`
(`guide/routes/spa-mode.page.md`), and Back in exactly that session shows
content that does not match the URL.

Fix as proposed, and no wider: for a `traverse` whose destination is outside
the app base, intercept and do a real document load. `push`/`replace` keep
today's behaviour.

Should, not Must: `root` mode only, sessions that start on `/html/` only, and
a reload recovers. The weight comes from the permanently red test, which
makes every other failure in that suite harder to see.

---

## Browser verification (2026-11-18)

Run against the working tree with Playwright Chromium, `root` on the shared
fixtures. A per-document id set by an init script confirmed whether a
document load happened.

| Journey (`root`) | After Back | OK |
| --- | --- | --- |
| `/html/` → `__emroute_app.navigate("/app/about")` | url `/html/`, h1 `About`, same document | no |
| `/html/` → **click** `a[href="about"]` | url `/html/`, h1 `About`, same document | no |
| `/html/about` → `/app/projects` → `/app/blog`, Back twice | first Back correct; second: url `/html/about`, h1 `All Projects` | no |
| `/app/` → `/app/about` | url `/app/`, h1 `emroute` | yes |
| `/html/` → full document load of `/app/about` | url `/html/`, h1 `emroute`, new document | yes |
| `only`: `/app/` → `/app/about` | url `/app/`, h1 `emroute` | yes |

The failing Back, as logged from the `navigate` event:

```
type=traverse dest=/html/ sameDocument=true canIntercept=true
```

followed by `navigatesuccess` with no document load. The working in-app Back
has the identical event shape; the only difference is that its destination
passes `isAppPath()`.

**Additions to the text above:**

- **An ordinary link click reaches it.** Relative links on an `/html/`
  document resolve into `/app/` through `<base href="/app/">`, so no
  programmatic navigation is needed. This is more reachable than the repro
  suggests.
- **Forward recovers as well as reload.**
- **The stale state repeats.** Navigating on from the stale `/html/` URL and
  pressing Back again shows the newer app page under `/html/`.
- **`canIntercept` is true** on the failing traverse, so the proposed fix is
  mechanically available.

`bun test test/browser/root -t "browser back/forward works after hydration"`:
0 pass, 1 fail, timeout at `hydration.test.ts:488`.

Seen once and not investigated, not part of this issue: after an in-app Back
from `/app/blog` to `/app/projects`, `document.title` stayed `Blog`.

Not run: the fix itself, browsers other than Playwright's headless Chromium,
custom `basePath`. Nothing contradicts the issue. The rating stays Should.

---

## Verification and fix (2026-11-24)

**Re-verified in Chromium.** The `/app/about` entry is pushed inside the
`/html/` document, so Back is a same-document traversal (`canIntercept=true`).
The listener declines it, and the browser only restores the URL.

- Reachable by one ordinary click: in `root` mode the shell sets
  `<base href="/app/">`, so every relative link on an `/html/` page resolves
  into `/app/`. That includes `href="#x"`, which resolves to `/app/#x`.
- `only` mode can't hit it: `/html/` redirects there.
- It is the one deterministic failure in the root browser suite
  (`hydration.test.ts` "browser back/forward works after hydration").

**Fixed on branch `fix/traverse-outside-app-base`, commit 5e70a5a. Not merged;
no version bump.** In `src/renderer/spa/emroute.app.ts`, a traverse to a
non-app entry is intercepted and finished with `location.reload()`, but only
when **the entry being left is an app path**, meaning the SPA rendered what's
on screen.

The first version, 181ccb7 (amended away), checked only the destination.
Chromium showed it reloaded on back and forward after a script
`history.pushState` to another `/html/` URL, a regression for any `/html/`
page script using `pushState`. The source-entry check removes that.

Verified before and after:

| Scenario | Result |
|---|---|
| html → app link → back; multi-entry; forward; second back | Fixed. History length and the forward entry are kept; forward is handled by the SPA in the same document. |
| Hash-only entries on `/html/` (`location.hash`, absolute `#x` link, `navigation.navigate`) | Unchanged from main. They return early on `hashChange`. |
| `pushState` within `/html/` | Unchanged from main (same document). |
| app ↔ app traversals in root and only | Unchanged (same document, no reload). |

Suites: unit 767/0; browser root **31/0** (was 30/1); only 52/0. One probe
scenario (/app/ plus hash) hung at Playwright launch. It had passed on the
earlier build, and the hash guard runs before the changed code.

**Fixed in 1.13.3** (2026-11-26), merged to `main` in 3556751.
