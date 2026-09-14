#!/usr/bin/env node
// Deliver one message to one session. Claude: peer socket. Codex: codex queue.
import net from "node:net";
import { spawnSync } from "node:child_process";
import { parseArgs, emit, fail, isMain } from "./lib/io.mjs";
import { parseId, socketPayload, findCodexRollout, isSelf, selfPids, selfIds } from "./lib/agents.mjs";
import { listSessions } from "./sessions.mjs";

// Kept exported here so anything that imported it from send keeps working.
export { selfPids, selfIds };

export function codexOnPath() {
  const r = spawnSync("codex", ["--version"], { encoding: "utf8" });
  return !(r.error && r.error.code === "ENOENT");
}

function writeSocket(sockPath, payload) {
  return new Promise((resolve) => {
    const c = net.createConnection(sockPath);
    let failed = null;
    c.on("error", (e) => { failed = e; });
    c.on("connect", () => c.end(payload));
    c.on("close", () => resolve(failed));
  });
}

// A permission error on the socket is not the target's fault: the caller is
// running inside a sandbox (Codex's default and workspace-write sandboxes block
// unix socket connects). Say so, instead of reporting the target as dead.
export function socketErrorResult(err, sock) {
  const code = err.code || err.message;
  if (code === "EPERM" || code === "EACCES") {
    return {
      ok: false, error: "refused",
      hint: `the sandbox blocked the socket write to ${sock} (${code}); from Codex, approve running this command outside the sandbox or start codex with -s danger-full-access`,
    };
  }
  return { ok: false, error: "not_live", hint: `socket ${sock}: ${code}` };
}

export async function sendMessage(id, text) {
  const parsed = parseId(id);
  if (!parsed) return { ok: false, error: "bad_args", hint: "id must look like claude:<pid> or codex:<uuid>" };
  if (!String(text ?? "").trim()) return { ok: false, error: "bad_args", hint: "--text must not be empty" };
  if (parsed.agent === "claude") {
    if (isSelf(parsed)) return { ok: false, error: "refused", hint: "that is you" };
    const { sessions } = await listSessions({ agent: "claude" });
    const s = sessions.find((x) => x.pid === parsed.pid);
    if (!s) return { ok: false, error: "not_live", hint: `no live claude session with pid ${parsed.pid}; run sessions` };
    if (!s.socket) return { ok: false, error: "not_live", hint: `session ${id} has no messaging socket (claude too old?)` };
    const err = await writeSocket(s.socket, socketPayload(text));
    if (err) return socketErrorResult(err, s.socket);
    return { ok: true, id, via: "socket", delivered: true, ack: "socket-accepted" };
  }
  if (isSelf(parsed)) return { ok: false, error: "refused", hint: "that is you" };
  if (!codexOnPath()) return { ok: false, error: "agent_missing", hint: "codex is not on PATH" };
  if (!findCodexRollout(parsed.thread)) return { ok: false, error: "not_found", hint: `no codex rollout for thread ${parsed.thread}` };
  const r = spawnSync("codex", ["queue", "--thread", parsed.thread, "--message", String(text)], { encoding: "utf8" });
  if (r.status !== 0) return { ok: false, error: "not_live", hint: (r.stderr || r.stdout || "codex queue failed").trim().slice(0, 500) };
  return { ok: true, id, via: "queue", delivered: true, ack: "queued-no-ack" };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  if (typeof flags.id !== "string" || typeof flags.text !== "string") fail("bad_args", "usage: send --id <session> --text <message>");
  const r = await sendMessage(flags.id, flags.text);
  if (r.ok === false) fail(r.error, r.hint);
  emit(r);
}
