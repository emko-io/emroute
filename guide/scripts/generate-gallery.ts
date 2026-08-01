#!/usr/bin/env -S deno run --allow-read --allow-write --allow-env --allow-run
/**
 * Build-time generator for the widget gallery (`/gallery`).
 *
 * A widget is "published" to the gallery by placing a
 * `widgets/{name}/{name}.gallery.md` next to it. Widgets without one — the
 * guide's own `site-nav`, for instance — stay private. For every published
 * widget this script:
 *
 *   1. compiles `{name}.widget.ts` the way the runtime would — esbuild to
 *      ESM, then companion `.html`/`.md`/`.css` inlined as `__files` — and
 *      writes the result to `static/gallery/{name}.widget.js`, the file
 *      consumers download;
 *   2. reads back the sources and the compiled artifact, plus the title,
 *      tagline, tags, demos and prose from the `.gallery.md`, and writes
 *      them into `util/gallery.catalog.ts`.
 *
 * The catalog is a committed build artifact — same category as `sitemap.xml`
 * and `static/emroute.js`. Baking it in is what lets the gallery pages render
 * identically under `/html/`, `/md/` and `/app/`: the SPA has no filesystem to
 * read widget sources from, so nothing may be discovered at request time.
 *
 * Refresh after touching any widget or its `.gallery.md`: `deno task gallery`.
 */

import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import * as esbuild from "esbuild";
import { parseChunks } from "@guide/chunks.util.ts";
import type { GalleryDemo, GallerySource, GalleryWidget } from "@guide/gallery.type.ts";

const guideRoot = resolve(import.meta.dirname!, "..");
const widgetsDir = resolve(guideRoot, "widgets");
const distDir = resolve(guideRoot, "static", "gallery");
const catalogPath = resolve(guideRoot, "util", "gallery.catalog.ts");
const indexPath = resolve(guideRoot, "util", "gallery-index.catalog.ts");

/** Public URL prefix for the compiled artifacts, served straight off `static/`. */
const DIST_URL = "/static/gallery";

/** Companion extensions the runtime inlines into a compiled module. */
const COMPANIONS = ["html", "md", "css"] as const;

const LANG_BY_EXT: Record<string, string> = {
  ts: "ts",
  html: "html",
  md: "md",
  css: "css",
};

/** Mirrors `escapeTemplateLiteral` in the framework's `core/util/js.util.ts`. */
function escapeTemplateLiteral(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
}

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf-8");
  } catch {
    return undefined;
  }
}

/**
 * Reproduces `AbstractRuntime.transpileModule()`: transpiled ESM followed by
 * an `export const __files` block holding whatever companions exist. Kept in
 * step with the runtime on purpose — the file a visitor downloads has to be
 * byte-identical to what emroute would have built for them.
 */
async function compileWidget(dir: string, name: string): Promise<string> {
  const source = await readFile(resolve(dir, `${name}.widget.ts`), "utf-8");
  const { code } = await esbuild.transform(source, {
    loader: "ts",
    format: "esm",
    target: "es2022",
  });

  const entries: string[] = [];
  for (const ext of COMPANIONS) {
    const content = await readIfPresent(resolve(dir, `${name}.widget.${ext}`));
    if (content !== undefined) {
      entries.push(`  ${ext}: \`${escapeTemplateLiteral(content)}\``);
    }
  }

  if (entries.length === 0) return code;
  return `${code}\nexport const __files = {\n${entries.join(",\n")}\n};\n`;
}

/**
 * Bare specifiers the compiled module expects the host to resolve. These are
 * the only thing a consumer has to provide beyond the file itself, so the
 * detail page names them explicitly instead of claiming "no dependencies".
 */
function collectImports(code: string): string[] {
  const found = new Set<string>();
  const specifier = /(?:\bfrom\s*|\bimport\s*\(\s*)["']([^"']+)["']/g;

  for (const match of code.matchAll(specifier)) {
    const source = match[1]!;
    if (!source.startsWith(".") && !source.startsWith("/")) found.add(source);
  }

  return [...found].sort();
}

/**
 * Pull demo declarations out of the `demo` chunk. Each is a fenced block
 * whose info string carries the caption and whose body is the widget's
 * params as JSON:
 *
 *     ```demo caption="Custom start"
 *     {"start": "12"}
 *     ```
 *
 * One declaration drives every rendering: the live `<widget-*>` tag, the
 * ```` ```widget:* ```` fence for `/md/`, and both usage snippets. Authoring
 * it once is what keeps the three views from drifting apart.
 */
function parseDemos(chunk: string | undefined, name: string): GalleryDemo[] {
  if (!chunk) return [];

  const demos: GalleryDemo[] = [];
  const fence = /^```demo([^\n]*)\n([\s\S]*?)\n?^```$/gm;

  for (const match of chunk.matchAll(fence)) {
    const caption = match[1]!.match(/caption="([^"]*)"/)?.[1] ?? "";
    const body = match[2]!.trim();

    let params: Record<string, string> = {};
    if (body) {
      try {
        params = JSON.parse(body);
      } catch (error) {
        throw new Error(`${name}: demo block is not valid JSON — ${(error as Error).message}`);
      }
    }
    demos.push({ caption, params });
  }

  return demos;
}

