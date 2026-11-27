import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PERF_DIR, RESULTS_DIR } from "./perf.util.ts";

type Json = any;

const [aLabel, bLabel] = process.argv.slice(2);
if (!aLabel || !bLabel) {
  console.error("usage: bun test/perf/compare.perf.ts <baseline> <candidate>");
  process.exit(2);
}

const load = async (label: string): Promise<Json> =>
  JSON.parse(await readFile(resolve(RESULTS_DIR, `${label}.json`), "utf-8"));
const A = await load(aLabel);
const B = await load(bLabel);

const lines: string[] = [];
const behaviour: string[] = [];
const out = (s = "") => lines.push(s);

function delta(a: number | null | undefined, b: number | null | undefined, unit = ""): string {
  if (a == null || b == null) return `${a ?? "–"} → ${b ?? "–"}`;
  if (a === b) return `${b}${unit}`;
  const d = b - a;
  const pct = a !== 0 ? ` (${d > 0 ? "+" : ""}${Math.round((d / a) * 100)}%)` : "";
  return `${a} → **${b}**${unit}${pct}`;
}

function sum(items: Json[], pick: (x: Json) => number | undefined): number {
  return items.reduce((n, x) => n + (pick(x) ?? 0), 0);
}

out(`# ${aLabel} → ${bLabel}`);
out();
out(`| | ${aLabel} | ${bLabel} |`);
out("|---|---|---|");
out(
  `| branch | ${A.branch}@${A.commit}${A.dirty ? "+dirty" : ""} | ${B.branch}@${B.commit}${B.dirty ? "+dirty" : ""} |`,
);
out(`| date | ${A.date} | ${B.date} |`);
out();

out("## Bundle (`dist/emroute.js`)");
out();
out("| metric | value |");
out("|---|---|");
for (const k of ["raw", "gzip", "brotli"])
  out(`| ${k} | ${delta(A.bundle[k], B.bundle[k], " B")} |`);
out(`| source map | ${delta(A.bundle.sourceMap, B.bundle.sourceMap, " B")} |`);
const expA = new Set<string>(A.bundle.exports);
const expB = new Set<string>(B.bundle.exports);
const removed = [...expA].filter((e) => !expB.has(e));
const added = [...expB].filter((e) => !expA.has(e));
out(
  `| exports | ${expB.size}${removed.length ? ` removed: ${removed.join(", ")}` : ""}${added.length ? ` added: ${added.join(", ")}` : ""} |`,
);
if (removed.length) behaviour.push(`bundle exports removed: ${removed.join(", ")}`);
out();

out("## Server (in-process, BunFsRuntime)");
out();
out("| mode | Runtime queries | manifest queries | loadModule | median ms (sum) |");
out("|---|---|---|---|---|");
for (const mode of Object.keys(A.server)) {
  const a = A.server[mode].cases;
  const b = B.server[mode]?.cases ?? [];
  out(
    `| ${mode} | ${delta(
      sum(a, (c) => c.ops.query),
      sum(b, (c) => c.ops.query),
    )} | ${delta(
      sum(a, (c) => c.manifestQueries),
      sum(b, (c) => c.manifestQueries),
    )} | ${delta(
      sum(a, (c) => c.ops.loadModule),
      sum(b, (c) => c.ops.loadModule),
    )} | ${delta(Math.round(sum(a, (c) => c.timeMs.median) * 100) / 100, Math.round(sum(b, (c) => c.timeMs.median) * 100) / 100)} |`,
  );
  for (const ca of a) {
    const cb = b.find((x: Json) => x.url === ca.url);
    if (!cb) {
      behaviour.push(`server ${mode} ${ca.url}: missing in candidate`);
      continue;
    }
    if (ca.status !== cb.status)
      behaviour.push(`server ${mode} ${ca.url}: status ${ca.status} → ${cb.status}`);
    if (ca.location !== cb.location)
      behaviour.push(`server ${mode} ${ca.url}: location ${ca.location} → ${cb.location}`);
    if (ca.contentType !== cb.contentType)
      behaviour.push(
        `server ${mode} ${ca.url}: content-type ${ca.contentType} → ${cb.contentType}`,
      );
    if (ca.normalizedHash !== cb.normalizedHash)
      behaviour.push(`server ${mode} ${ca.url}: body changed (${ca.bytes} → ${cb.bytes} B)`);
  }
}
out();

