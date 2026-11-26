import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { REPO_ROOT, WORK_DIR, run } from "./perf.util.ts";

const COMPAT_DIR = resolve(WORK_DIR, "compat");
const RUNTIMES: Record<string, string[]> = {
  bun: ["bun", "consumer.mjs"],
  node: ["node", "consumer.mjs"],
  deno: ["deno", "run", "-A", "consumer.mjs"],
};

export interface CompatResult {
  tarball: string;
  install: { code: number; ms: number };
  runtimes: Record<string, unknown>;
}

async function pack(): Promise<string> {
  const packDir = resolve(WORK_DIR, "pack");
  await rm(packDir, { recursive: true, force: true });
  await mkdir(packDir, { recursive: true });
  const result = await run(["npm", "pack", "--ignore-scripts", "--pack-destination", packDir]);
  if (result.code !== 0) throw new Error(`npm pack failed: ${result.stderr}`);
  const files = (await readdir(packDir)).filter((f) => f.endsWith(".tgz"));
  if (!files[0]) throw new Error("npm pack produced no tarball");
  return resolve(packDir, files[0]);
}

export async function measureCompat(): Promise<CompatResult> {
  const tarball = await pack();
  await rm(COMPAT_DIR, { recursive: true, force: true });
  await mkdir(COMPAT_DIR, { recursive: true });
  await cp(resolve(REPO_ROOT, "test/perf/compat/app"), resolve(COMPAT_DIR, "app"), {
    recursive: true,
  });
  await cp(
    resolve(REPO_ROOT, "test/perf/compat/consumer.mjs"),
    resolve(COMPAT_DIR, "consumer.mjs"),
  );
  await writeFile(
    resolve(COMPAT_DIR, "package.json"),
    JSON.stringify(
      {
        name: "emroute-compat",
        private: true,
        type: "module",
        dependencies: { "@emkodev/emroute": `file:${tarball}` },
      },
      null,
      2,
    ),
  );
  const install = await run(["npm", "install", "--no-audit", "--no-fund", "--ignore-scripts"], {
    cwd: COMPAT_DIR,
  });
  if (install.code !== 0) throw new Error(`npm install failed: ${install.stderr}`);

  const runtimes: Record<string, unknown> = {};
  for (const [name, cmd] of Object.entries(RUNTIMES)) {
    const result = await run(cmd, {
      cwd: COMPAT_DIR,
      env: { NODE_NO_WARNINGS: "1" },
      timeoutMs: 180_000,
    });
    const line = result.stdout.split("\n").find((l) => l.startsWith("@@REPORT@@"));
    runtimes[name] = line
      ? JSON.parse(line.slice("@@REPORT@@".length))
      : { error: `exit ${result.code}`, stderr: result.stderr.slice(-2000) };
  }
  return {
    tarball: tarball.split("/").pop() ?? tarball,
    install: { code: install.code, ms: install.ms },
    runtimes,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(await measureCompat(), null, 2));
  process.exit(0);
}
