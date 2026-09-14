import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { run, makeHome, REPO } from "./helpers.mjs";

const SCRIPT = path.join(REPO, "skills", "conductor-watch", "scripts", "watch.mjs");
const FIX = path.join(REPO, "tests", "fixtures");

function seedClaude(home, pid, sock, status) {
  const entry = JSON.parse(fs.readFileSync(path.join(FIX, "roster", "12222.json"), "utf8"));
  entry.pid = pid; entry.messagingSocketPath = sock; entry.status = status; entry.cwd = "/Users/me/code/web";
  const file = path.join(home, ".claude", "sessions", `${pid}.json`);
  fs.writeFileSync(file, JSON.stringify(entry));
  const dir = path.join(home, ".claude", "projects", "-Users-me-code-web");
  fs.mkdirSync(dir, { recursive: true });
  const transcript = path.join(dir, `${entry.sessionId}.jsonl`);
  fs.copyFileSync(path.join(FIX, "claude-transcript.jsonl"), transcript);
  return { file, transcript, entry };
}

test("watch sends, then returns the new turns once the claude session goes idle", async () => {
  const home = makeHome();
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cs-")), "s.sock");
  const server = net.createServer((c) => c.resume()).listen(sock);
  const { file, transcript, entry } = seedClaude(home, process.ppid, sock, "busy");
  setTimeout(() => {
    // Claude persists the message we sent as a user turn first; that echo is not a reply.
    fs.appendFileSync(transcript, '\n{"type":"user","timestamp":"2026-09-13T20:00:59.000Z","message":{"role":"user","content":"run tests"}}');
    fs.appendFileSync(transcript, '\n{"type":"assistant","timestamp":"2026-09-13T20:01:00.000Z","message":{"content":[{"type":"text","text":"Done, 42 pass."}]}}');
    fs.writeFileSync(file, JSON.stringify({ ...entry, status: "idle" }));
  }, 800);
  const { json } = await run(SCRIPT, ["--id", `claude:${process.ppid}`, "--text", "run tests", "--timeout", "10"], { CONDUCTOR_HOME: home, CONDUCTOR_SELF_PIDS: String(process.pid), CONDUCTOR_POLL_MS: "200" });
  server.close();
  assert.equal(json.ok, true);
  assert.equal(json.replied, true);
  assert.equal(json.reason, "replied");
  assert.deepEqual(json.turns.map((t) => t.text), ["Done, 42 pass."]);
});

test("our own echoed message is not a reply, even when the session goes idle", async () => {
  const home = makeHome();
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cs-")), "s.sock");
  const server = net.createServer((c) => c.resume()).listen(sock);
  const { file, transcript, entry } = seedClaude(home, process.ppid, sock, "busy");
  setTimeout(() => {
    fs.appendFileSync(transcript, '\n{"type":"user","timestamp":"2026-09-13T20:00:59.000Z","message":{"role":"user","content":"run tests"}}');
    fs.writeFileSync(file, JSON.stringify({ ...entry, status: "idle" }));
  }, 400);
  const { json } = await run(SCRIPT, ["--id", `claude:${process.ppid}`, "--text", "run tests", "--quiet", "--timeout", "2"], { CONDUCTOR_HOME: home, CONDUCTOR_SELF_PIDS: String(process.pid), CONDUCTOR_POLL_MS: "200" });
  server.close();
  assert.equal(json.ok, true);
  assert.equal(json.replied, false);
  assert.equal(json.reason, "timeout");
  assert.deepEqual(json.turns, []);
});

test("watch times out honestly and reports a failed send as a result", async () => {
  const home = makeHome();
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cs-")), "s.sock");
  const server = net.createServer((c) => c.resume()).listen(sock);
  seedClaude(home, process.ppid, sock, "busy");
  const t = await run(SCRIPT, ["--id", `claude:${process.ppid}`, "--timeout", "1"], { CONDUCTOR_HOME: home, CONDUCTOR_SELF_PIDS: String(process.pid), CONDUCTOR_POLL_MS: "200" });
  server.close();
  assert.deepEqual([t.json.replied, t.json.reason], [false, "timeout"]);
  const s = await run(SCRIPT, ["--id", "claude:99999", "--text", "hi", "--timeout", "1"], { CONDUCTOR_HOME: home });
  assert.deepEqual([s.json.ok, s.json.replied, s.json.reason, s.json.send.error], [true, false, "send_failed", "not_live"]);
});

