# SSR slot injection expands `$&`, `` $` `` and `$'` in page content

## Problem

Rendered content goes into the shell, and a child route into its parent, through
`String.prototype.replace` with a **string** replacement. In a replacement
string, `$&`, `` $` ``, `$'` and `$$` are special patterns, so any page whose
content contains them is corrupted on the SSR paths.

The content is often user data: a record's name, a form value prefilled from the
query, a product description. Nothing the page author does is wrong, and the
page renders correctly in the SPA.

## Where

Seen on 1.13.1, still present on 1.13.2:

- `core/server/emroute.server.ts`, `injectSsrContent` (line ~300):

  ```typescript
  html = html.replace(slotPattern, `<router-slot${ssrAttr}>${content}</router-slot>`);
  ```

- `core/renderer/html.renderer.ts`, `injectSlot` (line ~39): `parent.replace(new RegExp(...), child)`.
- `core/renderer/md.renderer.ts`, `injectSlot` (line ~34): `parent.replace(routerSlotBlock(parentPattern), child)`.

## Reproduce

A page whose `renderHTML` puts a URL query value into an input (escaped with
`escapeHtml`, as it should be):

```
GET /html/things/create?name=A%20%24%26%20B%20%24%60%20C
```

The input should read:

```
A $& B $` C
```

Instead `$&` is replaced by the
whole matched `<router-slot …>…</router-slot>` text, and `` $` `` by everything
in the shell before the slot: a copy of the `<head>` ends up inside the
attribute, and the page breaks from there. Found in gainup-4 (picker «Создать»
links that prefill the typed name), 2026-11-05.

## Expected

Content is inserted literally. Use a replacer function, which never interprets
`$` patterns:

```typescript
html = html.replace(slotPattern, () => `<router-slot${ssrAttr}>${content}</router-slot>`);
return parent.replace(new RegExp(/* … */), () => child);
return parent.replace(routerSlotBlock(parentPattern), () => child);
```

The `<title>` replacement right after `injectSsrContent`'s slot replace has
the same shape, and `escapeHtml` does not escape `$`, so it needs the same
change.

## Impact

Every `/html` and `/md` page that shows text containing `$&`, `` $` `` or `$'`.
The SPA path is unaffected, so an app can't work around it by doubling `$` in
its own code: that would show `$$` in the SPA.

## Test

An SSR HTML and an SSR Markdown render of a page (and a nested child route)
whose content is `` A $& B $` C $' D $$ E ``, asserting it appears verbatim.

---

## Resolution (2026-11-17)

- **Verdict:** Confirmed defect.
- **MoSCoW:** Must.

Real, and generic. All four sites still pass a string replacement:
`core/server/emroute.server.ts:300` (slot) and `:303` (title),
`core/renderer/html.renderer.ts:39`, `core/renderer/md.renderer.ts:34`.
Reproduced against the same call shape:

```
"<a><router-slot></router-slot></a>".replace(/<router-slot><\/router-slot>/, "X $& Y $` Z")
→ <a>X <router-slot></router-slot> Y <a> Z</a>
```

The consumer app is only where it was noticed. Any page that renders text
containing `$&`, `` $` ``, `$'` or `$$` is corrupted on `/html/` and `/md/`
and correct in the SPA, so the three renderings disagree, and no escaping the
page author can apply fixes it. The fix is the one proposed: a replacer
function at each of the four sites, plus the test described above. No API or
behaviour changes for content without `$` patterns.

The only Must in this triage: it silently corrupts correct pages, and the
change is four call sites.

---

## Browser verification (2026-11-18)

Run against the working tree in `root` mode: a real `Emroute` server over
`BunFsRuntime` with emkoma, driven by Playwright Chromium. Input everywhere:
``A $& B $` C $' D $$ E``. A control page without `$` rendered correctly in
all four columns.

| Case | `/html/` | `/md/` | `/app/` |
| --- | --- | --- | --- |
| Leaf page, raw string | `A  B  C  D $ E` | `A  B  C  D $ E` | `A  B  C  D $ E` |
| Leaf page, through `escapeHtml` | `A amp; B #96; C #39; D $ E` | `A  B  C  D $ E` | `A amp; B #96; C #39; D $ E` |
| Child in a parent with a slot | parent markup duplicated inside the child, duplicate ids | parent text duplicated | same as `/html/` |
| `.md` companion page, `A $& B $$ E` | `A amp; B $ E` | `A  B $ E` | `A amp; B $ E` |
| `getTitle()` | three `<title>` elements, `document.title` = `A <title>emroute` | n/a | correct |
| Query value into `value="…"` | `A amp; B #96; C #39; D $ E` | `A  B  C  D $ E` | `A amp; B #96; C #39; D $ E` |

