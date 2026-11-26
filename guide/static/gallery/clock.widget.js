import { WidgetComponent } from "@emkodev/emroute";
class ClockWidget extends WidgetComponent {
  name = "clock";
  timer;
  getData() {
    return Promise.resolve({ iso: (/* @__PURE__ */ new Date()).toISOString() });
  }
  renderHTML({ data }) {
    if (!data) return "<time>--:--:--</time>";
    return `<time datetime="${data.iso}">${formatTime(data.iso)}</time>`;
  }
  renderMarkdown({ data }) {
    if (!data) return "`--:--:--`";
    return `\`${formatTime(data.iso)}\``;
  }
  hydrate() {
    this.stop();
    const el = this.element?.shadowRoot?.querySelector("time");
    if (!el) return;
    this.timer = globalThis.setInterval(() => {
      const now = /* @__PURE__ */ new Date();
      el.textContent = formatTime(now.toISOString());
      el.setAttribute("datetime", now.toISOString());
    }, 1e3);
  }
  destroy() {
    this.stop();
  }
  stop() {
    if (this.timer !== void 0) {
      globalThis.clearInterval(this.timer);
      this.timer = void 0;
    }
  }
}
function formatTime(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
var stdin_default = new ClockWidget();
export {
  stdin_default as default
};

export const __files = {
  css: `:host {
  display: inline-flex;
  align-items: baseline;
  font-family: ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
}

time {
  font-size: 2rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--brand, #4a6cf7);
  text-shadow: 0 0 18px rgba(74, 108, 247, 0.35);
}

@media (prefers-color-scheme: dark) {
  time {
    color: var(--brand-light, #6b88ff);
  }
}
`
};
