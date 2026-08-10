import { RouteTrie } from "../../core/router/route.trie.ts";
import type { RouteNode } from "../../core/type/route-tree.type.ts";

/** Build a realistic tree: mixed static depth, dynamic segments, one wildcard. */
function buildTree(routeCount: number): { tree: RouteNode; patterns: string[]; paths: string[] } {
  const tree: RouteNode = { files: { md: "/routes/index.page.md" } };
  const patterns: string[] = ["/"];
  const paths: string[] = [];
  const files = { ts: "x.page.ts" };

  const put = (segs: string[], pattern: string, path: string) => {
    let node = tree;
    for (const seg of segs) {
      if (seg.startsWith(":")) {
        node.dynamic ??= { param: seg.slice(1), child: {} };
        node = node.dynamic.child;
      } else {
        node.children ??= {};
        node.children[seg] ??= {};
        node = node.children[seg]!;
      }
    }
    node.files = files;
    patterns.push(pattern);
    paths.push(path);
  };

  for (let i = 0; i < routeCount; i++) {
    const depth = (i % 4) + 1;
    const segs: string[] = [];
    const real: string[] = [];
    for (let d = 0; d < depth; d++) {
      if (d === depth - 1 && i % 3 === 0) {
        segs.push(":id");
        real.push("42");
      } else {
        segs.push(`s${i}-${d}`);
        real.push(`s${i}-${d}`);
      }
    }
    put(segs, "/" + segs.join("/"), "/" + real.join("/"));
  }
  return { tree, patterns, paths };
}

/** Sort by specificity: static beats dynamic beats wildcard, deeper beats shallower. */
function specificity(pattern: string): number {
  const segs = pattern.split("/").filter(Boolean);
  let score = segs.length * 10;
  for (const s of segs) {
    if (s.endsWith("*")) score -= 5;
    else if (s.startsWith(":")) score -= 2;
  }
  return -score;
}

function bench(label: string, iterations: number, fn: () => void): number {
  fn();
  const t0 = Bun.nanoseconds();
  for (let i = 0; i < iterations; i++) fn();
  const perOp = (Bun.nanoseconds() - t0) / iterations / 1000;
  console.log(`  ${label.padEnd(46)} ${perOp.toFixed(2)} µs`);
  return perOp;
}

for (const n of [10, 50, 200]) {
  const { tree, patterns, paths } = buildTree(n);
  const sorted = [...patterns].sort((a, b) => specificity(a) - specificity(b));
  const first = paths[0]!;
  const last = paths[paths.length - 1]!;
  const miss = "/no/such/route/here";

  console.log(`\n=== ${n} routes ===`);

  const trie = new RouteTrie(tree);
  bench("trie: construct", 20000, () => {
    new RouteTrie(tree);
  });
  bench("trie: match (first route)", 50000, () => {
    trie.match(first);
  });
  bench("trie: match (last route)", 50000, () => {
    trie.match(last);
  });
  bench("trie: match (miss)", 50000, () => {
    trie.match(miss);
  });

  bench("URLPattern: compile all patterns", n <= 50 ? 300 : 100, () => {
    for (const p of sorted) new URLPattern({ pathname: p });
  });

  const compiled = sorted.map((p) => ({ pattern: p, up: new URLPattern({ pathname: p }) }));
  const scan = (path: string) => {
    for (const c of compiled) {
      const m = c.up.exec({ pathname: path });
      if (m) return m;
    }
    return undefined;
  };
  bench("URLPattern: scan (first route)", 20000, () => {
    scan(first);
  });
  bench("URLPattern: scan (last route)", 5000, () => {
    scan(last);
  });
  bench("URLPattern: scan (miss — full list)", 5000, () => {
    scan(miss);
  });
}
