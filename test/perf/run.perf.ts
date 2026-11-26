import { resolve } from "node:path";
import { measureBrowser } from "./browser.perf.ts";
import { measureBundle } from "./bundle.perf.ts";
import { measureCompat } from "./compat.perf.ts";
import { RESULTS_DIR, git, run, writeJson } from "./perf.util.ts";
import { measureServer } from "./server.perf.ts";
import { runSuites } from "./suite.perf.ts";

const label = process.argv[2];
if (!label) {
  console.error("usage: bun test/perf/run.perf.ts <label> [--skip=suites,browser,compat]");
  process.exit(2);
}
const skip = new Set(
  (process.argv.find((a) => a.startsWith("--skip="))?.slice(7) ?? "").split(",").filter(Boolean),
);

const build = await run(["bun", "run", "build"]);
if (build.code !== 0) {
  console.error(build.stderr);
  process.exit(1);
}

const result: Record<string, unknown> = {
  label,
  date: new Date().toISOString(),
  branch: await git("rev-parse", "--abbrev-ref", "HEAD"),
  commit: await git("rev-parse", "--short", "HEAD"),
  dirty:
    (await git("status", "--porcelain", "--", "core", "src", "server", "runtime", "scripts")) !==
    "",
  env: { bun: Bun.version, platform: process.platform, arch: process.arch },
};

console.error("bundle…");
result.bundle = await measureBundle();
console.error("server…");
result.server = await measureServer();
if (!skip.has("browser")) {
  console.error("browser…");
  result.browser = await measureBrowser();
}
if (!skip.has("compat")) {
  console.error("compat…");
  result.compat = await measureCompat();
}
if (!skip.has("suites")) {
  console.error("suites…");
  result.suites = await runSuites();
}

const file = resolve(RESULTS_DIR, `${label}.json`);
await writeJson(file, result);
console.error(`wrote ${file}`);
process.exit(0);