`/html/` was identical with JavaScript on and off; `/app/` was identical on
direct load and after a client-side navigation.

**Corrections to the text above, including the 2026-11-17 resolution:**

- **The SPA is affected.** Body content is corrupted under `/app/` exactly as
  under `/html/`, because the SPA runs the same renderers. Only the title is
  correct there. "Renders correctly in the SPA" and "the three renderings
  disagree" are both wrong; all three are wrong together.
- **The head-copy symptom did not reproduce.** `escapeHtml` already turns the
  backtick and the apostrophe into entities, so after escaping only `$&` and
  `$$` are live. Plain escaped user text such as `Q&A $&` is enough. The
  original report may depend on a custom shell or root layout, which this
  run did not have.
- **For a top-level page `$&` vanishes** rather than becoming visible slot
  text. For a nested child, `` $` `` and `$'` expand to the parent's markup
  before and after the slot.
- **The live sites in this run** were the two renderer `injectSlot` methods
  and the shell title replace. The shell slot replace never received a live
  pattern here, because the hierarchy pass had already consumed it. It has
  the same shape and should still be changed with the others.

Not run: `none`, `leaf` and `only` modes, a custom `index.html` shell, a root
layout page, published packages.

The rating stays Must, on stronger grounds than first written: no rendering is
safe, and no workaround exists in consumer code.

---

## Verification and fix (2026-11-24)

**Re-verified wider than filed.** All three renderings are affected (the SPA
runs `htmlRenderer.render`). The sites are:
1. `core/server/emroute.server.ts`: the shell slot.
2. The same file: the title.
3. `core/renderer/html.renderer.ts`: `injectSlot` and `attributeSlots`.
4. `core/renderer/md.renderer.ts`: `injectSlot` and the bare-slot
   `replaceAll`.
5. `core/component/page.component.ts`: the `.md` companion inserted into
   `<mark-down>`. This one was missed by every earlier section.

Reproduced:
- **From the URL path:** `/html/x$'y` pasted the whole shell tail into
  `data-ssr-route`, and `/html/x$&y` duplicated `<router-slot>`.
- **Amplification under `/md/`:** a query parameter of `$'` repeated 1000 times
  (a 4 KB URL) returned 2,014,015 B against a 2 KB layout.
- **The guide:** `shadow-dom.page.md` served `` `$${data.price}` `` as
  `` `${data.price}` ``.

The renderings also disagree with each other (`$$$$` came out differently in
`/html/` than in `/md/` and the SPA), so no consumer workaround exists. No XSS
was found: escaping limits what a break-out can carry.

**Fixed on branch `fix/ssr-dollar-patterns`, commit 459effb, version 1.13.3.
Not merged or published.**
- Function replacers at all the sites above, and `data-ssr-route` escaped with
  `escapeHtml`.
- 11 new integration tests in `test/integration/replacement-pattern.test.ts`.
  All 11 failed before the fix and pass after it.
- Every route of the browser fixtures and the guide was rendered before and
  after (2,784 responses across none/leaf/root, with and without a markdown
  renderer): byte-identical, except the guide's shadow-DOM page (the bug) and
  paths containing `&` or `'` (now entity-encoded in `data-ssr-route`; the
  value the browser reads back is the same).
- Suites: unit 767/0; integration 45/0; isolation 16/1; browser none 75/0,
  leaf 15/0 (10 skipped), root 30/1, only 52/0. The two failures are
  pre-existing and fail identically on main.

`core/util/md.util.ts:25` (`$1` capture plus a prefix that comes only from
config) was intentionally left alone.

**Fixed in 1.13.3** (2026-11-26), merged to `main` in 3556751.
