/**
 * Runtime operation budgets.
 *
 * Every performance defect found in emroute so far has been structural waste —
 * N operations where 1 suffices — not constant-factor slowness. A stopwatch
 * catches none of them: against `BunFsRuntime` a redundant manifest read is a
 * warm page-cache hit, while the identical code path against `FetchRuntime` is
 * a network round trip. So these tests count operations instead of timing them.
 *
 * Two instruments, because there are two boundaries worth watching:
 *
 *   countRuntime()        — calls crossing *into* the Runtime from Pipeline,
 *                           Emroute and the renderers. Self-calls bypass it.
 *   ReadCountingRuntime   — reads the Runtime makes of its own storage,
 *                           including the ones it makes to itself.
 */

import { test, expect, describe } from "bun:test";
import { Emroute } from "../../server/emroute.server.ts";
import { BunFsRuntime } from "../../runtime/bun/fs/bun-fs.runtime.ts";
import type { SpaMode } from "../../core/type/widget.type.ts";
import { countRuntime } from "./counting.runtime.ts";
import { renderMarkdown } from "@emkodev/emkoma/render";

const FIXTURES = "test/browser/fixtures";
const ORIGIN = "http://ops.test";
const CONFIG = { routesDir: "/routes", widgetsDir: "/widgets" };

/** Four deep: hierarchy is ["/", "/nesting-ts", …, "/…/typescript"] — 6 entries. */
const DEEP = "/nesting-ts/lvl-one/level-two/level-three/typescript";
/** An HTML page carrying several distinct <widget-*> tags. */
const WIDGETS = "/widgets-html";

async function serve(runtime: BunFsRuntime, spa: SpaMode = "none") {
  // The fixtures' root layout is markdown, so without a renderer the leaf page
  // never reaches the slot and widget-bearing routes render nothing.
  const emroute = await Emroute.create(
    { spa, markdownRenderer: { render: renderMarkdown } },
    runtime,
  );
  return async (path: string): Promise<string> => {
    const response = await emroute.handleRequest(new Request(ORIGIN + path));
    return response && response.status < 300 ? await response.text() : "";
  };
}

// ── The Runtime boundary ────────────────────────────────────────────────

describe("op budget: work that should not reach the Runtime at all", () => {
  test("BUDGET: serving /app/* costs zero Runtime operations in every mode", async () => {
    // The shell is built once in Emroute.create() and cached on the instance.
    // A per-request probe for /index.html or /main.css here would be a
    // cold-start tax on every navigation.
    for (const spa of ["none", "leaf", "root", "only"] as const) {
      const counter = countRuntime(new BunFsRuntime(FIXTURES, CONFIG));
      const emroute = await Emroute.create({ spa }, counter.runtime);
      counter.reset();
      await emroute.handleRequest(new Request(`${ORIGIN}/app${DEEP}`));
      expect({ spa, ops: counter.count() }).toEqual({ spa, ops: 0 });
    }
  });

  test("BUDGET: spa 'only' redirects SSR paths without touching the Runtime", async () => {
    // In 'only' mode no SSR renderer is constructed, so these fall through to
    // a 302. A non-zero count would mean render work being thrown away.
    const counter = countRuntime(new BunFsRuntime(FIXTURES, CONFIG));
    const emroute = await Emroute.create({ spa: "only" }, counter.runtime);

    for (const path of [`/html${DEEP}`, `/md${DEEP}`]) {
      counter.reset();
      const response = await emroute.handleRequest(new Request(ORIGIN + path));
      expect(response?.status).toBe(302);
      expect(counter.count()).toBe(0);
    }
  });
});

// ── Module loads ────────────────────────────────────────────────────────

describe("op budget: module loads", () => {
  test("BUDGET: /md/ resolves fences only — it ignores the page's <widget-*> tags", async () => {
    // The views resolve different syntaxes over the same hierarchy: /html/
    // resolves <widget-*> tags, /md/ resolves ```widget:name fences.
    // widgets-html.page.html carries several tags and no fences, while the root
    // layout index.page.md carries exactly one `widget:nav` fence. Counting
    // module loads proves they are separate renderers, not one converting into
    // the other.
    const md = countRuntime(new BunFsRuntime(FIXTURES, CONFIG));
    const html = countRuntime(new BunFsRuntime(FIXTURES, CONFIG));
    const mdRequest = await serve(md.runtime as BunFsRuntime);
    const htmlRequest = await serve(html.runtime as BunFsRuntime);

    md.reset();
    await mdRequest(`/md${WIDGETS}`);
    html.reset();
    await htmlRequest(`/html${WIDGETS}`);

    expect(md.count("loadModule")).toBe(1);
    expect(html.count("loadModule")).toBeGreaterThan(md.count("loadModule"));
  });

  test("BUDGET: a module used twice is loaded once", async () => {
    // Runtime.loadModule caches per path, so the nav widget shared by
    // every page in the hierarchy is fetched and evaluated once, not once per
    // element or per route segment.
    const counter = countRuntime(new BunFsRuntime(FIXTURES, CONFIG));
    const request = await serve(counter.runtime as BunFsRuntime);

    await request(`/html${WIDGETS}`);
    counter.reset();
    await request(`/html${WIDGETS}`);

    expect(counter.repeats("loadModule")).toEqual({});
  });
});

// ── Manifest reads ──────────────────────────────────────────────────────

describe("op budget: manifest reads", () => {
  test("BUDGET: one render reads each manifest at most once", async () => {
    // A render matches the URL, finds every ancestor segment, and resolves
    // widgets in each segment. Against FetchRuntime every manifest read is a
    // round trip, so a deep page with widgets must still read each manifest
    // once. Nothing outlives the call: the next render reads them again.
    const counter = countRuntime(new BunFsRuntime(FIXTURES, CONFIG));
    const request = await serve(counter.runtime as BunFsRuntime);

    for (const path of [`/html${DEEP}`, `/md${DEEP}`, `/html${WIDGETS}`, "/html/no-such-page"]) {
      for (let render = 0; render < 2; render++) {
        counter.reset();
        await request(path);
        const reads = counter.byPath("query");
        expect({ path, routes: reads["/routes.manifest.json"] ?? 0 }).toEqual({ path, routes: 1 });
        expect((reads["/widgets.manifest.json"] ?? 0) <= 1).toBe(true);
      }
    }
  });
});
