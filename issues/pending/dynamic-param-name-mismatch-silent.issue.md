# A leaf `[id]` and a directory `[uid]/` silently share one param name

## Problem

A dynamic leaf and a dynamic directory at the same level scan into one
`dynamic` slot. `node.dynamic ??= { param, child: {} }`
(`runtime/abstract.runtime.ts:177` for the incremental merge, and `:723` for
the full scan) keeps whichever param name it sees first. Which one wins depends
on scan order. The other name is dropped with no warning.

```
routes/users/[id].page.ts
routes/users/[uid]/posts.page.ts
```

`GET /md/users/7/posts` renders `[uid]/posts.page.ts` with
`params = { id: "7" }`, so the page that reads `params.uid` gets `undefined`.

The shared node itself is documented design: a flat leaf next to a same-named
directory becomes the layout (see
`bracketed-leaf-and-directory-share-node.issue.md`, resolved). What isn't
documented is the name collision.

## Evidence (2026-11-24)

A real `routes/` tree, `BunFsRuntime` and `Emroute.create({ spa: "none" })`.
The manifest shows both files on `users.dynamic` with `param: "id"`. The
response contains `[USER-POSTS isLeaf=true params={"id":"7"}]`.

## Fix sketch

Where `node.dynamic` already exists with a different `param`, say so
explicitly. That's the two scanner sites above plus `resolveTargetNode` in
`core/util/route-tree.util.ts`. Choose between:
- **throw:** consistent with how other collisions are surfaced;
- **warn:** needs a logger, see `emroute-create-logger-option-missing.issue.md`.

Document the rule ("sibling dynamic segments must use the same param name") in
`guide/routes/routing.page.md` or `nesting.page.md`.

## Severity

Could. Each user hits it once, during development. But it's silent, and the
failure (an undefined param) is far from its cause.
