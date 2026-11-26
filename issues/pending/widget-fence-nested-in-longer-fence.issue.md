# Widget fences resolve inside a longer enclosing code fence

## Problem

A page cannot document widget syntax for a widget that exists. Writing the
canonical "here is how you embed it" example — a ```` ```widget:name ```` block
quoted inside a four-backtick fence — renders the widget instead of the
snippet.

The widget parser scans the whole markdown string for its pattern and has no
notion of enclosing fences, so a quoted example is indistinguishable from a
real embed.

## Where

`core/widget/widget.parser.ts:14`:

```typescript
const WIDGET_PATTERN = /```widget:(?<name>[a-z][a-z0-9-]*)\n(?<params>.*?)```/gs;
```

No `^` anchor, no fence-depth tracking. `core/util/md.util.ts` already solves
the same class of problem for link rewriting — it walks lines and toggles an
`inCodeBlock` flag — so the fix has a precedent in the codebase.

## Reproduce

A probe page with three cases, `clock` registered and `nosuchwidget` not:

`````md
## A
````md
```widget:clock
```
````

## B
```widget:clock
```

## C
````md
```widget:nosuchwidget
```
````
`````

`GET /md/fence-probe`:

```
## A
````md
`10:33:25`
````

## B
`10:33:25`

## C
````md
> **Error**: Unknown widget `nosuchwidget`
````
```

A four-backtick outer fence does not protect the inner one — A resolves
identically to the bare embed in B. And an *unregistered* name is no safer: C
substitutes an error block rather than leaving the text alone.

### Longer fences are chewed into, not skipped

The pattern requires exactly three backticks and is unanchored, so on a
four-backtick fence it starts one character in and consumes three of the four
closing backticks. One backtick survives on each side and is glued to the
widget's output:

| input | `/md/` output |
| ----- | ------------- |
| ` ````widget:clock ` | `` ``10:35:38`` `` |
| ` ````widget:preact-counter ` + params | `` `*Interactive Preact counter starting at 7 hits*` `` |
| ` ```widget:clock ` (baseline) | `` `10:35:38` `` |

The debris is not cosmetic. `preact-counter.renderMarkdown()` returns
`*Interactive…*`; the stray backticks wrap it in a code span, so the emphasis
renders literally. A four-backtick fence is therefore neither a supported embed
form nor an escape hatch.

`/html/` is unaffected: widgets there resolve from `<widget-*>` tags, and the
fence stays literal inside `<mark-down>`.

## Impact

Any documentation site built on emroute that documents its own widgets —
including this one, right now. `GET /md/widgets` is live-broken in three
places: the section that teaches widget fence syntax renders

```
Use fenced block syntax. JSON keys become parameters:

````md
> **Error**: Unknown widget `counter`
````
```

where the code block should be. Same at `widget:nav` and `widget:course`.
Because the miss emits an error block rather than falling through, picking an
unregistered placeholder name is not a workaround.

Worked around in `guide/routes/gallery/[name].page.ts` (`usageParts`), which
describes the markdown form in prose under `/md/` and only quotes it under
`/html/`. That workaround should be deleted when this is fixed, and
`routes/widgets.page.md` re-checked at `/md/`.

## Fix sketch

Track fence depth the way `rewriteMdLinks` tracks `inCodeBlock`: a
```` ```widget:… ```` opened while inside a fence of three or more backticks is
literal text, not an embed. The closing fence must be at least as long as the
opener, per CommonMark, so tracking the opening run length is enough.

Anchor the fence run at the same time — match the opener at line start with a
backtick run of exactly three (`/^```widget:…/m`, with a guard against a fourth
backtick) so longer fences are left alone entirely rather than partially
consumed. Decide explicitly whether a four-backtick widget fence is a supported
embed; today it is an accident of the regex, and either answer is better than
the current debris.

---

## Resolution (2026-11-17)

- **Verdict:** Confirmed defect.
- **MoSCoW:** Should.

Real. `core/widget/widget.parser.ts:14` is unchanged, and
`parseWidgetBlocks("````md\n```widget:clock\n```\n````\n")` still returns one
block. The guide is still affected: `guide/routes/widgets.page.md` quotes
widget fences inside four-backtick fences at lines 72, 80 and 247, so
`/md/widgets` substitutes them.

This is a CommonMark-conformance bug in the framework, not a consumer problem:
a fence nested in a longer fence is literal text in every markdown
implementation, and `/md/` is the rendering meant to be read by machines.
`rewriteMdLinks` already tracks code blocks, so the fix has a precedent.

Scope when fixed:

- Skip widget fences inside an enclosing fence; anchor the opener at line
  start with exactly three backticks.
- A four-backtick `widget:` fence is **not** an embed. It is left untouched.
  That is the conservative answer to the open question above and makes it the
  documented way to quote the syntax.
- Then delete the `usageParts` workaround in
  `guide/routes/gallery/[name].page.ts` and re-check `/md/widgets`.

Should, not Must: it is confined to pages that document widget syntax, and
`/html/` is unaffected.

---

## Browser verification (2026-11-18)

Run against the working tree with emkoma, in `root`, `none` and `only`, with
Playwright Chromium. `clock` registered, `nosuchwidget` not. `/app/` matched
`/html/` in every case, on direct load and after client-side navigation.

