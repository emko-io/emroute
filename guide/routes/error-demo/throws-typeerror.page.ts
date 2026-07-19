import { PageComponent } from "@emkodev/emroute";

class ThrowsTypeErrorPage extends PageComponent {
  override readonly name = "throws-typeerror";

  override async getData(): Promise<null> {
    throw new TypeError("a completely different error, from a different page");
  }

  override renderMarkdown() {
    return "unreachable";
  }
}

export default new ThrowsTypeErrorPage();
