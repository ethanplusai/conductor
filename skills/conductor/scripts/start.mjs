#!/usr/bin/env node
// Start a new session in a project directory. Claude: claude --bg. Codex: codex exec, detached.
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { parseArgs, emit, fail, now, home, isMain, testSeam } from "./lib/io.mjs";
import { readRosterEntries, parseRoster, pidAlive, listCodexRollouts, readCodexMeta, makeId } from "./lib/agents.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function onPath(bin) {
  const r = spawnSync(bin, ["--version"], { encoding: "utf8" });
  return !(r.error && r.error.code === "ENOENT");
}

function guardCwd(cwd) {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return { ok: false, error: "bad_args", hint: "--cwd must be an absolute path" };
  let real;
  try { real = fs.realpathSync(cwd); } catch { return { ok: false, error: "not_found", hint: `${cwd} does not exist` }; }
  if (!fs.statSync(real).isDirectory()) return { ok: false, error: "not_found", hint: `${cwd} is not a directory` };
  let h = home();
  try { h = fs.realpathSync(h); } catch {}
  if (real === "/" || real === h) return { ok: false, error: "refused", hint: "refusing to start a session in / or your home directory; pick a project" };
  return { ok: true, cwd: real };
}

async function startClaude(cwd, prompt, waitMs) {
  // "--" so a prompt that opens with a dash is a prompt, not a flag.
  const r = spawnSync("claude", ["--bg", "--", prompt], { cwd, encoding: "utf8" });
  const out = `${r.stdout || ""}\n${r.stderr || ""}`;
  const m = out.match(/backgrounded\s*[·:\-]?\s*([0-9a-f]{6,})/i);
  if (!m) return { ok: false, error: "format_drift", hint: `claude --bg output not recognized: ${out.trim().slice(0, 300)}` };
  const handle = m[1];
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const { sessions } = parseRoster(readRosterEntries(), { now: now(), alive: pidAlive });
    const s = sessions.find((x) => x.sessionId && x.sessionId.startsWith(handle) && x.cwd === cwd);
    if (s) return { ok: true, id: s.id, agent: "claude", cwd, pid: s.pid, handle };
    await sleep(250);
  }
  return { ok: true, id: null, agent: "claude", cwd, pid: null, handle, warnings: ["session started but did not appear in the roster within 15s"] };
}

async function startCodex(cwd, prompt, waitMs) {
  const before = new Set(listCodexRollouts({ days: 1 }).map((f) => readCodexMeta(f.file)?.thread).filter(Boolean));
  const t0 = now();
  const child = spawn("codex", ["exec", "--json", "--skip-git-repo-check", "-C", cwd, "--", prompt], { cwd, detached: true, stdio: "ignore" });
  // Detached and unreferenced: a spawn error must not become an unhandled throw.
  child.on("error", () => {});
  child.unref();
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    for (const { file, mtimeMs } of listCodexRollouts({ days: 1 })) {
      if (mtimeMs < t0 - 1000) continue;
      const meta = readCodexMeta(file);
      if (!meta || meta.cwd !== cwd || before.has(meta.thread)) continue;
      return { ok: true, id: makeId("codex", meta.thread), agent: "codex", cwd, pid: child.pid };
    }
    await sleep(250);
  }
  return { ok: true, id: null, agent: "codex", cwd, pid: child.pid, warnings: ["codex exec started but no rollout appeared within 15s"] };
}

export async function startSession({ cwd, prompt, agent = "claude", waitMs = Number(testSeam("CONDUCTOR_START_WAIT_MS")) || 15_000 }) {
  if (agent !== "claude" && agent !== "codex") return { ok: false, error: "bad_args", hint: "--agent must be claude or codex" };
  if (!String(prompt ?? "").trim()) return { ok: false, error: "bad_args", hint: "--prompt must not be empty" };
  const g = guardCwd(cwd);
  if (!g.ok) return g;
  if (!onPath(agent)) return { ok: false, error: "agent_missing", hint: `${agent} is not on PATH` };
  return agent === "claude" ? startClaude(g.cwd, prompt, waitMs) : startCodex(g.cwd, prompt, waitMs);
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  if (typeof flags.cwd !== "string" || typeof flags.prompt !== "string") fail("bad_args", "usage: start --cwd <dir> --prompt <text> [--agent claude|codex]");
  const r = await startSession({ cwd: flags.cwd, prompt: flags.prompt, agent: flags.agent === undefined ? "claude" : String(flags.agent) });
  if (r.ok === false) fail(r.error, r.hint);
  emit(r);
}
