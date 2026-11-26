# Stale statements in ADRs, guide and comments

Found while verifying the pending issues on 2026-11-24. Each one was checked
against the current code.

- **ADR-0004, line 33:** maps `projects/[id].error.ts` to `/projects/:id`.
  Boundaries are scoped to their directory and the filename is ignored, so it
  covers `/projects` (`runtime/abstract.runtime.ts:733-738`;
  `guide/routes/error-handling.page.md:84-96` documents this correctly).
- **ADR-0004, lines 46-51:** "directory index takes precedence … both produce
  /about". This contradicts ADR-0002's catch-all semantics for `index.page.*`
  and the guide's collision pages (`guide/routes/collision-static*`).
- **`guide/routes/spa-mode.page.md:130`:** "Links use the HTML base path
  (`/html` by default…)", stated for all modes. In `root` mode the shell is served with `<base href="/app/">`
  (`core/server/emroute.server.ts:117`, `:255`), so relative links resolve into
  `/app/`.
- **`src/overlay/overlay.css.ts:8-9`:** the comment says the sheet "lands
  after the consumer's own styles". Since d1b1575 it is prepended
  (`src/overlay/overlay.service.ts:180`). This is a client-facing file, so the
  fix is to delete the comment, not reword it.
- **`doc/spa-flow.md:57`:** "Blob URL import works". That came from a spike
  module with no imports. Relative imports don't work from a blob (see
  `fetch-runtime-blob-module-imports.issue.md`).

Severity: Should for the ADR rows (they misdirect anyone reading the
architecture); Could for the rest.