if (A.browser && B.browser) {
  out("## Browser (Chromium)");
  out();
  out(
    "Requests are counted with the HTTP cache on and no added latency. Times are the median of 3 runs with 50 ms added to every request.",
  );
  out();
  out("| mode | kind | requests | manifest | module | blob | settled ms (sum) |");
  out("|---|---|---|---|---|---|---|");
  for (const mode of Object.keys(A.browser)) {
    for (const kind of ["cold", "nav"] as const) {
      const a = A.browser[mode][kind];
      const b = B.browser[mode]?.[kind] ?? [];
      if (!a.length) continue;
      out(
        `| ${mode} | ${kind} | ${delta(
          sum(a, (c) => c.totalRequests),
          sum(b, (c) => c.totalRequests),
        )} | ${delta(
          sum(a, (c) => c.requests.manifest),
          sum(b, (c) => c.requests.manifest),
        )} | ${delta(
          sum(a, (c) => c.requests.module),
          sum(b, (c) => c.requests.module),
        )} | ${delta(
          sum(a, (c) => c.requests.blob),
          sum(b, (c) => c.requests.blob),
        )} | ${delta(Math.round(sum(a, (c) => c.settledMs?.median)), Math.round(sum(b, (c) => c.settledMs?.median)))} |`,
      );
      for (const ca of a) {
        const cb = b.find((x: Json) => x.url === ca.url);
        if (!cb) {
          behaviour.push(`browser ${mode} ${kind} ${ca.url}: missing in candidate`);
          continue;
        }
        const sa = ca.snapshot;
        const sb = cb.snapshot;
        if (ca.status !== cb.status)
          behaviour.push(`browser ${mode} ${kind} ${ca.url}: status ${ca.status} → ${cb.status}`);
        if (sa.textHash !== sb.textHash)
          behaviour.push(
            `browser ${mode} ${kind} ${ca.url}: rendered text changed (${sa.textLength} → ${sb.textLength} chars)`,
          );
        if (sa.widgetsDefined !== sb.widgetsDefined || sa.widgets !== sb.widgets)
          behaviour.push(
            `browser ${mode} ${kind} ${ca.url}: widgets ${sa.widgetsDefined}/${sa.widgets} → ${sb.widgetsDefined}/${sb.widgets}`,
          );
        if (sa.ssrLeft !== sb.ssrLeft)
          behaviour.push(
            `browser ${mode} ${kind} ${ca.url}: ssr attrs left ${sa.ssrLeft} → ${sb.ssrLeft}`,
          );
        const errA = [...sa.consoleErrors, ...sa.pageErrors].join(" | ");
        const errB = [...sb.consoleErrors, ...sb.pageErrors].join(" | ");
        if (errA !== errB)
          behaviour.push(`browser ${mode} ${kind} ${ca.url}: errors [${errA}] → [${errB}]`);
      }
    }
  }
  out();
}

if (A.compat && B.compat) {
  out("## Cross-runtime consumer (npm tarball)");
  out();
  out("| runtime | mode | build | /html/items/7 median ms |");
  out("|---|---|---|---|");
  for (const rt of Object.keys(A.compat.runtimes)) {
    const ra = A.compat.runtimes[rt];
    const rb = B.compat.runtimes[rt] ?? {};
    for (const [sub, ea] of Object.entries<Json>(ra.surface?.entries ?? {})) {
      const eb = rb.surface?.entries?.[sub];
      if (!eb) behaviour.push(`compat ${rt} import ${sub}: missing`);
      else if (ea.ok !== eb.ok)
        behaviour.push(
          `compat ${rt} import ${sub}: ${ea.ok ? "ok" : ea.error} → ${eb.ok ? "ok" : eb.error}`,
        );
      else if (ea.ok && ea.exports.join() !== eb.exports.join())
        behaviour.push(`compat ${rt} import ${sub}: exports changed`);
    }
    for (const mode of Object.keys(ra.modes ?? {})) {
      const ma = ra.modes[mode];
      const mb = rb.modes?.[mode] ?? {};
      const short = (s: string | null | undefined) =>
        (s ?? "–").replace(/\/Users\/\S+/g, "…").slice(0, 60);
      out(
        `| ${rt} | ${mode} | ${short(ma.build) === short(mb.build) ? short(mb.build) : `${short(ma.build)} → **${short(mb.build)}**`} | ${delta(ma.timing?.medianMs, mb.timing?.medianMs)} |`,
      );
      if (short(ma.build) !== short(mb.build))
        behaviour.push(`compat ${rt} ${mode}: build ${short(ma.build)} → ${short(mb.build)}`);
      for (const [url, xa] of Object.entries<Json>(ma.responses ?? {})) {
        const xb = mb.responses?.[url];
        if (!xb) behaviour.push(`compat ${rt} ${mode} ${url}: missing`);
        else if (xa.status !== xb.status)
          behaviour.push(`compat ${rt} ${mode} ${url}: status ${xa.status} → ${xb.status}`);
        else if (xa.hash !== xb.hash)
          behaviour.push(`compat ${rt} ${mode} ${url}: body changed (${xa.bytes} → ${xb.bytes} B)`);
      }
    }
  }
  out();
}

if (A.suites && B.suites) {
  out("## Test suites");
  out();
  out("| suite | pass | fail | new failures | fixed |");
  out("|---|---|---|---|---|");
  for (const name of Object.keys(A.suites)) {
    const sa = A.suites[name];
    const sb = B.suites[name] ?? {};
    const fa = new Set<string>(sa.failures ?? []);
    const fb = new Set<string>(sb.failures ?? []);
    const fresh = [...fb].filter((f) => !fa.has(f));
    const fixed = [...fa].filter((f) => !fb.has(f));
    const codeNote = sa.code !== sb.code ? ` (exit ${sa.code} → ${sb.code})` : "";
    out(
      `| ${name}${codeNote} | ${delta(sa.pass, sb.pass)} | ${delta(sa.fail, sb.fail)} | ${fresh.join("; ") || "–"} | ${fixed.join("; ") || "–"} |`,
    );
    for (const f of fresh) behaviour.push(`suite ${name}: new failure: ${f}`);
    if (sa.code === 0 && sb.code !== 0)
      behaviour.push(`suite ${name}: exit ${sa.code} → ${sb.code}`);
  }
  out();
}

out(`## Behaviour changes (${behaviour.length})`);
out();
if (!behaviour.length)
  out(
    "None. Every recorded status, body hash, rendered snapshot, import surface and suite result matches.",
  );
for (const b of behaviour) out(`- ${b}`);

const report = lines.join("\n");
const file = resolve(PERF_DIR, "reports", `${aLabel}--${bLabel}.md`);
await Bun.write(file, `${report}\n`);
console.log(report);
console.error(`\nwrote ${file}`);
process.exit(0);
