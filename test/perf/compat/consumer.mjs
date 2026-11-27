import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";

const runtimeName =
  typeof globalThis.Bun !== "undefined"
    ? "bun"
    : typeof globalThis.Deno !== "undefined"
      ? "deno"
      : "node";
const runtimeVersion =
  runtimeName === "bun"
    ? globalThis.Bun.version
    : runtimeName === "deno"
      ? globalThis.Deno.version.deno
      : process.versions.node;

const here = resolve(process.cwd());
const appSrc = resolve(here, "app");
const sandbox = resolve(here, "sandbox", runtimeName);
const ORIGIN = "http://compat.test";
const MODES = ["none", "leaf", "root", "only"];
const URLS = [
  "/html",
  "/html/about",
  "/html/items/7",
  "/html/missing",
  "/md",
  "/md/about",
  "/md/items/7",
  "/app",
  "/app/items/7",
  "/",
  "/about",
  "/routes.manifest.json",
  "/widgets.manifest.json",
  "/emroute.js",
  "/app.js",
  "/routes/items/%5Bid%5D.page.ts",
  "/widgets/hello/hello.widget.ts",
];

async function sha(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}

function canonicalJson(text) {
  const sort = (value) =>
    Array.isArray(value)
      ? value.map(sort)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, sort(value[k])]),
          )
        : value;
  try {
    return JSON.stringify(sort(JSON.parse(text)));
  } catch {
    return text;
  }
}

function firstLine(error) {
  return String(error?.message ?? error)
    .split("\n")[0]
    .slice(0, 240);
}

async function importSurface() {
  const pkg = JSON.parse(
    await readFile(resolve(here, "node_modules/@emkodev/emroute/package.json"), "utf-8"),
  );
  const out = {};
  for (const sub of Object.keys(pkg.exports)) {
    const spec = sub === "." ? "@emkodev/emroute" : `@emkodev/emroute${sub.slice(1)}`;
    try {
      const mod = await import(spec);
      out[sub] = { ok: true, exports: Object.keys(mod).sort() };
    } catch (error) {
      out[sub] = { ok: false, error: firstLine(error) };
    }
  }
  return { version: pkg.version, entries: out };
}

async function renderMode(mode) {
  const { Emroute } = await import("@emkodev/emroute/server");
  const { buildClientBundles } = await import("@emkodev/emroute/server/build");
  const { UniversalFsRuntime } = await import("@emkodev/emroute/runtime/universal/fs");

  const root = resolve(sandbox, mode);
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  await cp(appSrc, root, { recursive: true });

  class CompatRuntime extends UniversalFsRuntime {
    async transpile(source) {
      if (runtimeName === "bun")
        return new globalThis.Bun.Transpiler({ loader: "ts" }).transformSync(source);
      const nodeModule = await import("node:module");
      if (typeof nodeModule.stripTypeScriptTypes === "function")
        return nodeModule.stripTypeScriptTypes(source);
      return source;
    }
  }

  const result = { build: null, create: null, responses: {}, timing: null };
  const runtime = new CompatRuntime(root, { routesDir: "/routes", widgetsDir: "/widgets" });

  try {
    await buildClientBundles({ runtime, root, spa: mode });
    result.build = "ok";
  } catch (error) {
    result.build = `error: ${firstLine(error)}`;
  }

  let emroute;
  try {
    emroute = await Emroute.create({ spa: mode, title: "Compat" }, runtime);
    result.create = "ok";
  } catch (error) {
    result.create = `error: ${firstLine(error)}`;
    return result;
  }

  for (const url of URLS) {
    try {
      const response = await emroute.handleRequest(
        new Request(ORIGIN + url, { redirect: "manual" }),
      );
      if (!response) {
        result.responses[url] = { status: null };
        continue;
      }
      let body = new Uint8Array(await response.arrayBuffer());
      if ((response.headers.get("content-type") ?? "").includes("json")) {
        body = new TextEncoder().encode(canonicalJson(new TextDecoder().decode(body)));
      }
      result.responses[url] = {
        status: response.status,
        type: response.headers.get("content-type"),
        location: response.headers.get("location"),
        bytes: body.length,
        hash: await sha(body),
      };
    } catch (error) {
      result.responses[url] = { error: firstLine(error) };
    }
  }

  const samples = [];
  for (let i = 0; i < 60; i++) {
    const start = performance.now();
    const response = await emroute.handleRequest(new Request(`${ORIGIN}/html/items/7`));
    await response?.arrayBuffer();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  result.timing = {
    medianMs: Math.round(samples[Math.floor(samples.length / 2)] * 1000) / 1000,
    p95Ms: Math.round(samples[Math.floor(samples.length * 0.95)] * 1000) / 1000,
  };
  return result;
}

const report = { runtime: runtimeName, version: runtimeVersion, surface: null, modes: {} };
try {
  report.surface = await importSurface();
} catch (error) {
  report.surface = { error: firstLine(error) };
}
for (const mode of MODES) {
  try {
    report.modes[mode] = await renderMode(mode);
  } catch (error) {
    report.modes[mode] = { error: firstLine(error) };
  }
}
console.log(`@@REPORT@@${JSON.stringify(report)}`);
process.exit(0);
