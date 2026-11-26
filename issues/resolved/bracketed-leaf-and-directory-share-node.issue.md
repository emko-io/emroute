# A bracketed leaf page and its same-named directory resolve to one shared trie node

> **Scope correction (2026-07-18):** this is not actually bracket-specific — a
> plain static leaf (`docs.page.ts`) and its same-named directory (`docs/`)
> collapse onto the exact same node too. See "Correction" section below for
> proof. The bracketed/dynamic case is just the most common trigger in
> practice, not a special case of the underlying tree structure.

## Problem

`resolveTargetNode()` and the directory-segment walk used while scanning routes
handle a bracketed name identically: both do `node.dynamic ??= { param, child: {} }`
and then descend into `node.dynamic.child`. There is no distinction between "the
dynamic segment's own leaf route" and "routes nested one level under the dynamic
segment" — a flat bracketed page file and a same-named bracketed directory land on
the exact same `RouteNode`.

Concretely: `routes/accounts/[id].page.ts` (an account detail view) and
`routes/accounts/[id]/edit.page.ts` + `routes/accounts/[id]/delete.page.ts`
(sibling operations nested one level deeper) all resolve to one shared node. Any
per-node feature keyed off that node — most visibly `errorBoundary` — can't tell
them apart: a `routes/accounts/[id]/index.error.ts` file scopes to `/accounts/:id`
*and* everything nested under it, including the detail view itself. There is no
way to give `[id].page.ts` an error boundary distinct from its nested siblings.

Verified live: an uncaught exception on `/accounts/:id` (the flat detail view, not
under `[id]/`) was caught by the `[id]/index.error.ts` boundary meant for
edit/delete, not a boundary scoped to the detail view alone — because there is no
node to scope one to.

## Where

`core/util/route-tree.util.ts`, `resolveTargetNode()` (lines 24–28):

```typescript
if (name.startsWith('[') && name.endsWith(']')) {
  const param = name.slice(1, -1);
  node.dynamic ??= { param, child: {} };
  return node.dynamic.child;
}
```

`runtime/abstract.runtime.ts`, the incremental directory-segment walk (lines
160–169), doing the same thing for a bracketed *directory* segment:

```typescript
for (const dir of dirSegments) {
  if (dir.startsWith('[') && dir.endsWith(']')) {
    const param = dir.slice(1, -1);
    node.dynamic ??= { param, child: {} };
    node = node.dynamic.child;
  } else {
    node.children ??= {};
    node.children[dir] ??= {};
    node = node.children[dir]!;
  }
}
```

Same shape, same target (`node.dynamic.child`), for what are conceptually two
different things — a leaf route and a nested subtree.

## Expected

Either:

1. **Document it.** The error-handling guide (`guide/routes/error-handling.page.md`)
   shows a `.error.ts` file living directly inside a directory alongside page
   files, which reads as "one boundary per directory," but doesn't call out that a
   bracketed leaf file and a bracketed directory of the same name are the *same*
   node. A line in the file-naming table (or the error-handling guide directly)
   would prevent authors from assuming isolation that doesn't exist. This is the
   low-cost fix.

2. **Give the leaf its own node**, e.g. store a bracketed leaf file's `files` on a
   dedicated child (`dynamic.child.leaf` or similar) distinct from
   `dynamic.child`, which would continue to hold nested directory children. More
   invasive — touches route matching (`RouteTrie.walk`), boundary lookup, and the
   manifest shape — but would make `[id].page.ts` addressable independently of
   `[id]/`.

Option 1 is probably the right first step regardless of whether 2 is ever done.

## Impact

Anyone relying on per-route error boundaries (or any future per-node feature)
expecting isolation between a dynamic leaf page and its nested sibling routes will
get incorrect/overbroad behavior for the leaf page, silently — no error, no
warning, it just resolves to the shared node. Found while building a reference
scaffold intended to demonstrate emroute's error-handling layers accurately.

## Workaround

