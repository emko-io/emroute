/**
 * Sitemap Generator — Opt-in Submodule
 *
 * Generates sitemap.xml from a RouteNode tree. Pure function over tree data,
 * no filesystem access needed.
 *
 * Usage:
 *   import { generateSitemap } from '@emkodev/emroute/runtime/sitemap';
 *   const xml = await generateSitemap(manifest, { baseUrl: 'https://example.com' });
 *
 * Per sitemaps.org protocol:
 * - <loc> is required (full absolute URL)
 * - <lastmod>, <changefreq>, <priority> are optional
 * - URLs are route patterns under `basePath`, which defaults to `/html`
 * - Max 50,000 URLs per sitemap file
 *
 * @see https://www.sitemaps.org/protocol.html
 */

import { escapeHtml } from '../core/util/html.util.ts';
import { DEFAULT_BASE_PATH } from '../core/type/base-path.type.ts';
import type { RouteNode } from '../core/type/route-tree.type.ts';

/** Valid changefreq values per sitemaps.org protocol. */
export type Changefreq =
  | 'always'
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'yearly'
  | 'never';

/** Per-route sitemap overrides. */
export interface SitemapRouteOptions {
  /** W3C Datetime, e.g. '2025-06-15' or '2025-06-15T10:30:00+00:00' */
  lastmod?: string;
  changefreq?: Changefreq;
  /** 0.0–1.0, default 0.5 per protocol */
  priority?: number;
}

/** Options for sitemap generation. */
export interface SitemapOptions {
  /** Site origin with protocol, e.g. 'https://example.com'. No trailing slash. */
  baseUrl: string;

  /** Per-route overrides keyed by route pattern (including basePath if present). */
  routes?: Record<string, SitemapRouteOptions>;

  /** Defaults applied when a route has no specific override. */
  defaults?: SitemapRouteOptions;

  /**
   * Enumerators for dynamic routes. Keyed by route pattern (e.g. '/html/projects/:id').
   * Each function returns concrete path segments to substitute for the parameter.
   * Dynamic routes without an enumerator are excluded from the sitemap.
   */
  enumerators?: Record<string, () => Promise<string[]>>;

  /**
   * Base path to prepend to route patterns. Defaults to the SSR HTML base
   * (`/html`), the canonical crawlable view — bare paths redirect and `/app`
   * serves an identical shell for every route, so neither belongs in a sitemap.
   *
   * Pass `''` when the tree already contains prefixed patterns.
   */
  basePath?: string;
}

/** A resolved URL entry before XML serialization. */
interface SitemapEntry {
  loc: string;
  lastmod?: string;
  changefreq?: Changefreq;
  priority?: number;
}

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>';
const URLSET_OPEN = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';
const URLSET_CLOSE = '</urlset>';
const MAX_URLS = 50_000;

/** Check if a route pattern contains dynamic or wildcard segments. */
function isDynamic(pattern: string): boolean {
  return pattern.includes(':') || pattern.includes('*');
}

/** Build the absolute URL for a route path. */
function buildLoc(baseUrl: string, path: string, basePath = ''): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (path === '/' && basePath) return `${base}${basePath}/`;
  return `${base}${basePath}${path}`;
}

/**
 * Expand a dynamic pattern using an enumerator's param values.
 * Supports single-param patterns like '/projects/:id'.
 * Multi-param patterns are expanded per value (first param replaced).
 */
function expandDynamic(pattern: string, values: string[]): string[] {
  // Find the first :param segment
  const paramMatch = pattern.match(/:([^/]+)/);
  if (!paramMatch) return [];

  return values.map((value) => pattern.replace(paramMatch[0], encodeURIComponent(value)));
}

/** Resolve route options: per-route override > defaults > empty. */
function resolveOptions(
  pattern: string,
  options: SitemapOptions,
): SitemapRouteOptions {
  return { ...options.defaults, ...options.routes?.[pattern] };
}

/** Serialize a single <url> entry. */
function serializeEntry(entry: SitemapEntry): string {
  const lines = [`  <url>`, `    <loc>${escapeHtml(entry.loc)}</loc>`];

  if (entry.lastmod !== undefined) {
    lines.push(`    <lastmod>${escapeHtml(entry.lastmod)}</lastmod>`);
  }
  if (entry.changefreq !== undefined) {
    lines.push(`    <changefreq>${entry.changefreq}</changefreq>`);
  }
  if (entry.priority !== undefined) {
    lines.push(`    <priority>${entry.priority.toFixed(1)}</priority>`);
  }

  lines.push(`  </url>`);
  return lines.join('\n');
}

/**
 * Collect page routes from a RouteNode tree as pattern strings.
 * Skips redirect and error boundary nodes.
 */
function collectPatterns(node: RouteNode, prefix: string, out: string[]): void {
  // This node has page files — it's a page route
  if (node.files && !node.redirect) {
    out.push(prefix || '/');
  } else if (
    prefix &&
    node.wildcard?.child.files &&
    !node.wildcard.child.redirect
  ) {
    // A wildcard also matches its own base with an empty rest, so the section
    // landing page (routes/setup/index.page.ts → /setup) is a static URL.
    // The root is excluded: RouteTrie.match does not fall back to a wildcard
    // for '/'. Mirrors the empty-rest case in core/router/route.trie.ts.
    out.push(prefix);
  }

  if (node.children) {
    for (const [segment, child] of Object.entries(node.children)) {
      collectPatterns(child, `${prefix}/${segment}`, out);
    }
  }

  if (node.dynamic) {
    collectPatterns(node.dynamic.child, `${prefix}/:${node.dynamic.param}`, out);
  }

  if (node.wildcard) {
    collectPatterns(node.wildcard.child, `${prefix}/:${node.wildcard.param}*`, out);
  }
}

/**
 * Generate sitemap.xml content from a route tree.
 *
 * Static routes (no :param) are included directly.
 * Dynamic routes are included only if an enumerator is provided.
 * URLs point to the SSR HTML view unless `basePath` overrides it.
 */
export async function generateSitemap(
  routeTree: RouteNode,
  options: SitemapOptions,
): Promise<string> {
  const entries: SitemapEntry[] = [];
  const bp = options.basePath ?? DEFAULT_BASE_PATH.html;

  const patterns: string[] = [];
  collectPatterns(routeTree, '', patterns);

  for (const pattern of patterns) {
    const routeOpts = resolveOptions(pattern, options);

    if (isDynamic(pattern)) {
      // Dynamic route — use enumerator if provided, skip otherwise
      const enumerator = options.enumerators?.[pattern];
      if (!enumerator) continue;

      const values = await enumerator();
      const paths = expandDynamic(pattern, values);

      for (const path of paths) {
        entries.push({
          loc: buildLoc(options.baseUrl, path, bp),
          ...routeOpts,
        });
      }
    } else {
      // Static route — include directly
      entries.push({
        loc: buildLoc(options.baseUrl, pattern, bp),
        ...routeOpts,
      });
    }

    if (entries.length >= MAX_URLS) break;
  }

  const urlEntries = entries.slice(0, MAX_URLS).map(serializeEntry).join('\n');

  return `${XML_HEADER}\n${URLSET_OPEN}\n${urlEntries}\n${URLSET_CLOSE}\n`;
}
