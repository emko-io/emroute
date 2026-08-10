/**
 * ComponentElement — Lifecycle Contract
 *
 * Isolation tests for `src/element/component.element.ts`, the custom element
 * that hosts every widget in the browser. Organized by concept rather than by
 * user flow: each test names one clause of the element's contract and fails if
 * only that clause breaks.
 *
 * Run in `root` mode (SSR + hydration) because that is the only mode where the
 * declarative-shadow-DOM adoption path executes. `none` has no client JS and
 * `only` has no server render, so neither exercises adoption.
 *
 * Deliberately no DOM shim: this element's behaviour lives in shadow DOM,
 * custom element upgrade, and DSD adoption — exactly where shimmed DOMs
 * diverge from browsers. Real Chromium or nothing.
 */

import { test, expect, describe, beforeAll, afterAll } from "bun:test";
import {
  createTestBrowser,
  createTestServer,
  type TestBrowser,
  type TestServer,
} from "../browser/shared/setup.ts";
import type { Page } from "playwright";

let server: TestServer;
let tb: TestBrowser;

const PORT = 4111;

beforeAll(async () => {
  server = await createTestServer({ mode: "root", port: PORT });
  tb = await createTestBrowser();
});

afterAll(async () => {
  await tb?.close();
  server?.stop();
});

/** Load the fixture page and wait for both widgets to finish hydrating. */
async function openPage(): Promise<Page> {
  const page = await tb.newPage();
  // /html/ explicitly: a bare path 302s to /app/, which serves the SPA shell
  // and client-renders the widgets — the opposite of the adoption path.
  await page.goto(server.baseUrl("/html/element-lifecycle"));
  await page.waitForFunction(
    () => (globalThis as unknown as { __lifecycle?: string[] }).__lifecycle?.length === 2,
    { timeout: 5000 },
  );
  return page;
}

/** The widget's own report, parsed out of its shadow root. */
async function report(page: Page, id: string): Promise<Record<string, unknown>> {
  const text = await page.evaluate((elId) => {
    const host = document.getElementById(elId);
    return host?.shadowRoot?.querySelector(".log")?.textContent ?? "";
  }, id);
  return JSON.parse(text) as Record<string, unknown>;
}

const lifecycleLog = (page: Page): Promise<string[]> =>
  page.evaluate(() => (globalThis as unknown as { __lifecycle?: string[] }).__lifecycle ?? []);

describe("ComponentElement lifecycle contract", () => {
  test("SSR adoption skips getData and render on the client", async () => {
    const page = await openPage();
    const a = await report(page, "a");

    // The server already produced the markup; re-running either would be a
    // double render and would discard the server's data.
    expect(a.getData).toBe(0);
    expect(a.render).toBe(0);
    expect(a.hydrate).toBe(1);

    await page.close();
  });

  test("the ssr attribute is consumed during adoption", async () => {
    const page = await openPage();

    // Left in place, a re-connect would take the adoption path a second time
    // against markup the element has already claimed.
    const hasSsr = await page.evaluate(() => document.getElementById("a")?.hasAttribute("ssr"));
    expect(hasSsr).toBe(false);

    await page.close();
  });

  test("exposeSsrData hands the server's data to hydrate and clears the light DOM", async () => {
    const page = await openPage();
    const a = await report(page, "a");

    // "server" proves the payload survived serialization, escaping, and
    // JSON.parse rather than the client silently re-deriving it.
    expect(a.source).toBe("server");

    const lightDom = await page.evaluate(
      () => document.getElementById("a")?.textContent?.trim() ?? "",
    );
    expect(lightDom).toBe("");

    await page.close();
  });

  // KNOWN FAILING — documents a real defect, not a flaky test.
  // See issues/pending/fetch-runtime-blob-module-imports.issue.md
  // (§ "Second consequence: module identity").
  //
  // FetchRuntime.loadModule() mints a fresh blob: URL per call, so ESM's module
  // cache never hits and ComponentElement's lazy loader re-evaluates the module
  // for every element. Both elements therefore land in separate module scopes
  // and each reports instance 2 — the module-level export took 1 in each copy.
  //
  // Expect 2 and 3 once the loader imports the served URL. Until then this
  // stays red on purpose; deleting it would lose the only in-repo reproduction.
  test("each element gets its own component instance from one module evaluation", async () => {
    const page = await openPage();
    const [a, b] = [await report(page, "a"), await report(page, "b")];

    expect(a.instance).not.toBe(b.instance);

    await page.close();
  });

  test("params are JSON-parsed with a string fallback", async () => {
    const page = await openPage();
    const a = await report(page, "a");

    // An HTML attribute carries no type, so the element guesses via JSON.parse.
    // Widget authors must coerce: the same declaration yields a different type
    // depending on whether it arrived as an attribute or a markdown fence.
    expect(a.count).toBe(12);
    expect(a.countType).toBe("number");
    expect(a.label).toBe("hello");
    expect(a.labelType).toBe("string");

    await page.close();
  });

  test("kebab-case attributes become camelCase params", async () => {
    const page = await openPage();
    const a = await report(page, "a");
    expect(a.myThing).toBe("x");
    await page.close();
  });

  test("reserved attributes are excluded from params", async () => {
    const page = await openPage();
    const a = await report(page, "a");

    // `ssr` is framework plumbing; leaking it would collide with a widget's
    // own param of that name.
    expect(a.hasSsrParam).toBe(false);

    await page.close();
  });

  test("reload() starts a new load cycle and calls hydrate again", async () => {
    const page = await openPage();

    await page.evaluate(async () => {
      const host = document.getElementById("a") as unknown as { reload(): Promise<void> };
      await host.reload();
    });
    await page.waitForFunction(
      () =>
        ((globalThis as unknown as { __lifecycle?: string[] }).__lifecycle ?? []).filter((e) =>
          e.startsWith("hydrate:"),
        ).length === 3,
      { timeout: 5000 },
    );

    const a = await report(page, "a");

    // This is why hydrate() must be idempotent: it runs once per load cycle,
    // and reload() is a public method any host can call. destroy() does NOT
    // run in between — it fires only on disconnect.
    expect(a.hydrate).toBe(2);
    expect(a.getData).toBe(1);

    const log = await lifecycleLog(page);
    expect(log.filter((e) => e.startsWith("destroy:"))).toHaveLength(0);

    await page.close();
  });

  test("destroy() fires once on disconnect", async () => {
    const page = await openPage();

    await page.evaluate(() => document.getElementById("b")?.remove());
    await page.waitForFunction(
      () =>
        ((globalThis as unknown as { __lifecycle?: string[] }).__lifecycle ?? []).some((e) =>
          e.startsWith("destroy:"),
        ),
      { timeout: 5000 },
    );

    const log = await lifecycleLog(page);
    expect(log.filter((e) => e.startsWith("destroy:"))).toHaveLength(1);

    await page.close();
  });
});