| Case | `/md/` | `/html/` and `/app/` |
| --- | --- | --- |
| A. widget fence quoted in a four-backtick fence | **widget resolved** inside the outer fence | code block, literal text |
| B. bare widget fence | widget | widget |
| C. unregistered name, quoted in a four-backtick fence | **error block** inside the outer fence | code block, literal text |
| D. four-backtick `widget:` fence on its own | widget plus one stray backtick each side | **clean widget** |
| D2. four-backtick fence, unregistered name | error block plus debris | empty `<widget-nosuchwidget>`, nothing visible |
| E1. widget fence quoted in a `~~~` fence | **widget resolved** | code block, literal text |
| E2. widget fence indented four spaces | **widget resolved**, indentation kept | paragraphs, no widget |
| E3. `~~~widget:clock` on its own | **left literal** | **widget** |

The guide, started from current source: `/md/widgets` renders
`> **Error**: Unknown widget …` at all three places named above
(`widgets.page.md` lines 72, 80, 247: `counter`, `nav`, `course`).
`/html/widgets` and `/app/widgets` show all three as literal code blocks.

**Corrections to the text above, including the 2026-11-17 resolution:**

- **"`/html/` is unaffected" holds only for quoted fences.** A four-backtick
  `widget:` fence is a working embed under `/html/` and `/app/` (case D).
- **The resolution's rule "a four-backtick `widget:` fence is not an embed"
  is withdrawn.** It would make `/md/` disagree with HTML.
- **Tilde fences are in scope.** A `~~~` outer fence does not protect a
  quoted widget fence (E1), and a `~~~widget:` fence is an embed in HTML but
  literal in `/md/` (E3). Tracking backtick depth alone would miss both.

**Revised fix scope.** The `/md/` parser follows ordinary fence rules, which
is what the HTML side already does:

- A top-level fence with a `widget:` info string is an embed, whatever its
  length (three or more) and whether it is backticks or tildes. The closer
  must match the opener's character and be at least as long.
- Anything inside another fence is literal text.

Indented code blocks (E2) are left out: emkoma does not implement them
either, so there is no HTML behaviour to match. The asymmetric handling of an
unregistered name (D2) is a separate question and is not part of this fix.

All HTML behaviour here is emkoma's; no other renderer was tried. `leaf` mode
was not run. The rating stays Should.

---

## Verification and history (2026-11-24)

**History: never fixed in the framework, and no attempt exists.**
- `core/widget/widget.parser.ts` has three commits on all branches (cdd03b9,
  1e06667, 5097a88), all refactors. No branch or stash touches the parser,
  `md.renderer.ts` or `md.util.ts` for this.
- What exists are guide-side workarounds:
  - **f651849** (2026-05-21) moved four guide pages (hono and three
    markdown-renderer pages) to a four-backtick fence quoting a
    `` ```router-slot `` block, because emkoma mangled the inline form. That
    shape is exactly what triggers the router-slot variant below in `/md/`.
  - **dbdaa9b** (2026-08-01) published the gallery with the `usageParts`
    workaround in `guide/routes/gallery/[name].page.ts` and filed this issue.
- 2026-11-17 and 2026-11-18 analysed it and revised the fix scope. Nothing was
  implemented.

**Re-verified on bad9533.** All eight rows of the 2026-11-18 table reproduce
under `/md/` versus `/html/`. Two findings are new:

- **Router-slot variant.** A parent `.page.md` that quotes `` ```router-slot ``
  inside a four-backtick fence, with a real slot below it: in
  `/md/qparent/kid` the child content is put **inside the quoted example** and
  the real slot is stripped. `/html/` is correct. The sites are
  `core/renderer/md.renderer.ts:60` (`replaceAll`), `:34` (first match wins)
  and `:38` (strips every slot). `core/component/page.component.ts:40`
  (`includes("```router-slot")`) is fence-blind too; it was read but not run.
- **Guide pages affected now:** `/md/widgets` (3 error blocks), plus `/hono`,
  `/markdown-renderer`, `/markdown-renderer/emkoma`, `/marked` and
  `/markdown-it` (one widget error block and one emptied router-slot example
  each).

Corrections:
- **`rewriteMdLinks` (`core/util/md.util.ts:18`) is not a valid precedent.**
  It flips state on any line starting with three backticks and ignores both
  fence length and `~~~`. Reproduced: a four-backtick example containing one
  inner fence leaves the rest of the page un-rewritten. It needs the same fix.
  A correct in-repo precedent is the line scanner in
  `core/util/help.util.ts:41-49`.
- The opener regex also matches **mid-line** (`text ```widget:clock`) and when
  indented four spaces. CommonMark and emkoma allow at most three spaces of
  indent and an opener at the start of the line.
- **Existing tests pin today's non-CommonMark behaviour** and must change with
  the fix: `test/unit/widget.parser.test.ts:172` (`~~~widget:` gives 0
  blocks), `:223` and `:235` (mid-line opener and closer match).
- Not affected: `/html/` and `/app/`, which go through the pluggable
  `MarkdownRenderer` (emkoma follows CommonMark). 8af1a89 doesn't change this.

**Fix scope (it confirms 2026-11-18):** one small line scanner in core.
- Opener: `^ {0,3}(`{3,}|~{3,})` plus an info string.
- Closer: the same character, at least as long as the opener.
- Content inside an open fence is literal.

Use it in `parseWidgetBlocks`, the three router-slot sites, `page.component.ts`
and `rewriteMdLinks`, then delete `usageParts`. No dependency.

**Severity: Should.** Higher than "docs only": `/md/` is the rendering meant
for machines and LLMs, and child content ends up in the wrong place there.
