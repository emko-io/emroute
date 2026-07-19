import { PageComponent } from "@emkodev/emroute";

/**
 * Live demonstration of the `anchor` attribute + `:target` highlighting.
 *
 * Each panel embeds a `<widget-clock anchor="…">`; emroute renders the anchor
 * as `id="anchor-…"` on the host, so the jump links (which differ only by URL
 * fragment) scroll the widget into view and the `:target` rule highlights it.
 * No JavaScript drives the highlight — this is native browser behavior.
 */
class AnchorDemoPage extends PageComponent<Record<string, never>, null> {
  override readonly name = "anchor-demo";

  private static readonly PANELS = [
    {
      anchor: "morning",
      title: "Morning",
      blurb: "First stop. Jump here and the panel lights up.",
    },
    {
      anchor: "noon",
      title: "Noon",
      blurb: "The middle of the page — scrolled into view on demand.",
    },
    {
      anchor: "evening",
      title: "Evening",
      blurb: "Far down the page. One link brings you straight here.",
    },
  ];

  override renderHTML(): string {
    const links = AnchorDemoPage.PANELS.map(
      (p) => `<a href="anchor-demo#anchor-${p.anchor}">${p.title}</a>`,
    ).join("");

    const panels = AnchorDemoPage.PANELS.map(
      (p) => `<section class="ad-panel">
        <widget-clock anchor="${p.anchor}"></widget-clock>
        <div class="ad-panel-body">
          <h2>${p.title} clock</h2>
          <p>${p.blurb}</p>
          <code>&lt;widget-clock anchor="${p.anchor}"&gt;</code> → <code>id="anchor-${p.anchor}"</code>
        </div>
      </section>`,
    ).join("");

    return `<style>${AnchorDemoPage.CSS}</style>
<div class="ad">
  <header class="ad-head">
    <h1>Anchor &amp; highlight</h1>
    <p>Click a link. The browser scrolls to the widget and <code>:target</code> highlights it —
    no JavaScript, works in every SPA mode.</p>
    <nav class="ad-jump" aria-label="Jump to widget">
      <span>Jump to:</span>${links}
    </nav>
  </header>
  ${panels}
  <footer class="ad-foot">
    <p>Each highlight is a plain <code>:target</code> rule in this page's CSS. The anchor stays in the
    URL, so a highlight is reload-safe and shareable.</p>
  </footer>
</div>`;
  }

  override renderMarkdown(): string {
    const links = AnchorDemoPage.PANELS.map(
      (p) => `[${p.title}](anchor-demo#anchor-${p.anchor})`,
    ).join(" · ");

    const panels = AnchorDemoPage.PANELS.map(
      (p) =>
        `## ${p.title} clock {#anchor-${p.anchor}}\n\n${p.blurb}\n\n\`\`\`widget:clock\n{"anchor":"${p.anchor}"}\n\`\`\``,
    ).join("\n\n");

    return `# Anchor & highlight

Click a link — the browser scrolls to the widget and \`:target\` highlights it.
No JavaScript, works in every SPA mode.

Jump to: ${links}

${panels}`;
  }

  private static readonly CSS = `
.ad { max-width: 52rem; margin: 0 auto; padding: 1rem 0 4rem; }
.ad-head h1 { margin: 0 0 .5rem; }
.ad-head p { color: var(--text-muted, #5b6472); margin: 0 0 1rem; }
.ad-jump {
  position: sticky; top: 0; z-index: 2;
  display: flex; flex-wrap: wrap; gap: .5rem; align-items: center;
  padding: .75rem 1rem; margin: 0 0 1rem;
  background: var(--surface, #fff);
  border: 1px solid var(--border, #e3e6ea); border-radius: .6rem;
  box-shadow: 0 1px 0 rgba(0,0,0,.03);
}
.ad-jump span { color: var(--text-muted, #5b6472); font-size: .85rem; }
.ad-jump a {
  padding: .3rem .7rem; border-radius: 999px; text-decoration: none;
  font-size: .85rem; font-weight: 600;
  color: var(--accent, #2b59ff);
  border: 1px solid color-mix(in srgb, var(--accent, #2b59ff) 35%, transparent);
}
.ad-jump a:hover { background: color-mix(in srgb, var(--accent, #2b59ff) 10%, transparent); }

.ad-panel {
  display: flex; gap: 1.25rem; align-items: center;
  min-height: 78vh;                 /* space panels out so the scroll is visible */
  padding: 1.5rem; margin: 1rem 0;
  border: 1px solid var(--border, #e3e6ea); border-radius: 1rem;
  transition: box-shadow .35s ease, border-color .35s ease, background .35s ease;
}
.ad-panel widget-clock {
  font-size: 2rem; font-variant-numeric: tabular-nums;
  padding: 1rem 1.25rem; border-radius: .75rem;
  background: var(--surface-alt, #f4f6f9);
  scroll-margin-block: 5rem;        /* clear the sticky jump bar on scroll-to */
}

.ad-panel-body h2 { margin: 0 0 .35rem; }
.ad-panel-body p { margin: 0 0 .6rem; color: var(--text-muted, #5b6472); }
.ad-panel-body code { font-size: .8rem; }

/* The whole feature — one native pseudo-class, styled by the app.
   The id lands on the widget host, so :target matches the widget;
   :has() lifts the highlight to the surrounding panel. */
.ad-panel:has(widget-clock:target) {
  border-color: var(--accent, #2b59ff);
  background: color-mix(in srgb, var(--accent, #2b59ff) 7%, transparent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #2b59ff) 30%, transparent);
}
.ad-panel widget-clock:target {
  outline: 2px solid var(--accent, #2b59ff); outline-offset: 3px;
}

.ad-foot { margin-top: 2rem; color: var(--text-muted, #5b6472); font-size: .9rem; }
`;
}

export default new AnchorDemoPage();
