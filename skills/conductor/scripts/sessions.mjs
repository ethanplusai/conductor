#!/usr/bin/env node
// List live coding-agent sessions on this machine. JSON only on stdout.
import path from "node:path";
import { parseArgs, emit, fail, now, isMain } from "./lib/io.mjs";
import {
  readRosterEntries, parseRoster, pidAlive, listCodexRollouts, readCodexMeta,
  deriveCodexStatus, makeId, selfPids, selfIds,
} from "./lib/agents.mjs";

const AGENTS = ["claude", "codex", "all"];

export async function listSessions({ agent = "all", all = false } = {}) {
  const t = now();
  const sessions = [];
  const warnings = [];
  const mineByPid = selfPids();
  const mineById = selfIds();
  if (agent === "claude" || agent === "all") {
    const r = parseRoster(readRosterEntries(), { now: t, alive: pidAlive });
    for (const s of r.sessions) s.self = mineByPid.has(s.pid) || mineById.has(s.id);
    sessions.push(...r.sessions);
    warnings.push(...r.warnings);
  }
  if (agent === "codex" || agent === "all") {
    const byThread = new Map();
    for (const { file, mtimeMs } of listCodexRollouts({ days: all ? 7 : 2 })) {
      const status = deriveCodexStatus(mtimeMs, t);
      if (status === "stale" && !all) continue;
      const meta = readCodexMeta(file);
      if (!meta) { warnings.push(`${path.basename(file)}: unreadable session_meta`); continue; }
      const prev = byThread.get(meta.thread);
      if (prev && prev.mtimeMs >= mtimeMs) continue;
      const id = makeId("codex", meta.thread);
      byThread.set(meta.thread, {
        agent: "codex", id, cwd: meta.cwd, status, self: mineById.has(id),
        since: new Date(mtimeMs).toISOString(), name: null, file, originator: meta.originator, mtimeMs,
      });
    }
    const codex = [...byThread.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const s of codex) { delete s.mtimeMs; sessions.push(s); }
  }
  return { sessions, warnings };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  const agent = flags.agent === undefined ? "all" : String(flags.agent);
  if (!AGENTS.includes(agent)) fail("bad_args", `--agent must be one of ${AGENTS.join(", ")}`);
  const r = await listSessions({ agent, all: flags.all === true });
  emit({ ok: true, ...r });
}