test("a live claude session with no transcript yet is not an ended session", async () => {
  const home = makeHome();
  const { transcript } = seedClaude(home, process.ppid, "/nonexistent.sock", "busy");
  fs.rmSync(transcript);
  const { json } = await run(SCRIPT, ["--id", `claude:${process.ppid}`, "--timeout", "1"], { CONDUCTOR_HOME: home, CONDUCTOR_SELF_PIDS: String(process.pid), CONDUCTOR_POLL_MS: "200" });
  assert.equal(json.ok, true);
  assert.equal(json.replied, false);
  assert.equal(json.reason, "timeout");
});

test("watch of a dead claude session with no text ends", async () => {
  const { json } = await run(SCRIPT, ["--id", "claude:99999", "--timeout", "1"], { CONDUCTOR_HOME: makeHome(), CONDUCTOR_POLL_MS: "200" });
  assert.deepEqual([json.replied, json.reason], [false, "ended"]);
});

test("a bare --timeout is bad_args, not a one second wait", async () => {
  const { json } = await run(SCRIPT, ["--id", "claude:99999", "--timeout"], { CONDUCTOR_HOME: makeHome() });
  assert.deepEqual([json.ok, json.error], [false, "bad_args"]);
  const bad = await run(SCRIPT, ["--id", "claude:99999", "--timeout", "nope"], { CONDUCTOR_HOME: makeHome() });
  assert.equal(bad.json.error, "bad_args");
});

test("watch on codex waits for the rollout to advance and settle", async () => {
  const home = makeHome();
  const day = path.join(home, ".codex", "sessions", "2026", "09", "14");
  fs.mkdirSync(day, { recursive: true });
  const f = path.join(day, "rollout-2026-09-14T02-24-52-01a00000-1111-7222-8333-444455556666.jsonl");
  fs.copyFileSync(path.join(FIX, "codex-rollout.jsonl"), f);
  setTimeout(() => fs.appendFileSync(f, '\n{"timestamp":"2026-09-14T02:30:00.000Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"PONG again"}]}}'), 500);
  const { json } = await run(SCRIPT, ["--id", "codex:01a00000-1111-7222-8333-444455556666", "--timeout", "10", "--quiet"], { CONDUCTOR_HOME: home, CONDUCTOR_POLL_MS: "200" });
  assert.equal(json.replied, true);
  assert.deepEqual(json.turns.map((t) => t.text), ["PONG again"]);
});

test("watch sees a reply on a transcript longer than 1000 turns", async () => {
  const home = makeHome();
  const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cs-")), "s.sock");
  const server = net.createServer((c) => c.resume()).listen(sock);
  const { file, transcript, entry } = seedClaude(home, process.ppid, sock, "busy");
  const filler = [];
  for (let i = 0; i < 1200; i++) {
    filler.push(`{"type":"assistant","timestamp":"2026-09-13T19:00:00.000Z","message":{"content":[{"type":"text","text":"old turn ${i}"}]}}`);
  }
  fs.appendFileSync(transcript, "\n" + filler.join("\n"));
  setTimeout(() => {
    fs.appendFileSync(transcript, '\n{"type":"assistant","timestamp":"2026-09-13T20:01:00.000Z","message":{"content":[{"type":"text","text":"Late reply."}]}}');
    fs.writeFileSync(file, JSON.stringify({ ...entry, status: "idle" }));
  }, 800);
  const { json } = await run(SCRIPT, ["--id", `claude:${process.ppid}`, "--text", "ping", "--timeout", "10"], { CONDUCTOR_HOME: home, CONDUCTOR_SELF_PIDS: String(process.pid), CONDUCTOR_POLL_MS: "200" });
  server.close();
  assert.equal(json.replied, true);
  assert.deepEqual(json.turns.map((t) => t.text), ["Late reply."]);
});
