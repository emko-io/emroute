/**
 * Emroute.create() — logger option.
 *
 * A logger passed to Emroute.create() must reach the Pipeline, so the SSR
 * renderers report page, widget and slot problems through it. Without a
 * logger, responses stay exactly as they were.
 */
import { test, expect, describe } from "bun:test";
import { Emroute } from "../../core/server/emroute.server.ts";
import {
  Runtime,
  ROUTES_MANIFEST_PATH,
  WIDGETS_MANIFEST_PATH,
  type FetchParams,
  type FetchReturn,
} from "../../runtime/abstract.runtime.ts";
import type { RouteNode } from "../../core/type/route-tree.type.ts";
import type { Logger } from "../../core/type/logger.type.ts";
import { PageComponent } from "../../core/component/page.component.ts";
import { WidgetComponent } from "../../core/component/widget.component.ts";

class MapRuntime extends Runtime {
  private readonly files = new Map<string, string>();

  constructor(files: Record<string, string>) {
    super({});
    for (const [path, content] of Object.entries(files)) this.files.set(path, content);
  }

  handle(resource: FetchParams[0]): FetchReturn {
    const content = this.files.get(pathOf(resource));
    return Promise.resolve(
      content === undefined
        ? new Response("Not Found", { status: 404 })
        : new Response(content, { status: 200 }),
    );
  }

  query(resource: FetchParams[0], options: FetchParams[1] & { as: "text" }): Promise<string>;
  query(resource: FetchParams[0], options?: FetchParams[1]): FetchReturn;
  query(
    resource: FetchParams[0],
    options?: FetchParams[1] & { as?: "text" },
  ): Promise<Response | string> {
    if (options?.as === "text") {
      return this.handle(resource).then((r) => r.text());
    }
    return this.handle(resource);
  }
}

function pathOf(resource: FetchParams[0]): string {
  if (typeof resource === "string") return resource;
  if (resource instanceof URL) return resource.pathname;
  return new URL(resource.url).pathname;
}

class ThrowingPage extends PageComponent {
  override readonly name = "throwing";
  override getData(): Promise<unknown> {
    return Promise.reject(new Error("page getData failed"));
  }
}

class HostPage extends PageComponent {
  override readonly name = "host";
  override renderHTML(): string {
    return "<widget-broken></widget-broken>";
  }
  override renderMarkdown(): string {
    return "```widget:broken\n```";
  }
}

class SlotlessParentPage extends PageComponent {
  override readonly name = "slotless-parent";
  override renderHTML(): string {
    return "<p>parent</p>";
  }
  override renderMarkdown(): string {
    return "parent";
  }
}

class ChildPage extends PageComponent {
  override readonly name = "child";
  override renderHTML(): string {
    return "<p>child</p>";
  }
  override renderMarkdown(): string {
    return "child";
  }
}

class BrokenWidget extends WidgetComponent {
  override readonly name = "broken";
  override getData(): Promise<null> {
    return Promise.reject(new Error("widget getData failed"));
  }
  override renderHTML(): string {
    return "<span>broken</span>";
  }
  override renderMarkdown(): string {
    return "broken";
  }
}

const TREE: RouteNode = {
  children: {
    boom: { files: { ts: "/routes/boom.page.ts" } },
    host: { files: { ts: "/routes/host.page.ts" } },
    parent: {
      files: { ts: "/routes/parent.page.ts" },
      children: { child: { files: { ts: "/routes/parent/child.page.ts" } } },
    },
  },
};

const MODULE_LOADERS: Record<string, () => Promise<unknown>> = {
  "/routes/boom.page.ts": () => Promise.resolve({ default: new ThrowingPage() }),
  "/routes/host.page.ts": () => Promise.resolve({ default: new HostPage() }),
  "/routes/parent.page.ts": () => Promise.resolve({ default: new SlotlessParentPage() }),
  "/routes/parent/child.page.ts": () => Promise.resolve({ default: new ChildPage() }),
  "/widgets/broken.widget.ts": () => Promise.resolve({ default: new BrokenWidget() }),
};

