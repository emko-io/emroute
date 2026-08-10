import { escapeHtml, WidgetComponent } from "@emkodev/emroute";

interface EmkodevLogoParams {
  frame?: string;
  accent?: string;
  signal?: string;
  outline?: string;
  size?: string | number;
}

const FRAME = "#603A68";
const ACCENT = "#F7A6A6";
const SIGNAL = "#67C079";
const OUTLINE = "black";
const SIZE = "8rem";

class EmkodevLogoWidget extends WidgetComponent<EmkodevLogoParams, null> {
  override readonly name = "emkodev-logo";

  override renderHTML({ params, context }: this["RenderArgs"]): string {
    const source = context.files?.html;
    if (!source) return "[:e]";

    const logo = this.experimentalUseTemplate(source, "logo");
    return logo({
      frame: escapeHtml(params.frame ?? FRAME),
      accent: escapeHtml(params.accent ?? ACCENT),
      signal: escapeHtml(params.signal ?? SIGNAL),
      outline: escapeHtml(params.outline ?? OUTLINE),
      size: escapeHtml(toCssLength(params.size)),
    });
  }

  override renderMarkdown(): string {
    return "[:e]";
  }
}

function toCssLength(size: string | number | undefined): string {
  if (size === undefined || size === "") return SIZE;
  return typeof size === "number" ? `${size}px` : size;
}

export default new EmkodevLogoWidget();
