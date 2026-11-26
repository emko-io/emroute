import { readFile, readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { REPO_ROOT, hash } from "./perf.util.ts";

export interface BundleResult {
  file: string;
  raw: number;
  gzip: number;
  brotli: number;
  sha: string;
  hasSourceMapComment: boolean;
  sourceMap: number | null;
  exports: string[];
  dist: { files: number; jsBytes: number };
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

export async function measureBundle(): Promise<BundleResult> {
  const file = resolve(REPO_ROOT, "dist/emroute.js");
  const bytes = new Uint8Array(await readFile(file));
  const text = new TextDecoder().decode(bytes);
  let sourceMap: number | null = null;
  try {
    sourceMap = (await stat(`${file}.map`)).size;
  } catch {
    sourceMap = null;
  }
  const mod = await import(`${file}?t=${Date.now()}`);
  const files = (await walk(resolve(REPO_ROOT, "dist"))).filter((f) => f.endsWith(".js"));
  let jsBytes = 0;
  for (const f of files) jsBytes += (await stat(f)).size;

  return {
    file: "dist/emroute.js",
    raw: bytes.length,
    gzip: gzipSync(bytes, { level: 9 }).length,
    brotli: brotliCompressSync(bytes, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length,
    sha: hash(bytes),
    hasSourceMapComment: /\/\/# sourceMappingURL=/.test(text),
    sourceMap,
    exports: Object.keys(mod).sort(),
    dist: { files: files.length, jsBytes },
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(await measureBundle(), null, 2));
  process.exit(0);
}
