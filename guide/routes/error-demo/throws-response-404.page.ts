import { PageComponent } from "@emkodev/emroute";

class ThrowsResponse404Page extends PageComponent {
  override readonly name = "throws-response-404";

  override async getData(): Promise<null> {
    throw new Response(null, { status: 404 });
  }

  override renderMarkdown() {
    return "unreachable";
  }
}

export default new ThrowsResponse404Page();
