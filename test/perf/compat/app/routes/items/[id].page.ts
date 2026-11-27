import { PageComponent } from "@emkodev/emroute";

class ItemPage extends PageComponent<{ id: string }, { label: string }> {
  override readonly name = "item";

  override getData({ params }: this["DataArgs"]) {
    return Promise.resolve({ label: `Item ${params.id} $& $' $$` });
  }

  override renderHTML({ data, params }: this["RenderArgs"]) {
    if (!data) return "<p>Loading</p>";
    return `<h2>${data.label}</h2><p class="id">${params.id}</p><widget-hello name="item-${params.id}"></widget-hello>`;
  }

  override renderMarkdown({ data }: this["RenderArgs"]) {
    if (!data) return "";
    return `## ${data.label}\n\n\`\`\`widget:hello\n{"name": "item"}\n\`\`\``;
  }
}

export default new ItemPage();