/** Title is the leading `#` heading; tagline is the paragraph under it. */
function parseHero(chunk: string, name: string): { title: string; tagline: string } {
  const title = chunk.match(/^#\s+(.+)$/m)?.[1]?.trim();
  if (!title) throw new Error(`${name}.gallery.md must open with an "# H1" title`);

  const tagline = chunk
    .replace(/^#\s+.+$/m, "")
    .trim()
    .split(/\n\s*\n/)[0]
    ?.replace(/\s+/g, " ")
    .trim();
  if (!tagline) throw new Error(`${name}.gallery.md needs a tagline paragraph under the title`);

  return { title, tagline };
}

async function buildEntry(dir: string, name: string, doc: string): Promise<GalleryWidget> {
  const chunks = parseChunks(doc);
  const named = (n: string) => chunks.filter((c) => c.name === n).map((c) => c.content);

  const { title, tagline } = parseHero(chunks[0]?.content ?? "", name);
  const tags = (named("tags")[0] ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const demos = parseDemos(named("demo")[0], name);

  const sources: GallerySource[] = [];
  for (const ext of ["ts", ...COMPANIONS] as const) {
    const filename = `${name}.widget.${ext}`;
    const code = await readIfPresent(resolve(dir, filename));
    if (code !== undefined) {
      sources.push({ path: `widgets/${name}/${filename}`, lang: LANG_BY_EXT[ext]!, code });
    }
  }

  const compiledCode = await compileWidget(dir, name);
  const filename = `${name}.widget.js`;
  await writeFile(resolve(distDir, filename), compiledCode, "utf-8");

  return {
    name,
    tag: `widget-${name}`,
    title,
    tagline,
    tags,
    doc: named("doc").join("\n\n"),
    demos,
    sources,
    compiled: {
      filename,
      url: `${DIST_URL}/${filename}`,
      bytes: new TextEncoder().encode(compiledCode).length,
      code: compiledCode,
      imports: collectImports(compiledCode),
    },
  };
}

function serialize(widgets: GalleryWidget[]): string {
  const str = (s: string) => JSON.stringify(s);
  const code = (s: string) => `\`${escapeTemplateLiteral(s)}\``;

  const entries = widgets.map((w) => {
    const tags = w.tags.map(str).join(", ");
    const demos = w.demos
      .map((d) => `      { caption: ${str(d.caption)}, params: ${JSON.stringify(d.params)} },`)
      .join("\n");
    const sources = w.sources
      .map(
        (s) =>
          `      {\n        path: ${str(s.path)},\n        lang: ${str(s.lang)},\n` +
          `        code: ${code(s.code)},\n      },`,
      )
      .join("\n");

    return `  {
    name: ${str(w.name)},
    tag: ${str(w.tag)},
    title: ${str(w.title)},
    tagline: ${str(w.tagline)},
    tags: [${tags}],
    doc: ${code(w.doc)},
    demos: [
${demos}
    ],
    sources: [
${sources}
    ],
    compiled: {
      filename: ${str(w.compiled.filename)},
      url: ${str(w.compiled.url)},
      bytes: ${w.compiled.bytes},
      code: ${code(w.compiled.code)},
      imports: [${w.compiled.imports.map(str).join(", ")}],
    },
  },`;
  });

  return `/**
 * GENERATED by scripts/generate-gallery.ts — do not edit.
 *
 * Sources, compiled artifacts and prose for every widget published to
 * /gallery. Regenerate with \`deno task gallery\`.
 */

import type { GalleryWidget } from "@guide/gallery.type.ts";

export const GALLERY_WIDGETS: GalleryWidget[] = [
${entries.join("\n")}
];

export function findGalleryWidget(name: string): GalleryWidget | undefined {
  return GALLERY_WIDGETS.find((w) => w.name === name);
}
`;
}

/**
 * Names and titles only. `site-nav` renders on every page in the SPA, so it
 * imports this instead of the full catalog — no reason to ship two widgets'
 * worth of source code to draw three links.
 */
function serializeIndex(widgets: GalleryWidget[]): string {
  const entries = widgets
    .map((w) => `  { name: ${JSON.stringify(w.name)}, title: ${JSON.stringify(w.title)} },`)
    .join("\n");

  return `/**
 * GENERATED by scripts/generate-gallery.ts — do not edit.
 *
 * Navigation-sized view of the gallery. Regenerate with \`deno task gallery\`.
 */

import type { GalleryEntry } from "@guide/gallery.type.ts";

export const GALLERY_INDEX: GalleryEntry[] = [
${entries}
];
`;
}

// ── Run ────────────────────────────────────────────────────────────
await mkdir(distDir, { recursive: true });

const dirents = await readdir(widgetsDir, { withFileTypes: true });
const widgets: GalleryWidget[] = [];
const skipped: string[] = [];

for (const dirent of dirents.sort((a, b) => a.name.localeCompare(b.name))) {
  if (!dirent.isDirectory()) continue;

  const name = dirent.name;
  const dir = resolve(widgetsDir, name);

  if (!(await stat(resolve(dir, `${name}.widget.ts`)).catch(() => null))) continue;

  const doc = await readIfPresent(resolve(dir, `${name}.gallery.md`));
  if (doc === undefined) {
    skipped.push(name);
    continue;
  }

  const entry = await buildEntry(dir, name, doc);
  widgets.push(entry);
  console.log(`Published ${name} → ${entry.compiled.url} (${entry.compiled.bytes} bytes)`);
}

if (skipped.length > 0) {
  console.log(`Private (no .gallery.md): ${skipped.join(", ")}`);
}

await writeFile(catalogPath, serialize(widgets), "utf-8");
await writeFile(indexPath, serializeIndex(widgets), "utf-8");
console.log(`Wrote ${catalogPath} and ${indexPath} (${widgets.length} widgets)`);

await esbuild.stop();