function createRuntime(): MapRuntime {
  return new MapRuntime({
    [ROUTES_MANIFEST_PATH]: JSON.stringify(TREE),
    [WIDGETS_MANIFEST_PATH]: JSON.stringify([
      { name: "broken", modulePath: "/widgets/broken.widget.ts", tagName: "widget-broken" },
    ]),
  });
}

interface RecordingLogger extends Logger {
  errors: { msg: string; error: Error | undefined }[];
  warnings: string[];
}

function createLogger(): RecordingLogger {
  const errors: RecordingLogger["errors"] = [];
  const warnings: string[] = [];
  return {
    errors,
    warnings,
    error(msg, error) {
      errors.push({ msg, error });
    },
    warn(msg) {
      warnings.push(msg);
    },
  };
}

async function createEmroute(logger?: Logger): Promise<Emroute> {
  return await Emroute.create(
    {
      routeTree: TREE,
      spa: "none",
      moduleLoaders: MODULE_LOADERS,
      ...(logger ? { logger } : {}),
    },
    createRuntime(),
  );
}

async function fetchPath(
  emroute: Emroute,
  path: string,
): Promise<{ status: number; body: string }> {
  const response = await emroute.handleRequest(new Request(`http://localhost${path}`));
  if (!response) throw new Error(`No response for ${path}`);
  return { status: response.status, body: await response.text() };
}

describe("Emroute.create() logger option", () => {
  test("logger receives error when a page getData() throws in SSR HTML", async () => {
    const logger = createLogger();
    const emroute = await createEmroute(logger);

    await fetchPath(emroute, "/html/boom");

    expect(logger.errors.length).toBe(1);
    expect(logger.errors[0]!.msg).toContain("/boom");
    expect(logger.errors[0]!.error?.message).toBe("page getData failed");
  });

  test("logger receives error when a page getData() throws in SSR Markdown", async () => {
    const logger = createLogger();
    const emroute = await createEmroute(logger);

    await fetchPath(emroute, "/md/boom");

    expect(logger.errors.length).toBe(1);
    expect(logger.errors[0]!.msg).toContain("/boom");
    expect(logger.errors[0]!.error?.message).toBe("page getData failed");
  });

  test("logger receives error when a widget getData() throws in SSR HTML", async () => {
    const logger = createLogger();
    const emroute = await createEmroute(logger);

    await fetchPath(emroute, "/html/host");

    expect(logger.errors.length).toBeGreaterThan(0);
    for (const entry of logger.errors) {
      expect(entry.msg).toContain('Widget "broken"');
      expect(entry.error?.message).toBe("widget getData failed");
    }
  });

  test("logger receives error when a widget getData() throws in SSR Markdown", async () => {
    const logger = createLogger();
    const emroute = await createEmroute(logger);

    const { body } = await fetchPath(emroute, "/md/host");

    expect(logger.errors.length).toBe(1);
    expect(logger.errors[0]?.msg).toBe('[SSR MD] Widget "broken" render failed');
    expect(logger.errors[0]?.error?.message).toBe("widget getData failed");
    expect(body).toContain("widget getData failed");
  });

  test("logger receives warn when a parent route has no <router-slot> in SSR HTML", async () => {
    const logger = createLogger();
    const emroute = await createEmroute(logger);

    await fetchPath(emroute, "/html/parent/child");

    expect(logger.warnings.length).toBe(1);
    expect(logger.warnings[0]).toContain("no <router-slot>");
    expect(logger.warnings[0]).toContain("/parent/child");
  });

  test("logger receives warn when a parent route has no router-slot in SSR Markdown", async () => {
    const logger = createLogger();
    const emroute = await createEmroute(logger);

    await fetchPath(emroute, "/md/parent/child");

    expect(logger.warnings.length).toBe(1);
    expect(logger.warnings[0]).toContain("no <router-slot>");
  });

  test("responses without a logger are identical to responses with one", async () => {
    const paths = [
      "/html/boom",
      "/md/boom",
      "/html/host",
      "/md/host",
      "/html/parent/child",
      "/md/parent/child",
    ];
    const silent = await createEmroute();
    const logged = await createEmroute(createLogger());

    for (const path of paths) {
      expect(await fetchPath(logged, path)).toEqual(await fetchPath(silent, path));
    }
  });
});
