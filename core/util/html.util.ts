/**
 * Pure HTML utilities. No DOM, no browser APIs.
 */

/** HTML attribute name marking a widget as server-rendered. */
export const SSR_ATTR = "ssr";

/** HTML attribute name for lazy-loading widgets. */
export const LAZY_ATTR = "lazy";

/**
 * HTML attribute name that turns a widget host into a scroll/highlight target.
 * `anchor="foo"` is rendered as `id="anchor-foo"` on the host, so navigating to
 * `#anchor-foo` scrolls it into view and `:target` styles it. See ADR-0023.
 */
export const ANCHOR_ATTR = "anchor";

/** Id prefix applied to `anchor` values. `anchor="foo"` → `id="anchor-foo"`. */
export const ANCHOR_ID_PREFIX = "anchor-";

/** Build the host id for an anchor value: `foo` → `anchor-foo`. */
export function anchorId(value: string): string {
  return ANCHOR_ID_PREFIX + value;
}

/** Attribute names to skip when parsing widget params (not user-supplied data). */
export const RESERVED_ATTRS = new Set([
  SSR_ATTR,
  LAZY_ATTR,
  ANCHOR_ATTR,
  "style",
  "class",
  "id",
  "slot",
  "part",
]);

const ANCHOR_ATTR_RE = /\banchor\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

/**
 * Pull an `anchor` attribute out of a raw host attribute string and translate
 * it to an `id`. Returns the remaining attribute string plus the derived id
 * (undefined when there is no anchor or its value is empty). Used by SSR host
 * emission so the rendered host carries `id="anchor-{value}"` instead.
 */
export function extractAnchorId(attrsString: string): { attrs: string; id?: string } {
  const m = attrsString.match(ANCHOR_ATTR_RE);
  if (!m || m.index === undefined) return { attrs: attrsString };
  const value = m[1] ?? m[2] ?? m[3] ?? "";
  const attrs = (attrsString.slice(0, m.index) + attrsString.slice(m.index + m[0].length))
    .replace(/\s+/g, " ")
    .trim();
  return value ? { attrs, id: anchorId(value) } : { attrs };
}

const BLOCKED_PROTOCOLS = /^(javascript|data|vbscript):/i;

/** Throw if a redirect URL uses a dangerous protocol. */
export function assertSafeRedirect(url: string): void {
  if (BLOCKED_PROTOCOLS.test(url.trim())) {
    throw new Error(`Unsafe redirect URL blocked: ${url}`);
  }
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("`", "&#96;");
}

export function unescapeHtml(text: string): string {
  return text
    .replaceAll("&#96;", "`")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

export function scopeWidgetCss(css: string, _widgetName: string): string {
  return `@layer emroute {\n${css}\n}`;
}

/** Status code to message mapping. */
export const STATUS_MESSAGES: Record<number, string> = {
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  500: "Internal Server Error",
};
