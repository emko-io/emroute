import { PageComponent, escapeHtml } from "@emkodev/emroute";

class CollisionDynamicNestedPage extends PageComponent {
  override readonly name = "collision-dynamic-nested";

  override renderMarkdown({ params }: this["RenderArgs"]) {
    return `# Nested\n\nThis is \`/collision-dynamic/${(params as Record<string, string>).id}/nested\`, a real sibling route.`;
  }

  override renderHTML(args: this["RenderArgs"]) {
    return `<mark-down>${escapeHtml(this.renderMarkdown(args))}</mark-down>`;
  }
}

export default new CollisionDynamicNestedPage();
