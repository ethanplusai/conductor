import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { run, makeHome, SCRIPTS, REPO } from "./helpers.mjs";

const SCRIPT = path.join(SCRIPTS, "read.mjs");
const FIX = path.join(REPO, "tests", "fixtures");

function seedClaude(home) {
  const entry = JSON.parse(fs.readFileSync(path.join(FIX, "roster", "12222.json"), "utf8"));
  entry.pid = process.pid;
  entry.cwd = "/Users/me/code/web";
  fs.writeFileSync(path.join(home, ".claude", "sessions", `${process.pid}.json`), JSON.stringify(entry));
  const dir = path.join(home, ".claude", "projects", "-Users-me-code-web");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(FIX, "claude-transcript.jsonl"), path.join(dir, `${entry.sessionId}.jsonl`));
}

function seedCodex(home, ageMs) {
  const day = path.join(home, ".codex", "sessions", "2026", "09", "14");
  fs.mkdirSync(day, { recursive: true });
  const f = path.join(day, "rollout-2026-09-14T02-24-52-01a00000-1111-7222-8333-444455556666.jsonl");
  fs.copyFileSync(path.join(FIX, "codex-rollout.jsonl"), f);
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(f, t, t);
}

test("read tails a claude transcript found via the encoded cwd", async () => {
  const home = makeHome();
  seedClaude(home);
  const { json } = await run(SCRIPT, ["--id", `claude:${process.pid}`, "--tail", "2"], { CONDUCTOR_HOME: home });
  assert.equal(json.ok, true);
  assert.equal(json.agent, "claude");
  assert.equal(json.status, "busy");
  assert.equal(json.turns.length, 2);
  assert.equal(json.turns[1].text, "All 42 tests pass. Should I commit?");
});

test("read finds a claude transcript by scanning when the encoded dir is missing", async () => {
  const home = makeHome();
  seedClaude(home);
  fs.renameSync(path.join(home, ".claude", "projects", "-Users-me-code-web"), path.join(home, ".claude", "projects", "-somewhere-else"));
  const { json } = await run(SCRIPT, ["--id", `claude:${process.pid}`], { CONDUCTOR_HOME: home });
  assert.equal(json.ok, true);
  assert.equal(json.turns.length, 4);
});

test("read of a dead claude pid is not_live", async () => {
  const home = makeHome();
  const { json } = await run(SCRIPT, ["--id", "claude:99999"], { CONDUCTOR_HOME: home });
  assert.deepEqual([json.ok, json.error], [false, "not_live"]);
});

test("read a codex thread, including a stale one", async () => {
  const home = makeHome();
  seedCodex(home, 2 * 3_600_000);
  const { json } = await run(SCRIPT, ["--id", "codex:01a00000-1111-7222-8333-444455556666"], { CONDUCTOR_HOME: home });
  assert.equal(json.ok, true);
  assert.equal(json.status, "stale");
  assert.equal(json.cwd, "/Users/me/code/api");
  assert.deepEqual(json.turns.map((t) => t.text), ["Reply with exactly the word PONG.", "PONG"]);
});

test("read of an unreadable claude transcript is not_found, and digest still succeeds", async () => {
  const home = makeHome();
  seedClaude(home);
  const entry = JSON.parse(fs.readFileSync(path.join(FIX, "roster", "12222.json"), "utf8"));
  const file = path.join(home, ".claude", "projects", "-Users-me-code-web", `${entry.sessionId}.jsonl`);
  fs.rmSync(file);
  fs.mkdirSync(file);
  const { json } = await run(SCRIPT, ["--id", `claude:${process.pid}`], { CONDUCTOR_HOME: home });
  assert.equal(json.ok, false);
  assert.equal(json.error, "not_found");
  const digestScript = path.join(REPO, "skills", "conductor-digest", "scripts", "digest.mjs");
  const { json: digestJson } = await run(digestScript, ["--md"], { CONDUCTOR_HOME: home });
  assert.equal(digestJson.ok, true);
});

test("read unknown codex thread is not_found; bad id and bad tail are bad_args", async () => {
  const home = makeHome();
  const nf = await run(SCRIPT, ["--id", "codex:deadbeef-0000-4000-8000-000000000000"], { CONDUCTOR_HOME: home });
  assert.equal(nf.json.error, "not_found");
  const bad = await run(SCRIPT, ["--id", "what"], { CONDUCTOR_HOME: home });
  assert.equal(bad.json.error, "bad_args");
  const tail = await run(SCRIPT, ["--id", "claude:1", "--tail", "zero"], { CONDUCTOR_HOME: home });
  assert.equal(tail.json.error, "bad_args");
  const bare = await run(SCRIPT, ["--id", "claude:1", "--tail"], { CONDUCTOR_HOME: home });
  assert.equal(bare.json.error, "bad_args", "a bare --tail must not silently mean one turn");
});
