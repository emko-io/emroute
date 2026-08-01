import { escapeHtml } from "@emkodev/emroute";
import type { GalleryDemo, GalleryWidget } from "@guide/gallery.type.ts";

export function fence(lang: string, code: string, filepath?: string): string {
  const longest = [...code.matchAll(/^`{3,}/gm)].reduce((n, m) => Math.max(n, m[0].length), 0);
  const ticks = "`".repeat(Math.max(3, longest + 1));
  const info = filepath ? `${lang} filepath=${filepath}` : lang;
  return `${ticks}${info}\n${code.replace(/\n+$/, "")}\n${ticks}`;
}

export function demoTag(widget: GalleryWidget, demo: GalleryDemo): string {
  const attrs = Object.entries(demo.params)
    .map(([key, value]) => ` ${key}="${escapeHtml(String(value))}"`)
    .join("");
  return `<${widget.tag}${attrs}></${widget.tag}>`;
}

export function demoFence(widget: GalleryWidget, demo: GalleryDemo): string {
  const body = Object.keys(demo.params).length > 0 ? `${JSON.stringify(demo.params)}\n` : "";
  return `\`\`\`widget:${widget.name}\n${body}\`\`\``;
}

/**
 * Origin-absolute download URL. The compiled artifacts live at the site root,
 * outside every base path, and SSR markdown rewrites root-relative links into
 * the current base (`/static/…` → `/md/static/…`, a 404). An absolute URL is
 * left alone, and is what a reader of `/md/` can actually fetch.
 */
export function downloadUrl(widget: GalleryWidget, pageUrl: URL): string {
  return new URL(widget.compiled.url, pageUrl).href;
}

export function tagList(tags: string[]): string {
  return tags.map((t) => `\`${t}\``).join(" · ");
}

export function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} kB`;
}
