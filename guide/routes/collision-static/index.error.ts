import { PageComponent, escapeHtml } from "@emkodev/emroute";

/**
 * Intended to scope only to routes nested under /collision-static/*
 * (e.g. /collision-static/nested). In practice it also catches errors
 * thrown by the flat /collision-static leaf itself, because both
 * resolve to the same RouteNode (routes/collision-static.page.ts and
 * the collision-static/ directory share one node).
 */
class CollisionStaticBoundary extends PageComponent {
  override readonly name = "collision-static-boundary";

  override renderMarkdown() {
    return "# collision-static/ boundary\n\nMeant for nested routes only — but caught this error regardless of where it came from.";
  }

  override renderHTML(args: this["RenderArgs"]) {
    return `<mark-down>${escapeHtml(this.renderMarkdown(args))}</mark-down>`;
  }
}

export default new CollisionStaticBoundary();
