import { PageComponent } from "@emkodev/emroute";

/** Test hooks the browser specs install on `window` to observe getData timing. */
const testHooks = globalThis as typeof globalThis & {
  __slow_data_entered?: (signal?: AbortSignal) => void;
  __slow_data_resolved?: boolean;
};

interface SlowData {
  value: string;
}

class SlowDataPage extends PageComponent<Record<string, string>, SlowData> {
  override readonly name = "slow-data";

  override async getData({ signal }: this["DataArgs"]) {
    // Signal the test that getData has been entered, passing the abort signal
    testHooks.__slow_data_entered?.(signal);

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => resolve(), 500);
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(signal.reason);
        },
        { once: true },
      );
    });

    testHooks.__slow_data_resolved = true;
    return { value: "slow-data-loaded" };
  }

  override renderHTML({ data }: this["RenderArgs"]) {
    if (!data) return "<p>Loading slow data...</p>";
    return `<h1>Slow Data</h1><p id="slow-result">${data.value}</p>`;
  }

  override renderMarkdown({ data }: this["RenderArgs"]) {
    if (!data) return "# Loading...";
    return `# Slow Data\n\n${data.value}`;
  }
}

export default new SlowDataPage();
