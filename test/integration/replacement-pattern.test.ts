/**
 * Replacement-pattern safety.
 *
 * Rendered content is spliced into layouts, companions and the HTML shell.
 * `$&`, `` $` ``, `$'` and `$$` in that content must come out verbatim in
 * /html/, /md/ and htmlRenderer.render() — never be interpreted as
 * String.prototype.replace patterns.
 */

import { test, expect, describe, beforeAll } from "bun:test";
import { Emroute } from "../../core/server/emroute.server.ts";
import { PageComponent } from "../../core/component/page.component.ts";
import { Runtime } from "../../core/runtime/abstract.runtime.ts";
import type { ComponentContext } from "../../core/type/component.type.ts";
import { escapeHtml } from "../../core/util/html.util.ts";
import { writeManifest, url } from "../unit/test.util.ts";

const DOLLAR = "A $& B $` C $' D $$ E";
const MONEY = "price $$$$ total";

class MemoryRuntime extends Runtime {
  private readonly files = new Map<string, string>();

  set(path: string, content: string): void {
    this.files.set(path, content);
  }

  handle(): ReturnType<typeof fetch> {
    return Promise.resolve(new Response("Not Found", { status: 404 }));
  }

  query(
    resource: Parameters<typeof fetch>[0],
    options?: Record<string, unknown>,
  ): Promise<Response>;
  query(
    resource: Parameters<typeof fetch>[0],
    options: Record<string, unknown> & { as: "text" },
  ): Promise<string>;
  query(
    resource: Parameters<typeof fetch>[0],
    options?: Record<string, unknown>,
  ): Promise<Response | string> {
    const path =
      typeof resource === "string"
        ? resource
        : resource instanceof URL
          ? resource.pathname
          : resource.url;
    const content = this.files.get(path);
    const asText = options !== undefined && "as" in options && options.as === "text";
    if (content === undefined) {
      if (asText) return Promise.reject(new Error(`Not found: ${path}`));
      return Promise.resolve(new Response("Not Found", { status: 404 }));
    }
    if (asText) return Promise.resolve(content);
    return Promise.resolve(new Response(content, { status: 200 }));
  }

  command(): ReturnType<typeof fetch> {
    throw new Error("Not implemented");
  }
}

class EchoPage extends PageComponent {
  override readonly name = "echo";

  override getTitle({ context }: { context: ComponentContext }) {
    return context.url.searchParams.get("t") ?? undefined;
  }

  override renderHTML({ context }: this["RenderArgs"]) {
    return `<p class="echo">${escapeHtml(context.url.searchParams.get("q") ?? "")}</p>`;
  }

  override renderMarkdown({ context }: this["RenderArgs"]) {
    return `echo: ${context.url.searchParams.get("q") ?? ""}`;
  }
}

const echo = new EchoPage();

let server: Emroute;

function body(html: string): string {
  const match = html.match(/<body>([\s\S]*)<\/body>/);
  return match ? match[1]! : html;
}

