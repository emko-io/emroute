import { type BrowserContext, chromium, type Page } from "playwright";
import { createTestServer } from "../browser/shared/setup.ts";
import { MODES, type Mode, hash, nowMs, round, stats, type Stats } from "./perf.util.ts";
import { ROUTES } from "./server.perf.ts";

const PORT_BASE = 4300;
const LATENCY_MS = 50;
const TIMING_REPS = 3;
const SETTLE_IDLE_MS = 300;

type Kind =
  | "document"
  | "bundle"
  | "app"
  | "manifest"
  | "module"
  | "companion"
  | "blob"
  | "css"
  | "other";

export interface Snapshot {
  title: string;
  textHash: string;
  textLength: number;
  widgets: number;
  widgetsDefined: number;
  ssrLeft: number;
  consoleErrors: string[];
  pageErrors: string[];
}

export interface LoadResult {
  url: string;
  status: number | null;
  finalPath: string;
  requests: Partial<Record<Kind, number>>;
  totalRequests: number;
  repeatedPaths: Record<string, number>;
  transferBytes: number;
  snapshot: Snapshot;
  settledMs: Stats | null;
}

export interface NavResult {
  url: string;
  requests: Partial<Record<Kind, number>>;
  totalRequests: number;
  repeatedPaths: Record<string, number>;
  snapshot: Snapshot;
  settledMs: Stats | null;
}

export interface BrowserModeResult {
  cold: LoadResult[];
  nav: NavResult[];
}

function classify(url: string): Kind {
  if (url.startsWith("blob:")) return "blob";
  const path = new URL(url).pathname;
  if (path.endsWith("/emroute.js")) return "bundle";
  if (path.endsWith("/app.js")) return "app";
  if (path.endsWith(".manifest.json")) return "manifest";
  if (path.endsWith(".css")) return "css";
  if (/\.(ts|js|mjs)$/.test(path)) return "module";
  if (/\.(html|md)$/.test(path) && !path.startsWith("/html/") && !path.startsWith("/md/"))
    return "companion";
  if (path.startsWith("/html") || path.startsWith("/app") || path.startsWith("/md") || path === "/")
    return "document";
  return "other";
}

interface Tracker {
  log: string[];
  bytes: number;
  pending: number;
  lastActivity: number;
  consoleErrors: string[];
  pageErrors: string[];
  reset(): void;
}

