# `experimentalUseTemplate`'s slot regex is byte-exact, not whitespace-tolerant

## Problem

The HTML-source path of `experimentalUseTemplate` matches slots with a regex
that requires a literal, unbroken `</slot>` and literal `"`/`'` quotes around
the slot name. Any reformatting that reflows the template text — an editor's
format-on-save, a different tool, even hand-editing — can silently break slot
substitution without raising an error anywhere.

Found via a real, reproducible production bug in a consumer app (hardkore
scaffold's `routes/accounts/index.page.html`). Prettier's HTML printer wrapped
this:

```html
<slot name="total"></slot></span>
```

into this (valid HTML — browsers don't care about whitespace before `>`):

```html
<slot name="total"></slot
></span>
```

The `total` slot's own closing tag no longer matches `</slot>` literally, so
when its substitution regex runs, the non-greedy `[\s\S]*?` doesn't stop
there — it keeps consuming forward until the *next* contiguous `</slot>` it
can find, which belonged to an unrelated `nextDisabled` slot several lines
later. The replacement then deletes everything in between, including the
opening `<a class="page-btn...` of a pagination "Next" button. The corrupted
markup renders in the browser as literal text (`1" href='accounts?offset=20
&limit=20' >Next`) with no exception, no warning, nothing in server logs —
the request returns 200 with plausible-looking-but-wrong HTML.

Separately, the regex requires literal `"`/`'` around the slot name
(`name=["']${name}["']`). A slot nested inside an already-double-quoted HTML
attribute, escaped as `&quot;` (e.g. `class="page-btn<slot
name=&quot;prevDisabled&quot;></slot>"`), never matches at all — the slot
silently stays unfilled in the output, with no error either. (Workaround for
this half exists — single-quote the outer attribute so the slot's own
`name="x"` doesn't need entity-escaping — but nothing in the API surface
signals that this is required.)

## Where

`core/component/abstract.component.ts:164` (dist: `dist/emroute.js:1076` in
the installed 1.13.0):

```typescript
for (const [name, content] of Object.entries(slots)) {
  if (name === 'default') continue;
  result = result.replaceAll(
    new RegExp(`<slot\\s+name=["']${name}["'][^>]*>[\\s\\S]*?</slot>`, 'g'),
    content,
  );
}
```

Same fragility applies to the markdown-template path's `slot:${name}` string
replacement two branches up (line 136) — less exposed since it's a plain
string match with no regex-quantifier backtracking risk, but it's also
whitespace-sensitive (`slot:name` written as `slot: name` or across a line
break silently won't match).

## Expected

At minimum, tolerate the whitespace a formatter or a human would reasonably
introduce without changing meaning:

- Closing tag: `` `</slot\\s*>` `` instead of the literal `` `</slot>` ``.
- Consider also tolerating whitespace between `<slot` and `name=` beyond the
  single space already required (e.g. newlines), and between `=` and the
  quote.

Ideally also close the two failure modes that currently degrade silently
instead of erroring:

1. A `<slot name="x">` present in the template with no matching key in the
   `slots` object passed to the fill function is already silently skipped
   (existing, arguably intentional — optional slots). But a slot whose
   *regex* fails to match for a syntactic reason (broken closing tag, entity-
   escaped quotes) is indistinguishable from that at runtime. Some way to
   detect "this slot name exists in the template but was never actually
   substituted" — even a dev-mode warning — would have caught both bugs
   immediately instead of shipping to a rendered page.
2. The non-greedy `[\s\S]*?</slot>` reaching *past* its own intended slot and
   consuming an unrelated later one is the more dangerous failure mode here —
   it doesn't just leave a slot unfilled, it deletes real markup. Anchoring
   each slot's closing match more precisely (e.g. requiring the content
   between open and close to not itself contain another `<slot` — real slots
   in this codebase are never nested) would turn a silent multi-line deletion
   into, at worst, a same-slot no-match.

## Impact

Any consumer app's route/widget `.html` companion using multiple `<slot>`
tags is one reformat away from silently corrupted output in production, with
no exception, no log line, and a 200 response. In the consumer repo this was
found in, it took down both a resource list's pagination controls and, via
a related but separate line-based-markdown issue in the same files, an
entire form's field rendering — two different symptoms from the same class
of formatter-vs-regex mismatch, on the same day, in the same file tree.

## Workaround

In the consumer app: exclude route companion `.html` files from Prettier
entirely (`.prettierignore`), and hand-author `<slot>` tags with contiguous
closing tags and non-entity-escaped quoting (single-quote the outer
attribute when a slot must sit inside one). This avoids the trigger but does
nothing for hand-editing mistakes or any other tool that reflows the file.

## Resolution

**Resolved in 1.13.1.** `experimentalUseTemplate` (`core/component/abstract.component.ts`)
now matches slots with a whitespace-tolerant closing tag (`</slot\s*>`), stops the
content match before any subsequent `<slot` so a broken close can never consume a
later sibling slot (the markup-deleting failure mode), and accepts entity-escaped
quotes (`&quot;`/`&#34;`/`&#39;`). Slot and template names are regex-escaped
(`escapeRegExp`) so metacharacter names match literally and never throw. As a
related fix, filled content is inserted via a function replacement on both the HTML
and Markdown paths, so `$` sequences (e.g. `$5.00`) are no longer interpreted as
replacement patterns. Covered by robustness tests in
`test/unit/abstract.component.test.ts`. The dev-mode "slot present but never
substituted" warning suggested above was intentionally deferred (no established
dev-mode flag; would be noisy).