None for true isolation. The leaf page and its nested siblings must share one
boundary, or the leaf page must be moved into its own uniquely-named directory
(changing its URL segment) to get separate scoping.

## Investigation (2026-07-17)

Confirmed accurate by reading the current source. One correction/addition to
the "Where" section: the directory-segment walk is duplicated in **two**
places in `runtime/abstract.runtime.ts`, not one — both do the identical
`node.dynamic ??= { param, child: {} }; node = node.dynamic.child`:

- `scanRoutes()` (lines 712–724) — full initial directory scan.
- `mergeRouteIntoManifest()` (lines 160–169) — incremental watch-mode update,
  the copy originally cited.

Both converge on the same `node.dynamic.child` as `resolveTargetNode()`, so
the collision isn't a scan-vs-incremental divergence — it's consistent, and
baked into the tree shape itself. A fix to Option 2 needs to touch both
manifest-building code paths (plus their `prune*FromManifest` counterparts in
the same file), not just one.

Also checked `test/unit/route-tree.util.test.ts:132-143` ("deeply nested
paths" describe block) — it currently *asserts* today's merged behavior as
correct (`blog.dynamic.child === post`, and `post` gets a `comments` child
placed directly on it). No existing test pins the leaf/directory collision
down as a bug, but none would need to change for Option 1 (doc-only), and
Option 2 would need this test updated to reflect the new node shape.

Related but distinct: `error-boundary-walk-no-backtrack.issue.md` covers a
separate bug in `RouteTrie.walkForBoundary()` (missing backtracking during
lookup). That's about traversal logic *given* the current tree shape; this
issue is about the tree shape itself having no separate node to look up in
the first place. Fixing one does not fix the other — both would need
addressing for error boundaries to fully isolate a bracketed leaf from its
nested siblings.

## Correction (2026-07-18): the bug is not bracket-specific

Re-examined after a prompt to double check whether this is genuinely a
bracket/dynamic-only quirk or whether static names have the same problem (or
whether the difference is intentional by design). Verified empirically by
running the actual `resolveTargetNode()` plus a verbatim copy of the
`scanRoutes()` directory-walk against synthetic file lists:

```
=== STATIC case ===
docsNode.files (from docs.page.ts): { ts: "docs.page.ts" }
docsNode.errorBoundary (from docs/index.error.ts): docs/index.error.ts
docsNode.children (nested): { "getting-started": { files: { ts: "docs/getting-started.page.ts" } } }
=> flat leaf files and nested-dir errorBoundary on SAME node: true

=== DYNAMIC case (original issue) ===
idNode.files ([id].page.ts): { ts: "accounts/[id].page.ts" }
idNode.errorBoundary ([id]/index.error.ts): accounts/[id]/index.error.ts
idNode.children (nested edit): { edit: { files: { ts: "accounts/[id]/edit.page.ts" } } }
=> flat leaf files and nested-dir errorBoundary on SAME node: true
```

**Result: identical collision, same shape, for both.** `docs.page.ts` (flat,
static) and `docs/getting-started.page.ts` + `docs/index.error.ts` (nested
static siblings) share `root.children.docs` exactly the way `[id].page.ts`
and `[id]/edit.page.ts` + `[id]/index.error.ts` share `accounts.dynamic.child`.
The root cause is in `resolveTargetNode()` and the directory-walk generally:
neither gives a **plain static name** or a **bracketed name** its own leaf
node — both branches return "the node itself" (`node.children[name]` /
`node.dynamic.child`) rather than a distinct child, so whatever the
directory-walk later reuses as the parent for nested files (or sets
`errorBoundary` on directly, for `.error.ts`) is the *same* object.

**The one deliberate exception is `index`.** `resolveTargetNode()`'s `index`
branch (`route-tree.util.ts:18-22`) is special-cased to create a distinct
`node.wildcard.child` when not at root — this is the documented "Index Page +
Catch-All" pattern (`guide/routes/nesting.page.md:335-345`): `docs.page.ts`
(exact `/docs`) and `docs/index.page.ts` (catch-all `/docs/*`) are
*intentionally* isolated onto separate nodes. Verified this isolation holds:

```
=== STATIC index+catchall case ===
docsNodeB.files (flat docs.page.ts): { ts: "docs.page.ts" }
docsNodeB.wildcard.child.files (docs/index.page.ts): { ts: "docs/index.page.ts" }
=> These are DIFFERENT nodes (wildcard.child isolated): true
```

But this isolation only covers the `.files`/`.redirect` payload for the
`index.page.ts` file itself — it does **not** extend to `errorBoundary`. A
`docs/index.error.ts` still sets `.errorBoundary` on `root.children.docs`
directly (the directory-walk node), which is the same node `docs.page.ts`'s
own files live on, regardless of whether `docs/index.page.ts` also exists.
So even in the fully-documented, intentional index+catch-all pattern, adding
an error boundary re-introduces the same ambiguity between "the flat exact
page" and "everything nested under this directory."

**Revised framing:** this issue should be read as "a flat leaf route file
(static or dynamic name) shares a node with its same-named directory" — not
"bracketed leaf." The `[id].page.ts` / `[id]/` example is a real, representative
trigger (and probably the most common one in practice, since REST-ish
`resource/[id]` + `resource/[id]/action` layouts are everywhere), but the fix
in "Expected" Option 2 needs to give **every** leaf name its own node
(mirroring what `index` already gets via `wildcard.child`), not just bracketed
ones, and Option 1's doc note should say the same about static names, not only
dynamic segments.

Scratch verification script (not part of the repo, kept for reproducibility):
`/private/tmp/claude-501/-Users-eldarko-emkodev-foundation-emroute/f677e882-70c9-408b-ab37-16c5979ecbfa/scratchpad/verify-static-collision.ts`

---

## Resolution (2026-11-17)

- **Verdict:** Not a defect: documented design.
- **MoSCoW:** Won't.

The sharing is the design, not an accident of it. A flat page file and its
same-named directory are one route node because the page **is** the layout
for that directory; that is what `context.isLeaf` exists for
(`guide/routes/nesting.page.md`). Error boundaries are scoped by URL prefix
(`guide/routes/error-handling.page.md`: "the file's directory determines the
scope … any route that starts with `/projects`"), and `/accounts/:id` is the
prefix of `/accounts/:id/edit`. A boundary in `[id]/` covering the `[id]`
page is that rule applied consistently.

Option 1 (document it) is done: the guide has a dedicated section,
"Caveat: a flat leaf page shares its boundary with its same-named directory",
covering static and dynamic names.

Option 2 (a separate leaf node) is declined. It changes the manifest shape,
route matching, both scan paths, their prune counterparts and the existing
trie tests, and it would break the layout pattern for everyone, to give one
scaffold a boundary granularity the prefix model does not promise. A page
that needs its own boundary can live in its own directory.

The file can move to `issues/resolved/`.

---

## Final resolution (2026-11-24): resolved as documented design

Re-verified on bad9533 with real `routes/` trees through `Emroute`:
- `/accounts/42` renders the `[id]` leaf.
- `/accounts/42/edit` renders the `[id]` page as the layout (`isLeaf=false`)
  with the child in its slot.
- No page is lost and no file overrides another.

The shared node is what makes the documented "flat file next to a same-named
directory is the layout" convention work (`guide/routes/nesting.page.md`
~:416-470). Boundary scoping to the directory is documented in
`guide/routes/error-handling.page.md:84-96` and :113-143. The only cost is
boundary granularity: a leaf can't have a boundary of its own.

Line numbers have moved: the directory walks are at
`runtime/abstract.runtime.ts:173-183` and `:720-731`.

Split out from this review:
- `dynamic-param-name-mismatch-silent.issue.md`: `[id].page.ts` next to
  `[uid]/` silently drops one param name.
- The ADR-0004 rows that contradict this design, in
  `stale-doc-statements.issue.md`.
