import { cp, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { renderMarkdown } from "@emkodev/emkoma/render";
import { Emroute } from "../../server/emroute.server.ts";
import { buildClientBundles } from "../../server/build.util.ts";
import { BunFsRuntime } from "../../runtime/bun/fs/bun-fs.runtime.ts";
import { WIDGETS_MANIFEST_PATH, type RuntimeConfig } from "../../runtime/abstract.runtime.ts";
import type { WidgetManifestEntry } from "../../core/type/widget.type.ts";
import { countRuntime } from "../isolation/counting.runtime.ts";
import { MODES, type Mode, REPO_ROOT, type Stats, hash, nowMs, stats } from "./perf.util.ts";

export const FIXTURES_DIR = resolve(REPO_ROOT, "test/browser/fixtures");
const CONFIG: RuntimeConfig = { routesDir: "/routes", widgetsDir: "/widgets" };
const ORIGIN = "http://perf.test";

export const ROUTES = [
  "",
  "/about",
  "/projects/42",
  "/nesting-ts/lvl-one/level-two/level-three/typescript",
  "/widgets-html",
  "/mixed-widgets",
  "/widget-files",
  "/crash",
  "/no-such-page",
] as const;

const BASES = ["/html", "/md", "/app"] as const;
const ITERATIONS = 30;

export interface ServerCase {
  url: string;
  status: number;
  contentType: string | null;
  location: string | null;
  bytes: number;
  bodyHash: string;
  normalizedHash: string;
  deterministic: boolean;
  normalizedStable: boolean;
  ops: Record<string, number>;
  manifestQueries: number;
  repeats: Record<string, number>;
  timeMs: Stats;
}

export interface ServerModeResult {
  createOps: Record<string, number>;
  createMs: number;
  cases: ServerCase[];
}

export async function prepareFixtures(): Promise<void> {
  const manifests = ["routes.manifest.json", "widgets.manifest.json", "elements.manifest.json"];
  await Promise.all(manifests.map((f) => unlink(join(FIXTURES_DIR, f)).catch(() => {})));
  await cp(
    resolve(REPO_ROOT, "node_modules/@emkodev/emkoma/dist"),
    join(FIXTURES_DIR, "vendor/emkoma"),
    { recursive: true, force: true },
  );
  const runtime = new BunFsRuntime(FIXTURES_DIR, CONFIG);
  await buildClientBundles({ runtime, root: FIXTURES_DIR, spa: "only" });
  const res = await runtime.query(WIDGETS_MANIFEST_PATH);
  const entries: WidgetManifestEntry[] = res.ok ? await res.json() : [];
  if (!entries.some((e) => e.name === "external")) {
    entries.push({
      name: "external",
      modulePath: "/assets/external.widget.ts",
      tagName: "widget-external",
    });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    await runtime.command(WIDGETS_MANIFEST_PATH, { body: JSON.stringify(entries) });
  }
}

async function settleRuntime(counter: { count(): number }): Promise<void> {
  let last = -1;
  while (counter.count() !== last) {
    last = counter.count();
    await Bun.sleep(30);
  }
}

async function measureMode(mode: Mode): Promise<ServerModeResult> {
  const inner = new BunFsRuntime(FIXTURES_DIR, CONFIG);
  await buildClientBundles({ runtime: inner, root: FIXTURES_DIR, spa: mode });
  const counter = countRuntime(inner);

  const createStart = nowMs();
  const emroute = await Emroute.create(
    { spa: mode, markdownRenderer: { render: renderMarkdown } },
    counter.runtime,
  );
  const createMs = nowMs() - createStart;
  const createOps = counter.summary();

  const cases: ServerCase[] = [];
  for (const base of BASES) {
    for (const route of ROUTES) {
      const url = `${base}${route}`;
      const fetchOnce = async () => {
        const response = await emroute.handleRequest(
          new Request(ORIGIN + url, { redirect: "manual" }),
        );
        const body = response ? new Uint8Array(await response.arrayBuffer()) : new Uint8Array();
        return { response, body };
      };

      await settleRuntime(counter);
      counter.reset();
      const first = await fetchOnce();
      const ops = counter.summary();
      const byPath = counter.byPath("query");
      const manifestQueries = Object.entries(byPath)
        .filter(([p]) => p.endsWith(".manifest.json"))
        .reduce((n, [, c]) => n + c, 0);
      const repeats = counter.repeats();

      const second = await fetchOnce();
      const samples: number[] = [];
      for (let i = 0; i < ITERATIONS; i++) {
        const start = nowMs();
        await fetchOnce();
        samples.push(nowMs() - start);
      }

      cases.push({
        url,
        status: first.response?.status ?? 0,
        contentType: first.response?.headers.get("content-type") ?? null,
        location: first.response?.headers.get("location") ?? null,
        bytes: first.body.length,
        bodyHash: hash(first.body),
        normalizedHash: hash(new TextDecoder().decode(first.body).replace(/\d+/g, "#")),
        deterministic: hash(first.body) === hash(second.body),
        normalizedStable:
          hash(new TextDecoder().decode(first.body).replace(/\d+/g, "#")) ===
          hash(new TextDecoder().decode(second.body).replace(/\d+/g, "#")),
        ops,
        manifestQueries,
        repeats,
        timeMs: stats(samples),
      });
    }
  }
  return { createOps, createMs: Math.round(createMs * 100) / 100, cases };
}

export async function measureServer(): Promise<Record<Mode, ServerModeResult>> {
  await prepareFixtures();
  const out = {} as Record<Mode, ServerModeResult>;
  for (const mode of MODES) out[mode] = await measureMode(mode);
  return out;
}

if (import.meta.main) {
  const result = await measureServer();
  for (const mode of MODES) {
    console.log(`== ${mode}  create ${JSON.stringify(result[mode].createOps)}`);
    for (const c of result[mode].cases) {
      console.log(
        `${c.url.padEnd(62)} ${c.status} ${String(c.bytes).padStart(6)} ${c.bodyHash} ${c.deterministic ? " " : "~"} q=${c.ops.query ?? 0} mf=${c.manifestQueries} lm=${c.ops.loadModule ?? 0} ${c.timeMs.median}ms`,
      );
    }
  }
  process.exit(0);
}
