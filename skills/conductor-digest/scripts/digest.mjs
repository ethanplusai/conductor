#!/usr/bin/env node
// One grouped view across both agents: waiting on you, working, idle.
import path from "node:path";
import { parseArgs, emit, isMain } from "../../conductor/scripts/lib/io.mjs";
import { listSessions } from "../../conductor/scripts/sessions.mjs";
import { readSession } from "../../conductor/scripts/read.mjs";

const looksLikeQuestion = (turn) => !!turn && turn.role === "assistant" && (/\?\s*$/.test(turn.text) || /should i/i.test(turn.text));
const brief = (turn) => (turn ? String(turn.text).replace(/\s+/g, " ").slice(0, 200) : null);

export function buildDigest(sessions, lastTurns) {
  const out = { waiting: [], working: [], idle: [] };
  for (const s of sessions) {
    const last = lastTurns.get(s.id) ?? null;
    const row = { id: s.id, agent: s.agent, project: s.cwd ? path.basename(s.cwd) : null, cwd: s.cwd, status: s.status, since: s.since, last: brief(last) };
    if (s.agent === "claude") {
      if (s.status === "waiting") out.waiting.push(row);
      else if (s.status === "busy") out.working.push(row);
      else out.idle.push(row);
      continue;
    }
    if ((s.status === "active" || s.status === "recent") && looksLikeQuestion(last)) out.waiting.push({ ...row, heuristic: true });
    else if (s.status === "active") out.working.push(row);
    else out.idle.push(row);
  }
  return out;
}

export function renderMarkdown(d) {
  const section = (title, rows) => `## ${title}\n\n${rows.length ? rows.map((r) => `- **${r.project ?? "?"}** ${r.id} (${r.status}${r.heuristic ? ", heuristic" : ""}): ${r.last ?? "(no turns yet)"}`).join("\n") : "_none_"}\n`;
  return [section("Waiting on you", d.waiting), section("Working", d.working), section("Idle", d.idle)].join("\n");
}

export async function digest({ md = false } = {}) {
  const { sessions, warnings } = await listSessions({ agent: "all" });
  const lastTurns = new Map();
  for (const s of sessions) {
    const r = await readSession(s.id, { tail: 1 });
    lastTurns.set(s.id, r.ok && r.turns.length ? r.turns[r.turns.length - 1] : null);
  }
  const d = buildDigest(sessions, lastTurns);
  return md ? { ok: true, markdown: renderMarkdown(d), warnings } : { ok: true, ...d, warnings };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  emit(await digest({ md: flags.md === true }));
}
