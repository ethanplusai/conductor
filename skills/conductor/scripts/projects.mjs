#!/usr/bin/env node
// Group live sessions by project directory.
import path from "node:path";
import { parseArgs, emit, isMain } from "./lib/io.mjs";
import { listSessions } from "./sessions.mjs";

export function buildProjects(sessions) {
  const map = new Map();
  for (const s of sessions) {
    if (!s.cwd) continue;
    const p = map.get(s.cwd) ?? { path: s.cwd, name: path.basename(s.cwd), agents: new Set(), sessions: [], lastActive: null };
    p.agents.add(s.agent);
    p.sessions.push(s.id);
    if (s.since && (!p.lastActive || s.since > p.lastActive)) p.lastActive = s.since;
    map.set(s.cwd, p);
  }
  return [...map.values()]
    .map((p) => ({ ...p, agents: [...p.agents].sort() }))
    .sort((a, b) => (b.lastActive ?? "").localeCompare(a.lastActive ?? ""));
}

export async function listProjects({ all = false } = {}) {
  const { sessions, warnings } = await listSessions({ agent: "all", all });
  return { ok: true, projects: buildProjects(sessions), warnings };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  emit(await listProjects({ all: flags.all === true }));
}
