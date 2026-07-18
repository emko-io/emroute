import { PageComponent, escapeHtml } from '@emkodev/emroute';

class CollisionStaticNestedPage extends PageComponent {
  override readonly name = 'collision-static-nested';

  override renderMarkdown() {
    return '# Nested\n\nThis is `/collision-static/nested`, a real sibling route.';
  }

  override renderHTML(args: this['RenderArgs']) {
    return `<mark-down>${escapeHtml(this.renderMarkdown(args))}</mark-down>`;
  }
}

export default new CollisionStaticNestedPage();
