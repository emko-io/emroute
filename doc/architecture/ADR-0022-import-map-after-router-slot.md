# ADR-0022: Import Map and App Script Stay After `<router-slot>`

**Status**: Accepted
**Date**: 2026-07-12
**Decision Makers**: Development Team

## Context

`Emroute.buildHtmlShell()` (`core/server/emroute.server.ts:240-286`) generates
the default shell as:

```html
<body>
  <router-slot></router-slot>${importMapHtml}${scriptHtml}
</body>
```

`injectSsrContent()` (`core/server/emroute.server.ts:288-305`) then fills that
`<router-slot>` with the page's rendered HTML. So in the final document,
SSR page content sits *before* `<script type="importmap">` and
`<script type="module" src="/app.js">`, not after.

This has a concrete consequence: per the import-maps spec, an import map only
affects module scripts that haven't started fetching yet. Any inline
`<script type="module">` an author embeds directly in page content (a
`.page.html` file, or a string returned from `renderHTML()`) lands inside
`<router-slot>` — before the import map tag — so it cannot resolve bare
specifiers (`import x from 'dayjs'`) through the import map. It would need a
literal specifier (a relative path or full URL) instead.

The question raised: should the shell instead emit the import map (and
possibly the app script) in `<head>`, ahead of `<router-slot>`, so inline page
scripts can rely on the import map like any other module in the project?

## Decision

No. The shell keeps emitting the import map and `app.js` after
`<router-slot>`, exactly as implemented today. This is the deliberate
ordering, not an oversight to fix.

Content-first, script-last is the same page-load story emroute already
commits to: SSR HTML is meant to reach and paint in the browser without
waiting on JavaScript (`none` and `leaf` modes work with JS disabled;
`guide/routes/index.page.md:49` — "SSR-fast first paint, then live"). An
inline, `src`-less `<script type="importmap">` blocks HTML parsing
synchronously at the point it's encountered — that's true of any inline
script, import-map or not. Positioned at the end of `<body>`, that pause
happens *after* all SSR content has already reached the parser and can paint.
Moving it into `<head>` would move that pause in front of the content on
every request, in every mode that emits JS, to fix a scenario that is both
narrow and already discouraged: ADR-0009 already establishes that inline
`<script>` tags are not the sanctioned extension point for client behavior
(they don't even activate under SPA re-render via `innerHTML`) — widgets and
custom elements are. Those load via `import()` calls made from inside
`app.js`, which is unaffected by this ordering because `app.js`'s own
`<script type="module">` tag is *already* positioned after the import map
(`importMapHtml` is concatenated before `scriptHtml` in the same template
string, `core/server/emroute.server.ts:283`).

The cost/benefit also isn't even across SPA modes:

- **`leaf`** has no client router at all — widgets hydrate, but nothing about
  hydration timing benefits from the import map arriving earlier. Front-
  loading it would be pure regression for this mode.
- **`only`** ships an empty `<router-slot>` (no SSR content) — ordering
  relative to content is moot.
- **`root`** is the only mode with any argument for it, and even there SSR
  content should still be able to paint before the router boots; that's the
  entire point of shipping SSR in the first place.
- **`none`** never emits an import map (`needsJs` is false when
  `spa === 'none'`), so the question doesn't apply.

## Consequences

### Positive

- SSR content in `none`, `leaf`, and `root` modes reaches the browser and can
  paint before any script processing, independent of import map size —
  consistent with the "works without JS" and "SSR-fast first paint" claims
  the framework already makes.
- No perf regression is traded for a capability (bare specifiers in inline
  page scripts) that the framework already steers consumers away from via
  ADR-0009.
- `buildHtmlShell()` stays a single simple template — one append point for
  everything JS-related, no split placement logic to maintain.
- Zero impact on framework-owned module loading: `app.js`, lazily-loaded
  widgets, and lazily-loaded elements all resolve bare specifiers correctly
  today, because they run after `app.js`'s own script tag, which is already
  positioned after the import map.

### Negative

- Inline `<script type="module">` written directly inside `.page.html`
  content, or returned from a component's `renderHTML()`, cannot use bare
  specifiers from the import map — only literal relative/absolute URLs work
  there. This is not obvious from reading `importmap.json` alone and should
  be called out in documentation as a known limitation.
- Consumers who genuinely need that pattern have no in-framework toggle for
  it — they must supply a custom `index.html` (`resolveShell()`,
  `core/server/emroute.server.ts:307-316`, used as-is when present) and
  place the import map in `<head>` themselves, which also forfeits automatic
  `importmap.json` merging (`guide/routes/browser-js.page.md:465`: *"When
  providing a custom index.html, importmap.json is not merged
  automatically — you manage the full import map in your HTML."*).

### Neutral

- Does not affect `only` mode (empty `router-slot`) or `none` mode (no
  import map emitted).
- Reinforces, rather than changes, existing ADR-0009 guidance: inline
  scripts in rendered content are a known-limited escape hatch, not a
  supported extension point.

## References

- Code: `core/server/emroute.server.ts:240-286` (`buildHtmlShell` — template
  order: `<router-slot>` then import map then app script)
- Code: `core/server/emroute.server.ts:288-305` (`injectSsrContent` — fills
  `<router-slot>` with page content)
- Code: `core/server/emroute.server.ts:307-316` (`resolveShell` — custom
  `index.html` escape hatch, used as-is when present)
- Doc: `guide/routes/browser-js.page.md:455-467` (custom `index.html`
  requirements; manual import map merging)
- Doc: `guide/routes/index.page.md:49` ("SSR-fast first paint, then live")
- Related: ADR-0009 (No Inline Script Activation) — same boundary: inline
  scripts are not a sanctioned extension point; widgets/custom elements are.
- External: [WHATWG HTML — Import maps](https://html.spec.whatwg.org/multipage/webappapis.html#import-maps) —
  an import map only affects module scripts that have not yet started
  fetching.

## Notes

If this becomes a recurring pain point, the fix is not to reorder the default
shell but to point consumers at the mechanisms that already exist: a custom
`index.html` for full control over placement, or — the actually-sanctioned
mechanism per ADR-0009 — a widget or custom element, which loads through
`app.js` and therefore always sees the import map already registered.
