import { PageComponent } from "@emkodev/emroute";

class ThrowsResponsePage extends PageComponent {
  override readonly name = "throws-response";

  override async getData(): Promise<null> {
    throw new Response(null, { status: 503 });
  }

  override renderMarkdown() {
    return "unreachable";
  }
}

export default new ThrowsResponsePage();
