import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SCRIPTS = path.join(REPO, "skills", "conductor", "scripts");

export function run(scriptPath, args = [], env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      // The seams are inert unless the suite opts in; callers can still override.
      env: { ...process.env, CONDUCTOR_TEST_SEAMS: "1", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => {
      let json = null;
      try { json = JSON.parse(stdout); } catch {}
      resolve({ json, stdout, stderr, code });
    });
  });
}

export function makeHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conductor-home-"));
  for (const p of [".claude/sessions", ".claude/projects", ".codex/sessions"]) {
    fs.mkdirSync(path.join(dir, p), { recursive: true });
  }
  return dir;
}

export function makeBin(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(file, 0o755);
}
