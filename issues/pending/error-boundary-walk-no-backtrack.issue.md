# Error-boundary lookup doesn't backtrack like route matching does

## Problem

`RouteTrie.walk()` (actual route matching) explicitly backtracks: if descending
into a static child fails to produce a match, it falls back to `node.dynamic`;
if that also fails, it un-does the bound param and falls back to `node.wildcard`
at the same level. `RouteTrie.walkForBoundary()` (error-boundary lookup) has no
such fallback — once it commits to a branch (static, then dynamic, then
wildcard, in that priority order) it recurses unconditionally and returns
whatever that path yields, with no concept of "this path didn't actually lead to
a page" and no attempt to try a shallower wildcard instead.

Concretely: requesting a URL like `/accounts/nonexistent/deeply/nested/path` —
which has no real matching route beyond `/accounts`'s own wildcard catch-all
(`routes/accounts/index.page.ts`) — actually renders via the wildcard branch of
`walk()`. But `findErrorBoundary()` → `walkForBoundary()` instead greedily
descends into `node.dynamic` (the `[id]` child) at the second segment and
returns *that* node's accumulated `errorBoundary`, because nothing in
`walkForBoundary` backtracks out of the dynamic branch when it dead-ends.

Verified live: `GET /html/accounts/nonexistent/deeply/nested/path` returned the
`routes/accounts/[id]/index.error.ts` boundary's copy, even though the page that
actually renders for that URL (before any error) is `accounts/index.page.ts` via
its wildcard, which should be covered by the shallower `routes/accounts/index.error.ts`
boundary instead. A second probe (`/accounts/nonexistent/deeply`) reproduced it;
a control on a real static route (`/accounts/create`) was unaffected.

## Where

`core/router/route.trie.ts` — contrast the two methods.

`walk()` backtracks (lines 88–146), notably:

```typescript
// Dynamic
if (node.dynamic) {
  const { param, child } = node.dynamic;
  params[param] = this.safeDecode(segment);
  const childPattern = pattern === '/' ? `/:${param}` : `${pattern}/:${param}`;
  const result = this.walk(child, segments, index + 1, params, childPattern);
  if (result) return result;
  delete params[param];
}

// Wildcard
if (node.wildcard && (node.wildcard.child.files || node.wildcard.child.redirect)) {
  ...
}
```

`walkForBoundary()` does not (lines 148–174):

```typescript
if (node.dynamic) {
  return this.walkForBoundary(node.dynamic.child, segments, index + 1, node.dynamic.child.errorBoundary ?? deepest);
}

if (node.wildcard) {
  return node.wildcard.child.errorBoundary ?? deepest;
}
```

The dynamic branch here is an unconditional `return` — there's no `if (result)`
check, so a dead-end down the dynamic path is never retried against
`node.wildcard` at the same level the way `walk()` retries.

## Expected

`walkForBoundary()` should pick the boundary belonging to the node that `walk()`
would actually resolve to, not independently re-derive a path through the tree
with weaker logic. Simplest fix: have boundary lookup consult the already-matched
`ResolvedRoute` from `match()` (walk to *that* node's ancestors) instead of
re-walking the tree from scratch with different fallback rules.

## Impact

Low severity, narrow trigger: only affects requests whose URL doesn't correspond
to a real matching route beyond a wildcard catch-all — i.e. malformed or junk
trailing path segments under a subtree that also has a dynamic child alongside
the wildcard. In that case the error boundary shown for an uncaught exception can
come from the wrong scope (a dynamic child that was never actually part of the
rendered page's path) instead of the boundary that actually covers the page that
rendered. All well-formed requests and real route paths tested were correct
(`/accounts`, `/accounts/create`, `/accounts/:id`, `/accounts/:id/edit`,
`/accounts/:id/delete`).

## Workaround

None identified. Practical impact is low since it only manifests on
already-malformed/unmatched-deep paths where the response is a generic error
either way — the wrong boundary just changes which generic error copy is shown,
not availability.

## Investigation (2026-07-17)

Confirmed accurate — code and line numbers match exactly (`walkForBoundary` at
`core/router/route.trie.ts:148-174`, dynamic branch at 165-167, no `if (result)`
guard, unlike the equivalent block in `walk()` at 121-128).

Traced the repro by hand against `walk()` vs `walkForBoundary()` for
`/accounts/nonexistent/deeply/nested/path` assuming the described route set
(`accounts/index.page.ts` wildcard, `accounts/[id].page.ts` +
`accounts/[id]/{edit,delete}.page.ts` dynamic subtree, `accounts/index.error.ts`
+ `accounts/[id]/index.error.ts` boundaries):

- `walk()`: descends into `accounts.dynamic.child` at segment 2
  (`nonexistent`), dead-ends at segment 3 (`deeply` — no static/dynamic/wildcard
  child there), returns `undefined` up to the `accounts` frame, which then
  falls through to `accounts.wildcard` and matches `accounts/index.page.ts`.
  Matches the issue's claim.
- `walkForBoundary()`: descends into `accounts.dynamic.child` unconditionally
  at the same segment, updates `deepest` to
  `accounts.dynamic.child.errorBoundary` (`accounts/[id]/index.error.ts`), then
  at the `deeply` segment falls through every branch to the final
  `return deepest` — never reconsiders `accounts.wildcard`. Confirms the wrong
  boundary is returned exactly as described.

Checked feasibility of the suggested fix ("consult the already-matched
`ResolvedRoute` instead of re-walking"). `ResolvedRoute`
(`core/router/route.resolver.ts:13-17`) currently only carries
`{ node, pattern, params }` — no ancestor/boundary trail — so this can't be
done by reading fields off today's `match()` result as-is. The fix requires
`walk()` itself to accumulate a `deepest`-style error-boundary value as it
backtracks (mirroring the accumulator pattern already used in
`walkForBoundary`) and expose it on `ResolvedRoute` (e.g. an `errorBoundary?:
string` field), then have boundary lookup consume that instead of
independently re-walking. This is a minimal, single-source-of-truth change —
`walk()` already visits every node on the winning path; it just needs to also
track the deepest boundary as a byproduct.

Bonus finding, not in original writeup: `Pipeline.findErrorBoundary()`
(`core/pipeline/pipeline.ts:98-103`) calls `this.getResolver()` independently
from `Pipeline.match()`'s own call (`pipeline.ts:79-84`) — a second manifest
fetch + resolver rebuild on every error path
(`core/renderer/ssr.renderer.ts:45` then `:109`). Folding boundary resolution
into the already-matched result (per the fix above) would also remove this
redundant fetch, not just fix correctness.

No existing test covers this path: `test/unit/route.trie.test.ts`'s
`"error boundaries"` describe block (lines 203-272) never combines a dynamic
dead-end with a wildcard fallback at the parent level, and the `"backtracking"`
describe block (149-201) only exercises `match()`, not `findErrorBoundary()`.
A fix would need a new case there.
