#!/usr/bin/env node
// Stop one session. Claude: SIGTERM, never SIGKILL. Codex: unsupported, say so.
import { parseArgs, emit, fail, isMain } from "./lib/io.mjs";
import { parseId, isSelf } from "./lib/agents.mjs";
import { listSessions } from "./sessions.mjs";

export async function stopSession(id) {
  const parsed = parseId(id);
  if (!parsed) return { ok: false, error: "bad_args", hint: "id must look like claude:<pid> or codex:<uuid>" };
  if (isSelf(parsed)) return { ok: false, error: "refused", hint: "that is you" };
  if (parsed.agent === "codex") {
    return { ok: true, id, stopped: false, supported: false, reason: "codex has no external stop; use its TUI" };
  }
  const { sessions } = await listSessions({ agent: "claude" });
  if (!sessions.some((s) => s.pid === parsed.pid)) return { ok: false, error: "not_live", hint: `no live claude session with pid ${parsed.pid}` };
  try {
    process.kill(parsed.pid, "SIGTERM");
  } catch (e) {
    if (e.code === "ESRCH") return { ok: false, error: "not_live", hint: `pid ${parsed.pid} exited before SIGTERM` };
    return { ok: true, id, stopped: false, supported: true, reason: "permission denied" };
  }
  return { ok: true, id, stopped: true, supported: true };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  if (typeof flags.id !== "string") fail("bad_args", "usage: stop --id <session>");
  const r = await stopSession(flags.id);
  if (r.ok === false) fail(r.error, r.hint);
  emit(r);
}