function track(page: Page): Tracker {
  const t: Tracker = {
    log: [],
    bytes: 0,
    pending: 0,
    lastActivity: nowMs(),
    consoleErrors: [],
    pageErrors: [],
    reset() {
      t.log = [];
      t.bytes = 0;
      t.consoleErrors = [];
      t.pageErrors = [];
    },
  };
  page.on("request", (r) => {
    t.log.push(r.url());
    t.pending++;
    t.lastActivity = nowMs();
  });
  const done = async (r: import("playwright").Request) => {
    t.pending = Math.max(0, t.pending - 1);
    t.lastActivity = nowMs();
    try {
      const sizes = await r.sizes();
      t.bytes += sizes.responseBodySize;
    } catch {}
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  page.on("console", (m) => {
    if (m.type() === "error") t.consoleErrors.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) => t.pageErrors.push(String(e.message).slice(0, 200)));
  return t;
}

async function settle(t: Tracker, since: number): Promise<number> {
  const deadline = nowMs() + 15_000;
  while (nowMs() < deadline) {
    if (t.pending === 0 && nowMs() - t.lastActivity >= SETTLE_IDLE_MS) break;
    await Bun.sleep(25);
  }
  return Math.max(0, t.lastActivity - since);
}

function tally(log: string[]) {
  const requests: Partial<Record<Kind, number>> = {};
  const perPath: Record<string, number> = {};
  for (const url of log) {
    const kind = classify(url);
    requests[kind] = (requests[kind] ?? 0) + 1;
    if (kind !== "blob") {
      const p = new URL(url).pathname;
      perPath[p] = (perPath[p] ?? 0) + 1;
    }
  }
  const repeatedPaths = Object.fromEntries(Object.entries(perPath).filter(([, n]) => n > 1));
  return { requests, repeatedPaths, totalRequests: log.length };
}

async function snapshot(page: Page, t: Tracker): Promise<Snapshot> {
  const data = await page.evaluate(() => {
    const parts: string[] = [];
    const visit = (root: Element | ShadowRoot) => {
      for (const el of Array.from(root.querySelectorAll("*"))) {
        if (el.shadowRoot) {
          parts.push(`[${el.tagName.toLowerCase()}]`);
          parts.push(el.shadowRoot.textContent ?? "");
          visit(el.shadowRoot);
        }
      }
    };
    const host = document.querySelector("router-slot") ?? document.body;
    parts.push(host.textContent ?? "");
    visit(host);
    const widgets = Array.from(document.querySelectorAll("*")).filter((e) =>
      e.tagName.toLowerCase().startsWith("widget-"),
    );
    return {
      title: document.title,
      text: parts.join("\n").replace(/\s+/g, " ").trim(),
      widgets: widgets.length,
      widgetsDefined: widgets.filter((w) => customElements.get(w.tagName.toLowerCase())).length,
      ssrLeft: widgets.filter((w) => w.hasAttribute("ssr")).length,
    };
  });
  return {
    title: data.title,
    textHash: hash(data.text.replace(/\d+/g, "#")),
    textLength: data.text.length,
    widgets: data.widgets,
    widgetsDefined: data.widgetsDefined,
    ssrLeft: data.ssrLeft,
    consoleErrors: [...t.consoleErrors].sort(),
    pageErrors: [...t.pageErrors].sort(),
  };
}

async function withLatency(context: BrowserContext): Promise<void> {
  await context.route("**/*", async (route) => {
    await Bun.sleep(LATENCY_MS);
    await route.continue();
  });
}

function entryUrls(mode: Mode): string[] {
  const out: string[] = [];
  if (mode !== "only") for (const r of ROUTES) out.push(`/html${r}`);
  if (mode === "root" || mode === "only") for (const r of ROUTES) out.push(`/app${r}`);
  return out;
}

async function coldLoad(
  browser: import("playwright").Browser,
  origin: string,
  url: string,
  latency: boolean,
) {
  const context = await browser.newContext();
  if (latency) await withLatency(context);
  const page = await context.newPage();
  const t = track(page);
  const start = nowMs();
  const response = await page.goto(origin + url, { waitUntil: "load" }).catch(() => null);
  const settledMs = await settle(t, start);
  const snap = await snapshot(page, t);
  const result = {
    status: response?.status() ?? null,
    finalPath: new URL(page.url()).pathname,
    log: [...t.log],
    bytes: t.bytes,
    snap,
    settledMs,
  };
  await context.close();
  return result;
}

async function measureMode(browser: import("playwright").Browser, mode: Mode, port: number) {
  const server = await createTestServer({ mode, port });
  const origin = `http://localhost:${port}`;
  const cold: LoadResult[] = [];
  const nav: NavResult[] = [];
  try {
    for (const url of entryUrls(mode)) {
      const first = await coldLoad(browser, origin, url, false);
      const timings: number[] = [];
      for (let i = 0; i < TIMING_REPS; i++)
        timings.push((await coldLoad(browser, origin, url, true)).settledMs);
      cold.push({
        url,
        status: first.status,
        finalPath: first.finalPath,
        ...tally(first.log),
        transferBytes: first.bytes,
        snapshot: first.snap,
        settledMs: stats(timings),
      });
    }

    if (mode === "root" || mode === "only") {
      const navOnce = async (latency: boolean) => {
        const context = await browser.newContext();
        if (latency) await withLatency(context);
        const page = await context.newPage();
        const t = track(page);
        await page.goto(`${origin}/app`, { waitUntil: "load" });
        await settle(t, nowMs());
        const results: { url: string; log: string[]; snap: Snapshot; ms: number }[] = [];
        for (const r of ROUTES) {
          if (r === "") continue;
          const url = `/app${r}`;
          t.reset();
          const start = nowMs();
          await page
            .evaluate((u) => (globalThis as any).__emroute_app.navigate(u), url)
            .catch(() => {});
          const navDone = nowMs();
          const settledAt = await settle(t, start);
          const snap = await snapshot(page, t);
          results.push({ url, log: [...t.log], snap, ms: Math.max(navDone - start, settledAt) });
        }
        await context.close();
        return results;
      };
      const first = await navOnce(false);
      const timed: number[][] = first.map(() => []);
      for (let i = 0; i < TIMING_REPS; i++) {
        const run = await navOnce(true);
        run.forEach((r, idx) => {
          timed[idx]?.push(r.ms);
        });
      }
      first.forEach((r, idx) => {
        nav.push({
          url: r.url,
          ...tally(r.log),
          snapshot: r.snap,
          settledMs: stats(timed[idx] ?? []),
        });
      });
    }
  } finally {
    server.stop();
  }
  return { cold, nav };
}

export async function measureBrowser(): Promise<Record<Mode, BrowserModeResult>> {
  const browser = await chromium.launch();
  const out = {} as Record<Mode, BrowserModeResult>;
  try {
    let i = 0;
    for (const mode of MODES) out[mode] = await measureMode(browser, mode, PORT_BASE + i++);
  } finally {
    await browser.close();
  }
  return out;
}

if (import.meta.main) {
  const result = await measureBrowser();
  for (const mode of MODES) {
    console.log(`== ${mode}`);
    for (const c of result[mode].cold)
      console.log(
        `cold ${c.url.padEnd(60)} ${c.status} req=${c.totalRequests} ${JSON.stringify(c.requests)} ${round(c.transferBytes / 1024, 1)}KB w=${c.snapshot.widgetsDefined}/${c.snapshot.widgets} ssr=${c.snapshot.ssrLeft} err=${c.snapshot.consoleErrors.length + c.snapshot.pageErrors.length} ${c.settledMs?.median}ms`,
      );
    for (const n of result[mode].nav)
      console.log(
        `nav  ${n.url.padEnd(60)} req=${n.totalRequests} ${JSON.stringify(n.requests)} w=${n.snapshot.widgetsDefined}/${n.snapshot.widgets} err=${n.snapshot.consoleErrors.length + n.snapshot.pageErrors.length} ${n.settledMs?.median}ms`,
      );
  }
  process.exit(0);
}
