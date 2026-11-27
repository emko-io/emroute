import { run } from "./perf.util.ts";

export interface SuiteResult {
  code: number;
  pass: number | null;
  fail: number | null;
  skip: number | null;
  failures: string[];
  ms: number;
}

const SUITES: Record<string, string[]> = {
  typecheck: ["bunx", "tsc", "--noEmit"],
  lint: ["bunx", "biome", "lint", "core", "src", "server", "runtime", "test"],
  unit: ["bun", "test", "test/unit"],
  integration: ["bun", "test", "test/integration"],
  isolation: ["bun", "test", "test/isolation"],
  "browser:none": ["bun", "test", "test/browser/none"],
  "browser:leaf": ["bun", "test", "test/browser/leaf"],
  "browser:root": ["bun", "test", "test/browser/root"],
  "browser:only": ["bun", "test", "test/browser/only"],
};

function count(text: string, word: string): number | null {
  const match = text.match(new RegExp(`^\\s*(\\d+) ${word}$`, "m"));
  return match ? Number(match[1]) : null;
}

export async function runSuites(): Promise<Record<string, SuiteResult>> {
  const out: Record<string, SuiteResult> = {};
  for (const [name, cmd] of Object.entries(SUITES)) {
    const result = await run(cmd, { timeoutMs: 900_000 });
    const text = `${result.stdout}\n${result.stderr}`;
    out[name] = {
      code: result.code,
      pass: count(text, "pass"),
      fail: count(text, "fail"),
      skip: count(text, "skip"),
      failures: [...text.matchAll(/^\(fail\) (.+?)(?: \[[\d.]+m?s\])?$/gm)]
        .map((m) => m[1] ?? "")
        .sort(),
      ms: result.ms,
    };
    console.error(
      `  suite ${name}: code=${result.code} pass=${out[name].pass} fail=${out[name].fail}`,
    );
  }
  return out;
}

if (import.meta.main) {
  console.log(JSON.stringify(await runSuites(), null, 2));
  process.exit(0);
}
