import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { MODES, run, stats } from "./perf.util.ts";

/**
 * Interleaved server timing: A, B, A, B… so machine drift hits both sides
 * equally. Usage: bun test/perf/ab.perf.ts <labelA>=<repoDirA> <labelB>=<repoDirB> [--rounds=3]
 */

const pairs = process.argv.slice(2).filter((a) => !a.startsWith("--") && a.includes("="));
const rounds = Number(process.argv.find((a) => a.startsWith("--rounds="))?.slice(9) ?? 3);
if (pairs.length !== 2) {
  console.error("usage: bun test/perf/ab.perf.ts <labelA>=<dirA> <labelB>=<dirB> [--rounds=3]");
  process.exit(2);
}
const sides = pairs.map((p) => {
  const [label, dir] = p.split("=") as [string, string];
  return { label, dir: resolve(dir) };
});

type Totals = Record<string, number[]>;
const totals: Record<string, Totals> = {};
const queries: Record<string, Record<string, number>> = {};

for (let round = 0; round < rounds; round++) {
  for (const side of sides) {
    const label = `ab-${side.label}-${round}`;
    const result = await run(
      ["bun", "test/perf/run.perf.ts", label, "--skip=browser,compat,suites"],
      { cwd: side.dir },
    );
    if (result.code !== 0) throw new Error(`${side.label}: ${result.stderr.slice(-500)}`);
    const data = JSON.parse(
      await readFile(resolve(side.dir, ".claude/perf/results", `${label}.json`), "utf-8"),
    );
    totals[side.label] ??= {};
    queries[side.label] ??= {};
    for (const mode of MODES) {
      const cases = data.server[mode].cases as {
        timeMs: { median: number };
        ops: { query?: number };
      }[];
      const sum = cases.reduce((n, c) => n + c.timeMs.median, 0);
      const series = totals[side.label]![mode] ?? [];
      series.push(sum);
      totals[side.label]![mode] = series;
      queries[side.label]![mode] = cases.reduce((n, c) => n + (c.ops.query ?? 0), 0);
    }
    console.error(`  round ${round + 1}/${rounds} ${side.label} done`);
  }
}

const a = sides[0]!;
const b = sides[1]!;
console.log(
  `| mode | ${a.label} ms | ${b.label} ms | change | ${a.label} queries | ${b.label} queries |`,
);
console.log("|---|---|---|---|---|---|");
for (const mode of MODES) {
  const ma = stats(totals[a.label]![mode]!).median;
  const mb = stats(totals[b.label]![mode]!).median;
  const change = ma > 0 ? `${mb >= ma ? "+" : ""}${Math.round(((mb - ma) / ma) * 100)}%` : "–";
  console.log(
    `| ${mode} | ${ma.toFixed(2)} | ${mb.toFixed(2)} | ${change} | ${queries[a.label]![mode]} | ${queries[b.label]![mode]} |`,
  );
}
process.exit(0);
