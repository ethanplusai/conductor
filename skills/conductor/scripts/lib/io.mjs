import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ERROR_CODES = Object.freeze([
  "not_found", "not_live", "agent_missing", "refused", "format_drift", "bad_args",
]);

export function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { positional.push(...argv.slice(i + 1)); break; }
    if (a.startsWith("--")) {
      const body = a.slice(2);
      const eq = body.indexOf("=");
      if (eq !== -1) { flags[body.slice(0, eq)] = body.slice(eq + 1); continue; }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) { flags[body] = next; i++; }
      else flags[body] = true;
    } else positional.push(a);
  }
  return { flags, positional };
}

export function emit(value) {
  process.stdout.write(JSON.stringify(value) + "\n");
}

export function fail(error, hint, extra = {}) {
  if (!ERROR_CODES.includes(error)) throw new Error(`unknown error code: ${error}`);
  emit({ ok: false, error, hint, ...extra });
  process.exit(0);
}

// Seams the test suite drives. They are inert on a real machine unless the
// suite opts in, so a stray env var can never change how conductor behaves.
export function testSeam(name) {
  return process.env.CONDUCTOR_TEST_SEAMS === "1" ? process.env[name] : undefined;
}

export function now() {
  const n = Number(process.env.CONDUCTOR_NOW);
  return Number.isFinite(n) && process.env.CONDUCTOR_NOW ? n : Date.now();
}

export function home() {
  return process.env.CONDUCTOR_HOME || os.homedir();
}

// True when this module is the script being executed. Both sides are resolved
// through symlinks: `npx skills` installs skills as symlinks into agent
// directories, so argv[1] is the link while import.meta.url is the real file.
export function isMain(importMetaUrl) {
  if (!process.argv[1]) return false;
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  return real(process.argv[1]) === real(fileURLToPath(importMetaUrl));
}
