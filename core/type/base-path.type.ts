/**
 * Base paths for the three rendering views.
 *
 * Kept in a leaf module so build-time consumers (e.g. the sitemap generator)
 * can share the constant without pulling in the server graph.
 */

export const DEFAULT_BASE_PATH = { html: "/html", md: "/md", app: "/app" };
export type BasePath = Record<keyof typeof DEFAULT_BASE_PATH, string>;
