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
