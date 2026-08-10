import { escapeHtml, WidgetComponent } from "@emkodev/emroute";

interface EmkodevLogoParams {
  frame?: string;
  accent?: string;
  signal?: string;
  outline?: string;
  outlineWidth?: string | number;
  size?: string | number;
}

const FRAME = "#0044FF";
const ACCENT = "white";
const SIGNAL = "#D4FD41";
const OUTLINE = "none";
const OUTLINE_WIDTH = "2";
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
      outlinewidth: escapeHtml(toNumeric(params.outlineWidth, OUTLINE_WIDTH)),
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

function toNumeric(value: string | number | undefined, fallback: string): string {
  if (value === undefined || value === "") return fallback;
  return String(value);
}

export default new EmkodevLogoWidget();
