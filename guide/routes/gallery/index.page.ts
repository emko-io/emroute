import { PageComponent } from "@emkodev/emroute";
import { parseChunks, stripChunkMarkers, wrapMarkdown } from "@guide/chunks.util.ts";
import { GALLERY_WIDGETS } from "@guide/gallery.catalog.ts";
import { demoFence, demoTag, downloadUrl, formatBytes, tagList } from "@guide/gallery.util.ts";
import type { GalleryWidget } from "@guide/gallery.type.ts";

class GalleryIndexPage extends PageComponent<Record<string, never>, null> {
  override readonly name = "gallery-index";

  override renderMarkdown({ context }: this["RenderArgs"]): string {
    const chunks = parseChunks(context.files?.md ?? "");
    const pick = (n: string) => chunks.find((c) => c.name === n)?.content ?? "";

    const entries = GALLERY_WIDGETS.map((w) => {
      const preview = w.demos[0] ? `\n\n${demoFence(w, w.demos[0])}` : "";
      return `## [${w.title}](gallery/${w.name})

${w.tagline}

${tagList(w.tags)}${preview}

\`<${w.tag}>\` · [${w.compiled.filename}](${downloadUrl(w, context.url)}) — ${formatBytes(
        w.compiled.bytes,
      )}`;
    }).join("\n\n");

    return `${stripChunkMarkers(pick("hero"))}\n\n${entries}\n\n${stripChunkMarkers(pick("outro"))}`;
  }

  override renderHTML({ context }: this["RenderArgs"]): string {
    const css = context.files?.css ?? "";
    const chunks = parseChunks(context.files?.md ?? "");
    const pick = (n: string) => chunks.find((c) => c.name === n)?.content ?? "";

    const cards = GALLERY_WIDGETS.map((w) => this.card(w)).join("");

    return `${css ? `<style>${css}</style>` : ""}
<header class="section-hero">${wrapMarkdown(pick("hero"))}</header>
<div class="gw-grid">${cards}</div>
<p class="section-outro">${wrapMarkdown(pick("outro"))}</p>`;
  }

  private card(widget: GalleryWidget): string {
    const demo = widget.demos[0];
    const stage = demo ? `<div class="gw-stage gw-stage--card">${demoTag(widget, demo)}</div>` : "";
    const tags = widget.tags.map((t) => `<li class="gw-tag">${t}</li>`).join("");

    return `<article class="gw-card">
  ${stage}
  <div class="gw-card-body">
    <h2 class="gw-card-title">
      <a class="gw-card-title-link" href="gallery/${widget.name}">${widget.title}</a>
    </h2>
    <p class="gw-card-tagline">${widget.tagline}</p>
    <ul class="gw-tags">${tags}</ul>
    <p class="gw-card-meta">
      <a class="gw-card-link" href="gallery/${widget.name}">Source &amp; download →</a>
      <span class="gw-card-size">${formatBytes(widget.compiled.bytes)}</span>
    </p>
  </div>
</article>`;
  }
}

export default new GalleryIndexPage();
