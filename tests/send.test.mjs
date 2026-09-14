import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { run, makeHome, makeBin, SCRIPTS, REPO } from "./helpers.mjs";

const SCRIPT = path.join(SCRIPTS, "send.mjs");
const FIX = path.join(REPO, "tests", "fixtures");

function seedClaude(home, pid, socket) {
  const entry = JSON.parse(fs.readFileSync(path.join(FIX, "roster", "12222.json"), "utf8"));
  entry.pid = pid;
  entry.messagingSocketPath = socket;
  fs.writeFileSync(path.join(home, ".claude", "sessions", `${pid}.json`), JSON.stringify(entry));
}

function listen(sockPath) {
  return new Promise((resolve) => {
    const received = [];
    const server = net.createServer((c) => { c.on("data", (d) => received.push(d.toString())); });
    server.listen(sockPath, () => resolve({ server, received }));
  });
}

test("send writes one JSON line to the target's unix socket", async () => {
  const home = makeHome();
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cs-")), "s.sock");
  const { server, received } = await listen(sock);
  // A live pid that is NOT ours: use our parent's parent? Simpler: our own pid would be refused, so use ppid and strip it from the self chain.
  seedClaude(home, process.ppid, sock);
  const { json } = await run(SCRIPT, ["--id", `claude:${process.ppid}`, "--text", "run the tests"], { CONDUCTOR_HOME: home, CONDUCTOR_SELF_PIDS: String(process.pid) });
  server.close();
  assert.deepEqual(json, { ok: true, id: `claude:${process.ppid}`, via: "socket", delivered: true, ack: "socket-accepted" });
  assert.equal(received.join(""), '{"message":{"content":"run the tests","role":"user"},"type":"user"}\n');
});

test("send refuses to target the conductor's own session", async () => {
  const home = makeHome();
  seedClaude(home, process.pid, "/nonexistent.sock");
  const { json } = await run(SCRIPT, ["--id", `claude:${process.pid}`, "--text", "hi"], { CONDUCTOR_HOME: home, CLAUDE_PID: String(process.pid) });
  assert.equal(json.error, "refused");
  assert.match(json.hint, /that is you/);
});

test("send refuses the conductor's own codex thread", async () => {
  const home = makeHome();
  const day = path.join(home, ".codex", "sessions", "2026", "09", "14");
  fs.mkdirSync(day, { recursive: true });
  fs.copyFileSync(path.join(FIX, "codex-rollout.jsonl"), path.join(day, "rollout-2026-09-14T02-24-52-01a00000-1111-7222-8333-444455556666.jsonl"));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
  const log = path.join(bin, "argv.log");
  makeBin(bin, "codex", `if [ "$1" = "--version" ]; then echo codex-cli 0.154.0; exit 0; fi\nprintf '%s\\n' "$@" > "${log}"`);
  const { json } = await run(SCRIPT, ["--id", "codex:01a00000-1111-7222-8333-444455556666", "--text", "hi"], {
    CONDUCTOR_HOME: home, PATH: `${bin}:${process.env.PATH}`, CODEX_THREAD_ID: "01a00000-1111-7222-8333-444455556666",
  });
  assert.equal(json.error, "refused");
  assert.match(json.hint, /that is you/);
  assert.equal(fs.existsSync(log), false, "codex must not be invoked at all");
});

test("send to a dead or socketless claude session is not_live", async () => {
  const home = makeHome();
  const dead = await run(SCRIPT, ["--id", "claude:99999", "--text", "hi"], { CONDUCTOR_HOME: home });
  assert.equal(dead.json.error, "not_live");
  seedClaude(home, process.ppid, "/nonexistent/dir/x.sock");
  const gone = await run(SCRIPT, ["--id", `claude:${process.ppid}`, "--text", "hi"], { CONDUCTOR_HOME: home, CONDUCTOR_SELF_PIDS: String(process.pid) });
  assert.equal(gone.json.error, "not_live");
});

test("send to codex shells out to codex queue with the exact argv", async () => {
  const home = makeHome();
  const day = path.join(home, ".codex", "sessions", "2026", "09", "14");
  fs.mkdirSync(day, { recursive: true });
  fs.copyFileSync(path.join(FIX, "codex-rollout.jsonl"), path.join(day, "rollout-2026-09-14T02-24-52-01a00000-1111-7222-8333-444455556666.jsonl"));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
  const log = path.join(bin, "argv.log");
  makeBin(bin, "codex", `if [ "$1" = "--version" ]; then echo codex-cli 0.154.0; exit 0; fi\nprintf '%s\\n' "$@" > "${log}"\necho "Queued message x for thread $3."`);
  const { json } = await run(SCRIPT, ["--id", "codex:01a00000-1111-7222-8333-444455556666", "--text", "run the tests"], { CONDUCTOR_HOME: home, PATH: `${bin}:${process.env.PATH}` });
  assert.deepEqual(json, { ok: true, id: "codex:01a00000-1111-7222-8333-444455556666", via: "queue", delivered: true, ack: "queued-no-ack" });
  assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n"), ["queue", "--thread", "01a00000-1111-7222-8333-444455556666", "--message", "run the tests"]);
});

test("send to codex without codex on PATH is agent_missing; unknown thread is not_found", async () => {
  const home = makeHome();
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "empty-"));
  const missing = await run(SCRIPT, ["--id", "codex:01a00000-1111-7222-8333-444455556666", "--text", "hi"], { CONDUCTOR_HOME: home, PATH: empty });
  assert.equal(missing.json.error, "agent_missing");
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
  makeBin(bin, "codex", "echo codex-cli 0.154.0");
  const nf = await run(SCRIPT, ["--id", "codex:01a00000-1111-7222-8333-444455556666", "--text", "hi"], { CONDUCTOR_HOME: home, PATH: `${bin}:${process.env.PATH}` });
  assert.equal(nf.json.error, "not_found");
});

test("the self-pid seam is inert without CONDUCTOR_TEST_SEAMS=1", async () => {
  const home = makeHome();
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cs-")), "s.sock");
  const { server } = await listen(sock);
  seedClaude(home, process.ppid, sock);
  const { json } = await run(SCRIPT, ["--id", `claude:${process.ppid}`, "--text", "hi"], {
    CONDUCTOR_HOME: home, CONDUCTOR_SELF_PIDS: String(process.pid), CONDUCTOR_TEST_SEAMS: "",
  });
  server.close();
  assert.equal(json.error, "refused");
  assert.match(json.hint, /that is you/);
});

test("send with empty text is bad_args", async () => {
  const { json } = await run(SCRIPT, ["--id", "claude:1", "--text", "  "], { CONDUCTOR_HOME: makeHome() });
  assert.equal(json.error, "bad_args");
});

test("a sandbox permission error on the socket is refused with a hint, not not_live", async () => {
  const { socketErrorResult } = await import("../skills/conductor/scripts/send.mjs");
  const denied = socketErrorResult({ code: "EPERM" }, "/tmp/x.sock");
  assert.equal(denied.error, "refused");
  assert.match(denied.hint, /sandbox/);
  assert.match(denied.hint, /danger-full-access/);
  const gone = socketErrorResult({ code: "ENOENT" }, "/tmp/x.sock");
  assert.equal(gone.error, "not_live");
});
