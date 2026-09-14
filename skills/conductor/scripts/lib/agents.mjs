// The ONLY file that knows Claude Code from Codex. Every path, protocol,
// encoding and liveness rule lives here. Verified against the versions below.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { home, now, testSeam } from "./io.mjs";

export const VERIFIED = Object.freeze({ claudeCode: "2.1.270", codexCli: "0.154.0", date: "2026-09-13" });
export const CLAUDE_STATUSES = Object.freeze(["busy", "idle", "waiting"]);
export const CODEX_ACTIVE_MS = 60_000;
export const CODEX_RECENT_MS = 600_000;
export const TEXT_CAP = 4096;

// ---------- ids ----------
export function parseId(id) {
  if (typeof id !== "string") return null;
  const m = id.match(/^(claude|codex):(.+)$/);
  if (!m) return null;
  if (m[1] === "claude") {
    const pid = Number(m[2]);
    return Number.isInteger(pid) && pid > 0 ? { agent: "claude", pid } : null;
  }
  return /^[0-9a-f-]{8,}$/i.test(m[2]) ? { agent: "codex", thread: m[2] } : null;
}
export const makeId = (agent, key) => `${agent}:${key}`;

// ---------- who am I ----------
// Inside a Claude session the env carries CLAUDE_PID; inside a Codex session it
// carries CODEX_THREAD_ID (and CODEX_SESSION_ID with the same value).
export function selfIds() {
  const set = new Set();
  const pid = Number(process.env.CLAUDE_PID);
  if (Number.isInteger(pid) && pid > 0) set.add(makeId("claude", pid));
  const thread = process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID;
  if (typeof thread === "string" && thread.trim()) set.add(makeId("codex", thread.trim()));
  return set;
}

// The pid chain above this process: whichever agent launched us is in it.
let pidChain = null;
export function selfPids() {
  const seam = testSeam("CONDUCTOR_SELF_PIDS");
  if (seam) return new Set(String(seam).split(",").map(Number).filter(Number.isInteger));
  if (pidChain) return new Set(pidChain);
  const set = new Set();
  const envPid = Number(process.env.CLAUDE_PID);
  if (Number.isInteger(envPid) && envPid > 0) set.add(envPid);
  let pid = process.pid;
  for (let i = 0; i < 8 && pid > 1; i++) {
    set.add(pid);
    const r = spawnSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" });
    const next = Number((r.stdout || "").trim());
    if (!Number.isInteger(next) || next <= 1) break;
    pid = next;
  }
  pidChain = set;
  return new Set(set);
}

// True when this id is the session asking. Never send to it, never stop it.
export function isSelf(parsed) {
  if (!parsed) return false;
  if (parsed.agent === "claude") return selfPids().has(parsed.pid) || selfIds().has(makeId("claude", parsed.pid));
  return selfIds().has(makeId("codex", parsed.thread));
}

// ---------- text ----------
export function capText(text) {
  const s = String(text ?? "");
  return s.length > TEXT_CAP ? s.slice(0, TEXT_CAP) + "…[truncated]" : s;
}
// Harness-injected turns look like a tag: <system-reminder>, <command-name>,
// <environment_context>, <skills_instructions>. They are not the person talking.
export const isHarnessNoise = (text) => /^\s*<[a-z_][a-z0-9_-]*[\s>/]/i.test(String(text ?? ""));

// ---------- Claude Code: roster ----------
export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === "EPERM"; }
}

export function claudeRoots() {
  const h = home();
  let names = [];
  try { names = fs.readdirSync(h); } catch { return []; }
  return names
    .filter((n) => n.startsWith(".claude"))
    .map((n) => path.join(h, n))
    .filter((d) => { try { return fs.statSync(path.join(d, "sessions")).isDirectory(); } catch { return false; } });
}

export function readRosterEntries() {
  const out = [];
  for (const root of claudeRoots()) {
    const dir = path.join(root, "sessions");
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { continue; }
    for (const f of files) {
      const file = path.join(dir, f);
      let json = null;
      try { json = JSON.parse(fs.readFileSync(file, "utf8")); } catch { json = null; }
      out.push({ file, root, json });
    }
  }
  return out;
}

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

export function parseRoster(entries, { now: nowMs, alive = pidAlive } = {}) {
  const sessions = [];
  const warnings = [];
  for (const { file, root, json } of entries) {
    const base = path.basename(file);
    if (!json || typeof json !== "object") { warnings.push(`${base}: unreadable roster entry`); continue; }
    const pid = Number(json.pid);
    if (!Number.isInteger(pid)) { warnings.push(`${base}: missing pid`); continue; }
    if (!alive(pid)) continue;
    let status = json.status;
    if (!CLAUDE_STATUSES.includes(status)) {
      status = "unknown";
      warnings.push(`${base}: missing status (claude ${json.version ?? "?"})`);
    }
    sessions.push({
      agent: "claude",
      id: makeId("claude", pid),
      pid,
      cwd: json.cwd ?? null,
      status,
      since: iso(json.statusUpdatedAt ?? json.updatedAt ?? json.startedAt),
      name: json.name ?? null,
      root,
      sessionId: json.sessionId ?? null,
      socket: json.messagingSocketPath ?? null,
      kind: json.kind ?? null,
    });
  }
  sessions.sort((a, b) => a.pid - b.pid);
  return { sessions, warnings };
}

// ---------- Claude Code: transcripts ----------
export const encodeClaudeProjectDir = (cwd) => String(cwd).replaceAll("/", "-");

