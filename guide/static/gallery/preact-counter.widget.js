import { WidgetComponent } from "@emkodev/emroute";
class PreactCounterWidget extends WidgetComponent {
  name = "preact-counter";
  renderHTML({ params }) {
    const start = Number(params.start ?? 0);
    const label = params.label ?? "clicks";
    return `<div class="mount">
      <button type="button" disabled>
        <span class="count">${start}</span>
        <span class="label">${label}</span>
      </button>
      <small class="note">SSR placeholder \u2014 Preact takes over on hydrate</small>
    </div>`;
  }
  renderMarkdown({ params }) {
    const start = Number(params.start ?? 0);
    const label = params.label ?? "clicks";
    return `*Interactive Preact counter starting at ${start} ${label}*`;
  }
  async hydrate({ params }) {
    const [{ h, render }, { useState }] = await Promise.all([
      import("preact"),
      import("preact/hooks")
    ]);
    const start = Number(params.start ?? 0);
    const label = params.label ?? "clicks";
    const Counter = () => {
      const [n, setN] = useState(start);
      return h(
        "button",
        { type: "button", onClick: () => setN(n + 1) },
        h("span", { className: "count" }, n),
        " ",
        h("span", { className: "label" }, label)
      );
    };
    const mount = this.element?.shadowRoot?.querySelector(".mount");
    if (mount) {
      mount.innerHTML = "";
      render(h(Counter, null), mount);
    }
  }
}
var stdin_default = new PreactCounterWidget();
export {
  stdin_default as default
};

export const __files = {
  css: `:host {
  display: inline-block;
}

.mount {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.4rem;
}

button {
  font-family: inherit;
  font-size: 0.95rem;
  font-weight: 600;
  background: var(--brand, #4a6cf7);
  color: #fff;
  border: none;
  padding: 0.6rem 1rem;
  border-radius: 8px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  transition:
    transform 0.15s,
    background 0.2s;
}

button:hover:not(:disabled) {
  transform: translateY(-1px);
  background: var(--brand-light, #6b88ff);
}

button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.count {
  font-variant-numeric: tabular-nums;
  font-weight: 800;
  font-size: 1.05rem;
}

.label {
  font-weight: 500;
  opacity: 0.92;
}

.note {
  font-size: 0.75rem;
  color: rgba(255, 255, 255, 0.5);
  font-style: italic;
}
`
};