async function get(path: string): Promise<{ status: number; text: string }> {
  const res = await server.handleRequest(new Request(`http://localhost${path}`));
  if (!res) throw new Error(`no response for ${path}`);
  return { status: res.status, text: await res.text() };
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const q = (value: string) => `q=${encodeURIComponent(value)}`;

describe("replacement patterns in rendered content", () => {
  beforeAll(async () => {
    const runtime = new MemoryRuntime();
    writeManifest(runtime, [
      { pattern: "/echo", type: "page", modulePath: "/routes/echo.page.ts" },
      {
        pattern: "/parent",
        type: "page",
        modulePath: "",
        files: { html: "/routes/parent.page.html", md: "/routes/parent.page.md" },
      },
      { pattern: "/parent/child", type: "page", modulePath: "/routes/parent/child.page.ts" },
      { pattern: "/mdonly", type: "page", modulePath: "", files: { md: "/routes/mdonly.page.md" } },
      {
        pattern: "/mixed",
        type: "page",
        modulePath: "",
        files: { html: "/routes/mixed.page.html", md: "/routes/mixed.page.md" },
      },
      { pattern: "/money", type: "page", modulePath: "", files: { md: "/routes/money.page.md" } },
    ]);
    runtime.set(
      "/routes/parent.page.html",
      '<section class="layout"><router-slot></router-slot></section><footer>tail</footer>',
    );
    runtime.set("/routes/parent.page.md", "# Parent\n\n```router-slot\n```\n\nparent tail");
    runtime.set("/routes/mdonly.page.md", DOLLAR);
    runtime.set("/routes/mixed.page.html", "<h1>Mixed</h1><mark-down></mark-down><p>after</p>");
    runtime.set("/routes/mixed.page.md", DOLLAR);
    runtime.set("/routes/money.page.md", MONEY);

    server = await Emroute.create(
      {
        spa: "none",
        moduleLoaders: {
          "/routes/echo.page.ts": () => Promise.resolve({ default: echo }),
          "/routes/parent/child.page.ts": () => Promise.resolve({ default: echo }),
        },
      },
      runtime,
    );
  });

  test("leaf page content is verbatim in /html/", async () => {
    const { status, text } = await get(`/html/echo?${q(DOLLAR)}`);
    expect(status).toBe(200);
    expect(body(text)).toContain(`<p class="echo">${escapeHtml(DOLLAR)}</p>`);
    expect(count(text, "<router-slot")).toBe(1);
  });

  test("leaf page content is verbatim in /md/", async () => {
    const { text } = await get(`/md/echo?${q(DOLLAR)}`);
    expect(text).toBe(`echo: ${DOLLAR}`);
  });

  test("child content injected into a layout is verbatim in /html/", async () => {
    const { text } = await get(`/html/parent/child?${q(DOLLAR)}`);
    const html = body(text);
    expect(html).toContain(
      `<section class="layout"><p class="echo">${escapeHtml(DOLLAR)}</p></section><footer>tail</footer>`,
    );
    expect(count(html, "<footer>tail</footer>")).toBe(1);
  });

  test("child content injected into a layout is verbatim in /md/", async () => {
    const { text } = await get(`/md/parent/child?${q(DOLLAR)}`);
    expect(text).toBe(`# Parent\n\necho: ${DOLLAR}\n\nparent tail`);
  });

  test("/md/ does not amplify $' in a nested route", async () => {
    const payload = "$'".repeat(200);
    const { text } = await get(`/md/parent/child?${q(payload)}`);
    expect(text).toBe(`# Parent\n\necho: ${payload}\n\nparent tail`);
  });

  test(".md-only page is verbatim in /html/ and /md/", async () => {
    const html = body((await get("/html/mdonly")).text);
    expect(html).toContain(`<mark-down>${escapeHtml(DOLLAR)}</mark-down>`);
    expect((await get("/md/mdonly")).text).toBe(DOLLAR);
  });

  test(".page.html with <mark-down></mark-down> gets the .md companion verbatim", async () => {
    const html = body((await get("/html/mixed")).text);
    expect(html).toContain(
      `<h1>Mixed</h1><mark-down>${escapeHtml(DOLLAR)}</mark-down><p>after</p>`,
    );
  });

  test("title is verbatim", async () => {
    const { text } = await get(`/html/echo?q=x&t=${encodeURIComponent(DOLLAR)}`);
    expect(text).toContain(`<title>${escapeHtml(DOLLAR)}</title>`);
    expect(count(text, "<title>")).toBe(1);
  });

  test("404 at /html/x$&y keeps the shell intact", async () => {
    const { status, text } = await get("/html/x$&y");
    expect(status).toBe(404);
    expect(text).toContain(`<router-slot data-ssr-route="/html/x$&amp;y">`);
    expect(count(text, "<router-slot")).toBe(1);
    expect(count(text, "</html>")).toBe(1);
  });

  test("404 at /html/x$'y keeps the shell intact", async () => {
    const { status, text } = await get("/html/x$'y");
    expect(status).toBe(404);
    expect(text).toContain(`<router-slot data-ssr-route="/html/x$&#39;y">`);
    expect(count(text, "<router-slot")).toBe(1);
    expect(count(text, "</html>")).toBe(1);
  });

  test("$$$$ keeps its count in /html/, /md/ and htmlRenderer.render()", async () => {
    const html = (await get("/html/money")).text;
    const md = (await get("/md/money")).text;
    const rendered = (await server.htmlRenderer!.render(url("/money"))).content;
    expect(count(html, MONEY)).toBe(1);
    expect(md).toBe(MONEY);
    expect(count(rendered, MONEY)).toBe(1);
  });
});
