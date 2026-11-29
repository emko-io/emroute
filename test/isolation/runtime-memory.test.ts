/**
 * Memory budgets for the Bun runtimes.
 *
 * Both defects these guard against were invisible to functional tests and to
 * op counts: every call did the right thing and returned the right value,
 * while the process kept something per call that it never released. Under
 * load that showed up as RSS climbing by gigabytes and throughput falling by
 * two thirds within a minute.
 *
 *   loadModule  importing with a per-call timestamp evaluated a new module
 *               instance on every render, and Bun keeps every instance.
 *   transpile   a new `Bun.Transpiler` per call holds native memory that is
 *               not freed (~36 KB each).
 *
 * The bounds are an order of magnitude away from both the fixed and the
 * broken figures, so ordinary allocator noise does not trip them.
 */

import { test, expect, describe, beforeAll, afterAll } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunFsRuntime } from "../../runtime/bun/fs/bun-fs.runtime.ts";
import { BunSqliteRuntime } from "../../runtime/bun/sqlite/bun-sqlite.runtime.ts";

const MB = 1024 * 1024;
const SOURCE = `export const rows: number[] = [${"1,".repeat(2000)}];\nexport default { getData() { return rows.length; } };\n`;
const LARGE = `export const rows: number[] = [${"1,".repeat(200_000)}];\nexport default { getData() { return rows.length; } };\n`;

function rss(): number {
  Bun.gc(true);
  return process.memoryUsage().rss;
}

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "emroute-memory-"));
  await writeFile(join(root, "big.page.ts"), LARGE);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("memory budget: Bun runtimes", () => {
  test("BUDGET: loading an unchanged module repeatedly does not grow memory", async () => {
    // Renders are spread over time, so each load is a millisecond apart: a
    // per-call timestamp then names a new module every time. Before the fix
    // each of these loads kept its own copy of the 400 KB module.
    const runtime = new BunFsRuntime(root);
    await runtime.loadModule("/big.page.ts");
    const before = rss();
    for (let i = 0; i < 150; i++) {
      await Bun.sleep(1);
      await runtime.loadModule("/big.page.ts");
    }
    expect((rss() - before) / MB).toBeLessThan(20);
  });

  test("BUDGET: BunFsRuntime.transpile does not grow memory per call", async () => {
    // Before the fix: ~36 KB per call, ~110 MB over 3000 calls.
    const runtime = new BunFsRuntime(root);
    await runtime.transpile(SOURCE);
    const before = rss();
    for (let i = 0; i < 3000; i++) await runtime.transpile(SOURCE);
    expect((rss() - before) / MB).toBeLessThan(20);
  });

  test("BUDGET: BunSqliteRuntime.transpile does not grow memory per call", async () => {
    const runtime = new BunSqliteRuntime();
    await runtime.transpile(SOURCE);
    const before = rss();
    for (let i = 0; i < 3000; i++) await runtime.transpile(SOURCE);
    expect((rss() - before) / MB).toBeLessThan(20);
    runtime.close();
  });
});
