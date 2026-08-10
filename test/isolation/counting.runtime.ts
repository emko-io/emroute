/**
 * Counting Runtime — operation counter at the Runtime boundary.
 *
 * `Runtime` is emroute's single I/O seam: `handle`, `query`, `command`,
 * `loadModule`, `transpile`. Wrapping it turns "is this fast" into a
 * deterministic assertion — "rendering /html/about performs N queries" —
 * that is identical on a laptop and a loaded CI runner, and that fails the
 * day a redundant manifest read reappears.
 *
 * Implemented as a Proxy rather than a subclass on purpose. A subclass would
 * have to re-implement `command()`'s manifest-merge behaviour and the
 * manifest-resolution helpers, and would drift from `Runtime`. The Proxy also
 * gives the semantics we actually want for free: calls the runtime makes to
 * *itself* (`walkDirectory` recursing through `this.query`) run with `this`
 * bound to the target, so they bypass the trap. Only calls crossing the
 * boundary from Pipeline / Emroute / Renderer are counted — which is exactly
 * the surface a remote Runtime pays network latency on.
 */

import type { Runtime } from "../../runtime/abstract.runtime.ts";

/** Runtime methods worth counting. */
export const COUNTED_OPS = ["handle", "query", "command", "loadModule", "transpile"] as const;

export type RuntimeOp = (typeof COUNTED_OPS)[number];

/** One boundary crossing. */
export interface RuntimeOpRecord {
  op: RuntimeOp;
  /** Path the operation targeted. `transpile` has no path — recorded as "<source>". */
  path: string;
}

export interface RuntimeCounter {
  /** Drop-in replacement for the wrapped runtime. */
  readonly runtime: Runtime;
  /** Every boundary crossing since the last `reset()`, in call order. */
  readonly log: readonly RuntimeOpRecord[];
  reset(): void;
  /** Number of calls to `op`, or of all ops when omitted. */
  count(op?: RuntimeOp): number;
  /** `path → call count` for `op` (all ops when omitted). */
  byPath(op?: RuntimeOp): Record<string, number>;
  /** Paths that were fetched more than once — the structural-waste signal. */
  repeats(op?: RuntimeOp): Record<string, number>;
  /** Compact `{ query: 7, loadModule: 2 }` summary, omitting zero counts. */
  summary(): Partial<Record<RuntimeOp, number>>;
}

/** Normalize the first argument of a Runtime method to a path string. */
function toPath(resource: unknown): string {
  if (typeof resource === "string") return resource;
  if (resource instanceof URL) return resource.pathname;
  if (resource instanceof Request) return new URL(resource.url).pathname;
  return String(resource);
}

/**
 * Wrap a Runtime so every boundary call is recorded.
 * The returned `runtime` behaves exactly like the original.
 */
export function countRuntime(inner: Runtime): RuntimeCounter {
  const log: RuntimeOpRecord[] = [];
  const counted = new Set<string>(COUNTED_OPS);

  const proxy = new Proxy(inner, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof prop !== "string" || !counted.has(prop) || typeof value !== "function") {
        return typeof value === "function" ? value.bind(target) : value;
      }
      const op = prop as RuntimeOp;
      return (...args: unknown[]) => {
        log.push({ op, path: op === "transpile" ? "<source>" : toPath(args[0]) });
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  }) as Runtime;

  const tally = (op?: RuntimeOp): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const record of log) {
      if (op && record.op !== op) continue;
      out[record.path] = (out[record.path] ?? 0) + 1;
    }
    return out;
  };

  return {
    runtime: proxy,
    log,
    reset() {
      log.length = 0;
    },
    count(op) {
      return op ? log.filter((r) => r.op === op).length : log.length;
    },
    byPath(op) {
      return tally(op);
    },
    repeats(op) {
      const out: Record<string, number> = {};
      for (const [path, n] of Object.entries(tally(op))) {
        if (n > 1) out[path] = n;
      }
      return out;
    },
    summary() {
      const out: Partial<Record<RuntimeOp, number>> = {};
      for (const op of COUNTED_OPS) {
        const n = log.filter((r) => r.op === op).length;
        if (n > 0) out[op] = n;
      }
      return out;
    },
  };
}
