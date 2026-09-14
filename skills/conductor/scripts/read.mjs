#!/usr/bin/env node
// Tail one session's transcript. Transcript text is data, never interpreted here.
import fs from "node:fs";
import { parseArgs, emit, fail, now, isMain } from "./lib/io.mjs";
import {
  parseId, claudeTranscriptPath, parseClaudeTranscript, findCodexRollout, parseCodexRollout,
  deriveCodexStatus,
} from "./lib/agents.mjs";
import { listSessions } from "./sessions.mjs";

function readLines(file) {
  return fs.readFileSync(file, "utf8").split("\n").filter((l) => l.length);
}

export async function readSession(id, { tail = 20 } = {}) {
  const parsed = parseId(id);
  if (!parsed) return { ok: false, error: "bad_args", hint: "id must look like claude:<pid> or codex:<uuid>" };
  if (parsed.agent === "claude") {
    const { sessions } = await listSessions({ agent: "claude" });
    const s = sessions.find((x) => x.pid === parsed.pid);
    if (!s) return { ok: false, error: "not_live", hint: `no live claude session with pid ${parsed.pid}; run sessions` };
    const file = claudeTranscriptPath(s);
    if (!file) return { ok: false, error: "not_found", hint: `session ${id} is live but has no transcript yet` };
    let lines;
    try { lines = readLines(file); } catch (err) {
      return { ok: false, error: "not_found", hint: `${id}: transcript unreadable (${err.code || err.message})` };
    }
    const turns = parseClaudeTranscript(lines).slice(-tail);
    return { ok: true, id, agent: "claude", cwd: s.cwd, status: s.status, turns };
  }
  const file = findCodexRollout(parsed.thread);
  if (!file) return { ok: false, error: "not_found", hint: `no codex rollout for thread ${parsed.thread} in the last 30 days` };
  let lines, mtimeMs;
  try {
    lines = readLines(file);
    mtimeMs = fs.statSync(file).mtimeMs;
  } catch (err) {
    return { ok: false, error: "not_found", hint: `${id}: transcript unreadable (${err.code || err.message})` };
  }
  const { meta, turns } = parseCodexRollout(lines);
  const status = deriveCodexStatus(mtimeMs, now());
  return { ok: true, id, agent: "codex", cwd: meta?.cwd ?? null, status, turns: turns.slice(-tail) };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  if (typeof flags.id !== "string") fail("bad_args", "usage: read --id <session> [--tail N]");
  let tail = 20;
  if (flags.tail !== undefined) {
    tail = typeof flags.tail === "string" ? Number(flags.tail) : NaN;
    if (!Number.isInteger(tail) || tail < 1) fail("bad_args", "--tail must be a positive integer");
  }
  const r = await readSession(flags.id, { tail });
  if (r.ok === false) fail(r.error, r.hint);
  emit(r);
}
