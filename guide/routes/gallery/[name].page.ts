import { PageComponent } from "@emkodev/emroute";
import { wrapMarkdown } from "@guide/chunks.util.ts";
import { findGalleryWidget } from "@guide/gallery.catalog.ts";
import {
  demoFence,
  demoTag,
  downloadUrl,
  fence,
  formatBytes,
  tagList,
} from "@guide/gallery.util.ts";
import type { GalleryDemo, GalleryWidget } from "@guide/gallery.type.ts";

interface GalleryDetailParams {
  name: string;
}

type Part =
  | { kind: "md"; className: string; md: string; summary?: string; htmlMd?: string }
  | { kind: "demo"; demo: GalleryDemo };

class GalleryDetailPage extends PageComponent<GalleryDetailParams, null> {
  override readonly name = "gallery-detail";

  override getData({ params }: this["DataArgs"]): Promise<null> {
    if (!findGalleryWidget(params.name)) throw new Response(null, { status: 404 });
    return Promise.resolve(null);
  }

  override renderMarkdown({ params, context }: this["RenderArgs"]): string {
    const widget = findGalleryWidget(params.name);
    if (!widget) return "";

    return this.parts(widget, context.url)
      .map((part) => (part.kind === "md" ? part.md : demoFence(widget, part.demo)))
      .join("\n\n");
  }

  override renderHTML({ params, context }: this["RenderArgs"]): string {
    const widget = findGalleryWidget(params.name);
    if (!widget) return "";

    const css = context.files?.css ?? "";
    const body = this.parts(widget, context.url)
      .map((part) => (part.kind === "md" ? mdSection(part) : this.stage(widget, part.demo)))
      .join("\n");

    return `${css ? `<style>${css}</style>` : ""}\n<div class="gw-detail">${body}</div>`;
  }

  private stage(widget: GalleryWidget, demo: GalleryDemo): string {
    const caption = demo.caption ? `<figcaption>${demo.caption}</figcaption>` : "";
    return `<figure class="gw-stage">${demoTag(widget, demo)}${caption}</figure>`;
  }

  /**
   * One ordered description of the page, rendered two ways: markdown parts go
   * out verbatim under /md/ and wrapped in <mark-down> under /html/, while
   * demo parts become a widget fence or a live instance. Neither renderer
   * holds content the other lacks.
   */
  private parts(widget: GalleryWidget, pageUrl: URL): Part[] {
    const parts: Part[] = [
      {
        kind: "md",
        className: "gw-head",
        md: `[← Widget gallery](gallery)

# ${widget.title}

${widget.tagline}

${tagList(widget.tags)}

## Live example`,
      },
    ];

    for (const demo of widget.demos) {
      parts.push({ kind: "demo", demo });
      parts.push({ kind: "md", className: "gw-usage", ...usageParts(widget, demo) });
    }

    if (widget.doc) parts.push({ kind: "md", className: "gw-doc", md: widget.doc });

    parts.push({
      kind: "md",
      className: "gw-source",
      md: `## Source

${widget.sources.map((s) => fence(s.lang, s.code, s.path)).join("\n\n")}`,
    });

    parts.push({ kind: "md", className: "gw-dist", md: distMarkdown(widget, pageUrl) });

    parts.push({
      kind: "md",
      className: "gw-dist-code",
      summary: `View ${widget.compiled.filename}`,
      md: fence("js", widget.compiled.code, `widgets/${widget.name}/${widget.compiled.filename}`),
    });

    return parts;
  }
}

function mdSection(part: Extract<Part, { kind: "md" }>): string {
  const content = wrapMarkdown(part.htmlMd ?? part.md);
  if (!part.summary) return `<section class="${part.className}">${content}</section>`;
  return `<details class="${part.className}"><summary>${part.summary}</summary>${content}</details>`;
}

/**
 * The markdown form of the usage snippet is described rather than quoted.
 *
 * emroute resolves ```` ```widget:name ```` anywhere in a page's markdown
 * output, with no awareness of an enclosing longer fence — so a quoted example
 * of the syntax for a widget that actually exists renders the widget instead of
 * the snippet under /md/. `htmlMd` quotes it for /html/, where widgets resolve
 * from `<widget-*>` tags and the fence stays literal.
 * See issues/pending/widget-fence-nested-in-longer-fence.issue.md.
 */
function usageParts(widget: GalleryWidget, demo: GalleryDemo): { md: string; htmlMd: string } {
  const head = `In a \`.page.html\` file or a \`renderHTML()\` string:

${fence("html", demoTag(widget, demo))}

In a \`.page.md\` file or a \`renderMarkdown()\` string`;

  // Markdown has no figure/figcaption, so the caption becomes a heading there.
  // Under /html/ the stage's <figcaption> already carries it.
  const heading = demo.caption ? `### ${demo.caption}\n\n` : "";

  const body =
    Object.keys(demo.params).length > 0
      ? `, a fenced block with the info string \`widget:${widget.name}\` and
\`${JSON.stringify(demo.params)}\` as its body`
      : `, a fenced block with the info string \`widget:${widget.name}\` and an
empty body`;

  return {
    md: `${heading}${head}${body}.`,
    htmlMd: `${head}:\n\n${fence("md", demoFence(widget, demo))}`,
  };
}

function distMarkdown(widget: GalleryWidget, pageUrl: URL): string {
  const { filename, bytes, imports } = widget.compiled;
  const quoted = imports.map((i) => `\`${i}\``);
  const deps =
    quoted.length > 1 ? `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}` : quoted[0];
  const resolve = quoted.length > 1 ? "Resolve those" : "Resolve it";

  return `## Compiled module

[**${filename}**](${downloadUrl(widget, pageUrl)}) — ${formatBytes(bytes)}. Component, companion files
and styles in one ES module, byte-for-byte what emroute's own runtime builds
when it transpiles the TypeScript above.

Save it as \`widgets/${widget.name}/${filename}\`. The runtime picks it up on
its next scan and \`<${widget.tag}>\` starts resolving — the inlined
\`__files\` export carries the styles, so there is nothing else to copy.

It imports ${deps}. ${resolve} through your import map or bundler; the module
needs nothing else.`;
}

export default new GalleryDetailPage();
