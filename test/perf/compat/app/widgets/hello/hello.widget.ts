import { WidgetComponent } from "@emkodev/emroute";

class HelloWidget extends WidgetComponent<{ name?: string }, { greeting: string }> {
  override readonly name = "hello";

  override getData({ params }: { params: { name?: string } }) {
    return Promise.resolve({ greeting: `Hello, ${params.name ?? "world"}` });
  }

  override renderHTML({ data }: { data: { greeting: string } | null }) {
    return `<span class="hello">${data?.greeting ?? ""}</span>`;
  }

  override renderMarkdown({ data }: { data: { greeting: string } | null }) {
    return `> ${data?.greeting ?? ""}`;
  }
}

export default new HelloWidget();
