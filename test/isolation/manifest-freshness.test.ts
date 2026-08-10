/**
 * Manifest freshness — content written at runtime must show up.
 *
 * These drive the CMS-shaped paths through `command()`: add a page, delete it,
 * add a widget, register one by writing the manifest wholesale. They pass today
 * and are here as guards: any future caching between the Runtime and the
 * renderers has to keep them passing. A stale route fails silently, which is
 * why it needs a test that fails loudly.
 */

import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { Emroute } from "../../server/emroute.server.ts";
import { BunFsRuntime } from "../../runtime/bun/fs/bun-fs.runtime.ts";
import { WIDGETS_MANIFEST_PATH } from "../../runtime/abstract.runtime.ts";
import type { WidgetManifestEntry } from "../../core/type/widget.type.ts";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CONFIG = { routesDir: "/routes", widgetsDir: "/widgets" };
const ORIGIN = "http://cms.test";

function widgetSource(name: string, marker: string): string {
  return (
    `export default { name: ${JSON.stringify(name)}, getData: async () => ({}), ` +
    `renderHTML: () => ${JSON.stringify(`<p>${marker}</p>`)}, ` +
    `renderMarkdown: () => ${JSON.stringify(marker)}, ` +
    `renderError: () => "", renderMarkdownError: () => "" };\n`
  );
}

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "emroute-cms-"));
  await mkdir(join(root, "routes"), { recursive: true });
  await mkdir(join(root, "widgets", "hello"), { recursive: true });
  await writeFile(join(root, "routes", "index.page.md"), "# home\n");
  await writeFile(
    join(root, "widgets", "hello", "hello.widget.js"),
    widgetSource("hello", "HELLO"),
  );
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function serve(): Promise<{ runtime: BunFsRuntime; body: (p: string) => Promise<string> }> {
  const runtime = new BunFsRuntime(root, CONFIG);
  const emroute = await Emroute.create({ spa: "none" }, runtime);
  return {
    runtime,
    async body(path) {
      const response = await emroute.handleRequest(new Request(ORIGIN + path));
      return response ? await response.text() : "";
    },
  };
}

describe("dynamically added content stays visible", () => {
  test("a page written through command() renders immediately", async () => {
    const { runtime, body } = await serve();
    await body("/html/"); // warm the cache before the write, as a live server would be
    await runtime.command("/routes/added.page.md", { body: "# ADDED\n" });
    expect(await body("/html/added")).toContain("ADDED");
  });

  test("a deleted page stops rendering immediately", async () => {
    const { runtime, body } = await serve();
    await runtime.command("/routes/gone.page.md", { body: "# GONE\n" });
    expect(await body("/html/gone")).toContain("GONE");
    await runtime.command("/routes/gone.page.md", { method: "DELETE" });
    expect(await body("/html/gone")).not.toContain("GONE");
  });

  test("a widget written through command() resolves on the next render", async () => {
    const { runtime, body } = await serve();
    await runtime.command("/routes/uses.page.html", { body: "<widget-hello></widget-hello>" });
    expect(await body("/html/uses")).toContain("HELLO");

    await runtime.command("/widgets/later/later.widget.js", {
      body: widgetSource("later", "LATER"),
    });
    await runtime.command("/routes/uses.page.html", { body: "<widget-later></widget-later>" });
    expect(await body("/html/uses")).toContain("LATER");
  });

  test("a widget registered by writing the manifest wholesale resolves", async () => {
    // How a CMS registers a widget living outside widgetsDir — the path
    // test/browser/shared/setup.ts uses for its `external` fixture. It matches
    // none of the directory prefixes command() inspects, so the manifest write
    // itself has to announce the change.
    const { runtime, body } = await serve();
    await runtime.command("/routes/ext.page.html", { body: "<widget-external></widget-external>" });
    await body("/html/ext"); // warm: caches a widget index without `external`

    const response = await runtime.query(WIDGETS_MANIFEST_PATH);
    const entries: WidgetManifestEntry[] = response.ok ? await response.json() : [];
    entries.push({
      name: "external",
      modulePath: "/widgets/hello/hello.widget.js",
      tagName: "widget-external",
    });

    await runtime.command(WIDGETS_MANIFEST_PATH, { body: JSON.stringify(entries) });
    const stored: WidgetManifestEntry[] = await (await runtime.query(WIDGETS_MANIFEST_PATH)).json();
    expect(stored.some((e) => e.name === "external")).toBe(true);
    expect(await body("/html/ext")).toContain("HELLO");
  });
});
