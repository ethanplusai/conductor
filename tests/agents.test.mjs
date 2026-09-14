import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { REPO } from "./helpers.mjs";
import {
  parseId, makeId, parseRoster, deriveCodexStatus, parseClaudeTranscript,
  parseCodexRollout, encodeClaudeProjectDir, socketPayload, isHarnessNoise, capText,
  readCodexMeta, VERIFIED,
} from "../skills/conductor/scripts/lib/agents.mjs";

const FIX = path.join(REPO, "tests", "fixtures");
const rosterEntry = (pid) => ({
  file: path.join(FIX, "roster", `${pid}.json`), root: "/home/.claude",
  json: JSON.parse(fs.readFileSync(path.join(FIX, "roster", `${pid}.json`), "utf8")),
});
const lines = (f) => fs.readFileSync(path.join(FIX, f), "utf8").trim().split("\n");

test("parseId and makeId round-trip both namespaces", () => {
  assert.deepEqual(parseId("claude:12222"), { agent: "claude", pid: 12222 });
  assert.deepEqual(parseId("codex:01a00000-1111-7222-8333-444455556666"), { agent: "codex", thread: "01a00000-1111-7222-8333-444455556666" });
  assert.equal(parseId("claude:abc"), null);
  assert.equal(parseId("nope"), null);
  assert.equal(makeId("claude", 5), "claude:5");
});

test("parseRoster keeps live pids, drops dead, flags missing status", () => {
  const alive = (pid) => pid !== 99999;
  const { sessions, warnings } = parseRoster([rosterEntry(12222), rosterEntry(16746), rosterEntry(99999)], { now: 1789352600000, alive });
  assert.deepEqual(sessions.map((s) => s.id), ["claude:12222", "claude:16746"]);
  assert.equal(sessions[0].status, "busy");
  assert.equal(sessions[0].since, "2026-09-14T02:23:14.446Z");
  assert.equal(sessions[0].socket, "/tmp/cc-socks/12222.sock");
  assert.equal(sessions[0].cwd, "/Users/me/code/web");
  assert.equal(sessions[1].status, "unknown");
  assert.equal(sessions[1].since, "2026-08-29T10:40:00.000Z");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /16746\.json: missing status \(claude 2\.1\.260\)/);
});

test("parseRoster reports unparsable files as format_drift warnings", () => {
  const { sessions, warnings } = parseRoster([{ file: "/x/1.json", root: "/x", json: null }], { now: 0, alive: () => true });
  assert.equal(sessions.length, 0);
  assert.match(warnings[0], /1\.json: unreadable/);
});

test("deriveCodexStatus uses the active/recent/stale vocabulary", () => {
  const t = 1_000_000_000;
  assert.equal(deriveCodexStatus(t - 10_000, t), "active");
  assert.equal(deriveCodexStatus(t - 59_999, t), "active");
  assert.equal(deriveCodexStatus(t - 60_000, t), "recent");
  assert.equal(deriveCodexStatus(t - 599_999, t), "recent");
  assert.equal(deriveCodexStatus(t - 600_000, t), "stale");
});

test("parseClaudeTranscript keeps user/assistant text, summarizes tool-only turns", () => {
  const turns = parseClaudeTranscript(lines("claude-transcript.jsonl"));
  assert.deepEqual(turns, [
    { role: "user", text: "Run the tests please", ts: "2026-09-13T20:00:00.000Z" },
    { role: "assistant", text: "Running them now.\n[tool_use: Bash]", ts: "2026-09-13T20:00:05.000Z" },
    { role: "assistant", text: "[tool_use: Read, Edit]", ts: "2026-09-13T20:00:12.000Z" },
    { role: "assistant", text: "All 42 tests pass. Should I commit?", ts: "2026-09-13T20:00:20.000Z" },
  ]);
});

test("parseClaudeTranscript survives garbage lines", () => {
  assert.deepEqual(parseClaudeTranscript(["not json", "{}", '{"type":"user"}']), []);
});

test("parseCodexRollout reads meta and skips developer and harness noise", () => {
  const { meta, turns } = parseCodexRollout(lines("codex-rollout.jsonl"));
  assert.deepEqual(meta, { thread: "01a00000-1111-7222-8333-444455556666", cwd: "/Users/me/code/api", originator: "codex_exec", cliVersion: "0.154.0" });
  assert.deepEqual(turns, [
    { role: "user", text: "Reply with exactly the word PONG.", ts: "2026-09-14T02:24:55.464Z" },
    { role: "assistant", text: "PONG", ts: "2026-09-14T02:24:57.706Z" },
  ]);
});

test("parseCodexRollout prefers payload.id over session_id", () => {
  const { meta } = parseCodexRollout(['{"type":"session_meta","payload":{"session_id":"parent","id":"child","cwd":"/p"}}']);
  assert.equal(meta.thread, "child");
});

test("readCodexMeta reads a session_meta line far larger than one read buffer", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-meta-"));
  const file = path.join(dir, "rollout-2026-09-14T02-24-52-01a00000-1111-7222-8333-444455556666.jsonl");
  const meta = {
    timestamp: "2026-09-14T02:24:52.854Z",
    type: "session_meta",
    payload: {
      session_id: "01a00000-1111-7222-8333-444455556666",
      id: "01a00000-1111-7222-8333-444455556666",
      // Real rollouts embed the whole system prompt here, ahead of cwd.
      base_instructions: { text: "x".repeat(40_000) },
      cwd: "/Users/me/code/api",
      originator: "codex_exec",
      cli_version: "0.154.0",
    },
  };
  const first = JSON.stringify(meta);
  assert.ok(first.length > 40_000);
  const turn = '{"timestamp":"2026-09-14T02:24:55.464Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"hi"}]}}';
  fs.writeFileSync(file, `${first}\n${turn}\n`);
  assert.deepEqual(readCodexMeta(file), {
    thread: "01a00000-1111-7222-8333-444455556666",
    cwd: "/Users/me/code/api",
    originator: "codex_exec",
    cliVersion: "0.154.0",
  });
});

test("readCodexMeta gives up on a file with no newline in the first megabyte", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-meta-"));
  const file = path.join(dir, "rollout-huge.jsonl");
  fs.writeFileSync(file, "x".repeat(1_100_000));
  assert.equal(readCodexMeta(file), null);
});

test("capText truncates at 4096", () => {
  const long = "x".repeat(5000);
  const out = capText(long);
  assert.equal(out.length, 4096 + "…[truncated]".length);
  assert.ok(out.endsWith("…[truncated]"));
  assert.equal(capText("short"), "short");
});

test("helpers: encoding, socket payload, noise detector, verified stamp", () => {
  assert.equal(encodeClaudeProjectDir("/private/tmp/x"), "-private-tmp-x");
  assert.equal(socketPayload("hi \"there\""), '{"message":{"content":"hi \\"there\\"","role":"user"},"type":"user"}\n');
  assert.equal(isHarnessNoise("<environment_context>\nfoo"), true);
  assert.equal(isHarnessNoise("<system-reminder>\nignored</system-reminder>"), true);
  assert.equal(isHarnessNoise("<command-name>/clear</command-name>"), true);
  assert.equal(isHarnessNoise("<b>bold</b> is html but still noise"), true);
  assert.equal(isHarnessNoise("Please fix <Foo> component"), false);
  assert.equal(typeof VERIFIED.claudeCode, "string");
  assert.equal(typeof VERIFIED.codexCli, "string");
});
