import { WidgetComponent } from "@emkodev/emroute";

class MdCardWidget extends WidgetComponent<Record<string, never>, null> {
  override readonly name = "md-card";

  override getData(): Promise<null> {
    return Promise.resolve(null);
  }

  override renderHTML(): string {
    return '<mark-down>Card **bold**\n\n```widget:greeting\n{"name":"Fenced"}\n```\n</mark-down>';
  }

  override renderMarkdown(): string {
    return "Card **bold**";
  }
}

export default new MdCardWidget();