export function claudeTranscriptPath(session) {
  if (!session.sessionId) return null;
  const projects = path.join(session.root, "projects");
  const guess = path.join(projects, encodeClaudeProjectDir(session.cwd ?? ""), `${session.sessionId}.jsonl`);
  if (fs.existsSync(guess)) return guess;
  let dirs = [];
  try { dirs = fs.readdirSync(projects); } catch { return null; }
  for (const d of dirs) {
    const p = path.join(projects, d, `${session.sessionId}.jsonl`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function parseClaudeTranscript(lines) {
  const turns = [];
  for (const line of lines) {
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    if (!rec || (rec.type !== "user" && rec.type !== "assistant")) continue;
    const content = rec.message?.content;
    const ts = typeof rec.timestamp === "string" ? rec.timestamp : null;
    if (rec.type === "user") {
      let text;
      if (typeof content === "string") text = content;
      else if (Array.isArray(content)) text = content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
      else continue;
      if (!text.trim() || isHarnessNoise(text)) continue;
      turns.push({ role: "user", text: capText(text), ts });
      continue;
    }
    if (!Array.isArray(content)) continue;
    const parts = [];
    const tools = [];
    for (const b of content) {
      if (b?.type === "text" && typeof b.text === "string" && b.text.trim()) parts.push(b.text);
      else if (b?.type === "tool_use" && b.name) tools.push(b.name);
    }
    if (tools.length) parts.push(`[tool_use: ${tools.join(", ")}]`);
    if (parts.length) turns.push({ role: "assistant", text: capText(parts.join("\n")), ts });
  }
  return turns;
}

// ---------- Claude Code: messaging ----------
export const socketPayload = (text) => JSON.stringify({ message: { content: String(text), role: "user" }, type: "user" }) + "\n";

// ---------- Codex: rollouts ----------
export const codexHome = () => process.env.CODEX_HOME || path.join(home(), ".codex");
export const codexSessionsDir = () => path.join(codexHome(), "sessions");

export function deriveCodexStatus(mtimeMs, nowMs) {
  const age = nowMs - mtimeMs;
  if (age < CODEX_ACTIVE_MS) return "active";
  if (age < CODEX_RECENT_MS) return "recent";
  return "stale";
}

function dayDirs(days) {
  const out = [];
  const t = now();
  for (let i = 0; i < days; i++) {
    const d = new Date(t - i * 86_400_000);
    const y = String(d.getUTCFullYear()), m = String(d.getUTCMonth() + 1).padStart(2, "0"), day = String(d.getUTCDate()).padStart(2, "0");
    out.push(path.join(codexSessionsDir(), y, m, day));
    // Local-date directories can differ from UTC near midnight; include both.
    const ly = String(d.getFullYear()), lm = String(d.getMonth() + 1).padStart(2, "0"), ld = String(d.getDate()).padStart(2, "0");
    out.push(path.join(codexSessionsDir(), ly, lm, ld));
  }
  return [...new Set(out)];
}

export function listCodexRollouts({ days = 2 } = {}) {
  const out = [];
  for (const dir of dayDirs(days)) {
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!f.startsWith("rollout-") || !f.endsWith(".jsonl")) continue;
      const file = path.join(dir, f);
      try { out.push({ file, mtimeMs: fs.statSync(file).mtimeMs }); } catch {}
    }
  }
  return out;
}

// Real session_meta lines embed base_instructions and run past 20 KB, so read
// forward until the first newline instead of trusting one fixed-size buffer.
export const META_CHUNK = 65_536;
export const META_MAX = 1_048_576;

export function readCodexMeta(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const chunks = [];
    let read = 0;
    while (read < META_MAX) {
      const buf = Buffer.alloc(Math.min(META_CHUNK, META_MAX - read));
      const n = fs.readSync(fd, buf, 0, buf.length, read);
      if (n === 0) break;
      read += n;
      const seen = buf.subarray(0, n);
      const nl = seen.indexOf(0x0a);
      if (nl !== -1) {
        chunks.push(seen.subarray(0, nl));
        return parseCodexRollout([Buffer.concat(chunks).toString("utf8")]).meta;
      }
      chunks.push(seen);
    }
    // No newline inside the cap: either a truncated giant line, or a one-line file.
    if (read >= META_MAX) return null;
    return parseCodexRollout([Buffer.concat(chunks).toString("utf8")]).meta;
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

export function parseCodexRollout(lines) {
  let meta = null;
  const turns = [];
  for (const line of lines) {
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    if (!rec || typeof rec !== "object") continue;
    const p = rec.payload ?? {};
    if (rec.type === "session_meta") {
      const thread = p.id ?? p.session_id ?? null;
      if (thread) meta = { thread, cwd: p.cwd ?? null, originator: p.originator ?? null, cliVersion: p.cli_version ?? null };
      continue;
    }
    if (rec.type !== "response_item" || p.type !== "message") continue;
    if (p.role !== "user" && p.role !== "assistant") continue;
    const text = (Array.isArray(p.content) ? p.content : [])
      .filter((b) => (b?.type === "input_text" || b?.type === "output_text") && typeof b.text === "string")
      .map((b) => b.text).join("\n");
    if (!text.trim()) continue;
    if (p.role === "user" && isHarnessNoise(text)) continue;
    turns.push({ role: p.role, text: capText(text), ts: typeof rec.timestamp === "string" ? rec.timestamp : null });
  }
  return { meta, turns };
}

export function findCodexRollout(thread, { days = 30 } = {}) {
  for (const { file } of listCodexRollouts({ days })) {
    if (path.basename(file).includes(thread)) return file;
  }
  return null;
}
