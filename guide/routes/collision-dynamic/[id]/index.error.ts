import { PageComponent, escapeHtml } from '@emkodev/emroute';

/**
 * Intended to scope only to routes nested under /collision-dynamic/:id/*
 * (e.g. /collision-dynamic/:id/nested). In practice it also catches errors
 * thrown by the flat /collision-dynamic/:id leaf itself, because both
 * resolve to the same RouteNode (collision-dynamic/[id].page.ts and the
 * collision-dynamic/[id]/ directory share one node).
 */
class CollisionDynamicBoundary extends PageComponent {
  override readonly name = 'collision-dynamic-boundary';

  override renderMarkdown() {
    return '# collision-dynamic/[id]/ boundary\n\nMeant for nested routes only — but caught this error regardless of where it came from.';
  }

  override renderHTML(args: this['RenderArgs']) {
    return `<mark-down>${escapeHtml(this.renderMarkdown(args))}</mark-down>`;
  }
}

export default new CollisionDynamicBoundary();
