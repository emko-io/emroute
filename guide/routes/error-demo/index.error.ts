import { PageComponent, escapeHtml } from "@emkodev/emroute";

class ErrorDemoBoundary extends PageComponent {
  override readonly name = "error-demo-boundary";

  override renderMarkdown() {
    return (
      "# Scoped Boundary\n\nThis is the `/error-demo` scoped error boundary (`routes/error-demo/index.error.ts`). " +
      "It has no idea what actually threw, or what the original error message was — it always renders this exact text."
    );
  }

  override renderHTML(args: this["RenderArgs"]) {
    return `<mark-down>${escapeHtml(this.renderMarkdown(args))}</mark-down>`;
  }
}

export default new ErrorDemoBoundary();
