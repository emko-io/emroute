/**
 * Build-time sitemap generator.
 *
 * The route tree is frozen per deployment (routes only change when the code
 * does, and a code change is a redeploy), so sitemap.xml is a build artifact —
 * same category as the framework bundle. Generate it here against the canonical
 * origin, commit the output, and let the runtime serve it as a static asset.
 * Refresh via `deno task sitemap` after adding or removing routes.
 */

import { UniversalFsRuntime } from "../../runtime/universal/fs/universal-fs.runtime.ts";
import { ROUTES_MANIFEST_PATH } from "../../runtime/abstract.runtime.ts";
import { generateSitemap } from "../../runtime/sitemap.generator.ts";
import { resolve } from "node:path";
import { GALLERY_INDEX } from "@guide/gallery-index.catalog.ts";

const SITE_URL = "https://emroute.emko.dev";

const guideRoot = resolve(import.meta.dirname!, "..");
const runtime = new UniversalFsRuntime(guideRoot);

const tree = await (await runtime.query(ROUTES_MANIFEST_PATH)).json();
const xml = await generateSitemap(tree, {
  baseUrl: SITE_URL,
  defaults: { changefreq: "weekly", priority: 0.5 },
  routes: { "/": { priority: 1.0 } },
  // /gallery/:name is dynamic, so it is excluded unless enumerated — but the
  // set of published widgets is known at build time, and each detail page is
  // real indexable content. Regenerate after `deno task gallery`.
  // Keyed by the unprefixed pattern, like `routes` above; basePath is applied
  // afterwards. (The option's own doc comment shows a `/html`-prefixed key —
  // that example is wrong, see collectPatterns in sitemap.generator.ts.)
  enumerators: {
    "/gallery/:name": () => Promise.resolve(GALLERY_INDEX.map((w) => w.name)),
  },
});

const out = resolve(guideRoot, "sitemap.xml");
await Deno.writeTextFile(out, xml);
console.log(`Wrote ${out} (${xml.length} bytes)`);
