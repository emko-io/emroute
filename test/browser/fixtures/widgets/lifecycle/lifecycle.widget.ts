/**
 * Lifecycle Widget — Test Fixture
 *
 * Instruments every ComponentElement lifecycle hook so the element's contract
 * can be asserted from the browser. It records nothing about its own logic —
 * only what the framework did to it, and when.
 *
 * Each observation is pushed to `globalThis.__lifecycle`, an append-only log
 * of `"<hook>:<instance>"` strings, so a test can assert both *that* a hook
 * fired and *how many times*.
 *
 * `instance` comes from a module-scope counter. Two elements reporting
 * different instance numbers proves per-element component instances; two
 * elements whose counters both read 1 would instead prove the module was
 * evaluated twice (see issues/pending/fetch-runtime-blob-module-imports).
 *
 * Used by routes/element-lifecycle.page.html.
 */

import { WidgetComponent } from "@emkodev/emroute";

interface LifecycleData {
  /** "server" when getData ran during SSR, "client" when it ran in the browser. */
  source: string;
}

interface LifecycleParams {
  count?: unknown;
  label?: unknown;
  myThing?: unknown;
}

let moduleSeq = 0;

function log(entry: string): void {
  const store = globalThis as unknown as { __lifecycle?: string[] };
  store.__lifecycle ??= [];
  store.__lifecycle.push(entry);
}

class LifecycleWidget extends WidgetComponent<LifecycleParams, LifecycleData> {
  override readonly name = "lifecycle";
  override readonly exposeSsrData = true;

  private readonly instance = ++moduleSeq;
  private getDataCalls = 0;
  private renderCalls = 0;
  private hydrateCalls = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  override getData(): Promise<LifecycleData> {
    this.getDataCalls++;
    log(`getData:${this.instance}`);
    return Promise.resolve({
      source: typeof document === "undefined" ? "server" : "client",
    });
  }

  override renderHTML({ data, params }: this["RenderArgs"]): string {
    this.renderCalls++;
    return `<pre class="log">${this.report(data, params)}</pre>`;
  }

  override renderMarkdown({ data, params }: this["RenderArgs"]): string {
    return this.report(data, params);
  }

  override hydrate({ data, params }: this["RenderArgs"]): void {
    // Teardown first: hydrate() runs again on every reload(), while destroy()
    // only fires on disconnect. Anything registered here must be released here.
    this.stop();

    this.hydrateCalls++;
    log(`hydrate:${this.instance}`);

    // A real resource, so a leaked one is observable rather than theoretical.
    this.timer = globalThis.setInterval(() => {}, 60_000);

    const node = this.element?.shadowRoot?.querySelector(".log");
    if (node) node.textContent = this.report(data, params);
  }

  override destroy(): void {
    this.stop();
    log(`destroy:${this.instance}`);
  }

  private stop(): void {
    if (this.timer !== undefined) {
      globalThis.clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private report(data: LifecycleData | null, params: unknown): string {
    const p = params as Record<string, unknown> | undefined;
    return JSON.stringify({
      instance: this.instance,
      moduleSeq,
      getData: this.getDataCalls,
      render: this.renderCalls,
      hydrate: this.hydrateCalls,
      source: data?.source ?? null,
      count: p?.count ?? null,
      countType: typeof p?.count,
      label: p?.label ?? null,
      labelType: typeof p?.label,
      myThing: p?.myThing ?? null,
      hasSsrParam: p ? "ssr" in p : false,
    });
  }
}

export const lifecycleWidget = new LifecycleWidget();
