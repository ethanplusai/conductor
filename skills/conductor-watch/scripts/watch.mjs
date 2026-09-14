#!/usr/bin/env node
// Send (optionally), then wait for the target to reply. Imports the core; copies nothing.
import fs from "node:fs";
import { parseArgs, emit, fail, isMain, testSeam } from "../../conductor/scripts/lib/io.mjs";
import { parseId, findCodexRollout } from "../../conductor/scripts/lib/agents.mjs";
import { listSessions } from "../../conductor/scripts/sessions.mjs";
import { readSession } from "../../conductor/scripts/read.mjs";
import { sendMessage } from "../../conductor/scripts/send.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const turnsOf = async (id) => {
  const r = await readSession(id, { tail: Number.MAX_SAFE_INTEGER });
  return r.ok ? { turns: r.turns, error: null } : { turns: null, error: r.error };
};
// A reply is a new assistant turn. The target's harness persists the message we
// sent as a user turn in its own transcript, and that echo is not an answer.
const repliesAfter = (turns, baseline) => (turns ? turns.slice(baseline) : []).filter((t) => t.role === "assistant");

export async function watch({ id, text = "", timeoutMs = 120_000, quiet = false, pollMs = 1000, settleMs = 5000 }) {
  const parsed = parseId(id);
  if (!parsed) return { ok: false, error: "bad_args", hint: "id must look like claude:<pid> or codex:<uuid>" };
  const before = await turnsOf(id);
  const baseline = before.turns ? before.turns.length : 0;
  let send;
  if (text.trim()) {
    send = await sendMessage(id, text);
    if (send.ok === false) return { ok: true, id, replied: false, turns: [], reason: "send_failed", send };
  } else if (before.error === "not_live" || (parsed.agent === "codex" && before.error === "not_found")) {
    // A live Claude session that has not written a transcript yet is not ended:
    // it has simply said nothing so far. Wait with a baseline of zero.
    return { ok: true, id, replied: false, turns: [], reason: "ended" };
  }
  const deadline = Date.now() + timeoutMs;
  let lastMtime = 0, lastChange = Date.now();
  while (Date.now() < deadline) {
    await sleep(pollMs);
    if (parsed.agent === "claude") {
      const { sessions } = await listSessions({ agent: "claude" });
      const s = sessions.find((x) => x.pid === parsed.pid);
      if (!s) return { ok: true, id, replied: false, turns: [], reason: "ended", send };
      const fresh = repliesAfter((await turnsOf(id)).turns, baseline);
      if (fresh.length && (quiet || s.status === "idle" || s.status === "waiting")) {
        return { ok: true, id, replied: true, turns: fresh, reason: "replied", send };
      }
      continue;
    }
    const file = findCodexRollout(parsed.thread);
    if (!file) return { ok: true, id, replied: false, turns: [], reason: "ended", send };
    let mtime;
    // The rollout can be rotated or removed between the lookup and the stat.
    try { mtime = fs.statSync(file).mtimeMs; }
    catch { return { ok: true, id, replied: false, turns: [], reason: "ended", send }; }
    if (mtime !== lastMtime) { lastMtime = mtime; lastChange = Date.now(); }
    const fresh = repliesAfter((await turnsOf(id)).turns, baseline);
    if (fresh.length && (quiet || Date.now() - lastChange >= settleMs)) {
      return { ok: true, id, replied: true, turns: fresh, reason: "replied", send };
    }
  }
  return { ok: true, id, replied: false, turns: repliesAfter((await turnsOf(id)).turns, baseline), reason: "timeout", send };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  if (typeof flags.id !== "string") fail("bad_args", "usage: watch --id <session> [--text <message>] [--timeout SECONDS] [--quiet]");
  let timeout = 120;
  if (flags.timeout !== undefined) {
    timeout = typeof flags.timeout === "string" ? Number(flags.timeout) : NaN;
    if (!Number.isFinite(timeout) || timeout <= 0) fail("bad_args", "--timeout must be a positive number of seconds");
  }
  const seam = Number(testSeam("CONDUCTOR_POLL_MS"));
  const pollMs = Number.isFinite(seam) && seam > 0 ? seam : 1000;
  const settleMs = Number.isFinite(seam) && seam > 0 ? seam * 5 : 5000;
  const r = await watch({ id: flags.id, text: typeof flags.text === "string" ? flags.text : "", timeoutMs: timeout * 1000, quiet: flags.quiet === true, pollMs, settleMs });
  if (r.ok === false) fail(r.error, r.hint);
  emit(r);
}
