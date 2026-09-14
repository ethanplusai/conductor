import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { run, makeHome, SCRIPTS, REPO } from "./helpers.mjs";

const SCRIPT = path.join(SCRIPTS, "sessions.mjs");
const FIX = path.join(REPO, "tests", "fixtures");
const NOW = 1789352600000; // 2026-09-14T02:23:20Z

// Real session_meta lines embed base_instructions and run past 20 KB, with cwd
// after it. Pad the fixture the same way so the seeded rollout pins that.
function padMeta(rollout) {
  const lines = rollout.split("\n");
  const rec = JSON.parse(lines[0]);
  const { session_id, id, ...rest } = rec.payload;
  rec.payload = { session_id, id, base_instructions: { text: "x".repeat(40_000) }, ...rest };
  lines[0] = JSON.stringify(rec);
  return lines.join("\n");
}

function seed(home) {
  // Claude: copy fixtures, but make the "live" pids real so pidAlive passes.
  const mine = process.pid;
  const live = JSON.parse(fs.readFileSync(path.join(FIX, "roster", "12222.json"), "utf8"));
  live.pid = mine;
  fs.writeFileSync(path.join(home, ".claude", "sessions", `${mine}.json`), JSON.stringify(live));
  fs.copyFileSync(path.join(FIX, "roster", "99999.json"), path.join(home, ".claude", "sessions", "99999.json"));
  // A second root, to prove the glob.
  fs.mkdirSync(path.join(home, ".claude-other", "sessions"), { recursive: true });
  const old = JSON.parse(fs.readFileSync(path.join(FIX, "roster", "16746.json"), "utf8"));
  old.pid = process.ppid;
  fs.writeFileSync(path.join(home, ".claude-other", "sessions", `${process.ppid}.json`), JSON.stringify(old));
  // Codex: two rollouts for the same thread (dedupe), one stale thread.
  const day = path.join(home, ".codex", "sessions", "2026", "09", "14");
  fs.mkdirSync(day, { recursive: true });
  const rollout = padMeta(fs.readFileSync(path.join(FIX, "codex-rollout.jsonl"), "utf8"));
  const a = path.join(day, "rollout-2026-09-14T02-24-52-01a00000-1111-7222-8333-444455556666.jsonl");
  fs.writeFileSync(a, rollout);
  fs.utimesSync(a, new Date(NOW - 30_000), new Date(NOW - 30_000));
  const staleDay = path.join(home, ".codex", "sessions", "2026", "09", "13");
  fs.mkdirSync(staleDay, { recursive: true });
  const b = path.join(staleDay, "rollout-2026-09-13T01-00-00-aaaaaaaa-0000-4000-8000-000000000000.jsonl");
  fs.writeFileSync(b, rollout.replaceAll("01a00000-1111-7222-8333-444455556666", "aaaaaaaa-0000-4000-8000-000000000000"));
  fs.utimesSync(b, new Date(NOW - 3_600_000), new Date(NOW - 3_600_000));
}

test("sessions lists live claude sessions across roots and active codex threads", async () => {
  const home = makeHome();
  seed(home);
  const { json, code } = await run(SCRIPT, [], { CONDUCTOR_HOME: home, CONDUCTOR_NOW: String(NOW) });
  assert.equal(code, 0);
  assert.equal(json.ok, true);
  const ids = json.sessions.map((s) => s.id);
  assert.ok(ids.includes(`claude:${process.pid}`));
  assert.ok(ids.includes(`claude:${process.ppid}`));
  assert.ok(!ids.includes("claude:99999"));
  assert.ok(ids.includes("codex:01a00000-1111-7222-8333-444455556666"));
  assert.ok(!ids.includes("codex:aaaaaaaa-0000-4000-8000-000000000000"));
  const codex = json.sessions.find((s) => s.agent === "codex");
  assert.equal(codex.status, "active");
  assert.equal(codex.cwd, "/Users/me/code/api");
  assert.equal(codex.since, new Date(NOW - 30_000).toISOString());
  assert.ok(json.warnings.some((w) => /missing status/.test(w)));
});

test("every row says whether it is you", async () => {
  const home = makeHome();
  seed(home);
  // CONDUCTOR_SELF_PIDS replaces the parent-chain walk, which would otherwise
  // claim the ppid row too; the gate makes that seam explicit.
  const { json } = await run(SCRIPT, [], {
    CONDUCTOR_HOME: home, CONDUCTOR_NOW: String(NOW), CLAUDE_PID: String(process.pid),
    CONDUCTOR_TEST_SEAMS: "1", CONDUCTOR_SELF_PIDS: String(process.pid),
  });
  const row = (id) => json.sessions.find((s) => s.id === id);
  assert.equal(row(`claude:${process.pid}`).self, true);
  assert.equal(row(`claude:${process.ppid}`).self, false);
  assert.equal(row("codex:01a00000-1111-7222-8333-444455556666").self, false);
});

test("--all includes stale codex, --agent filters", async () => {
  const home = makeHome();
  seed(home);
  const env = { CONDUCTOR_HOME: home, CONDUCTOR_NOW: String(NOW) };
  const all = await run(SCRIPT, ["--agent", "codex", "--all"], env);
  assert.deepEqual(all.json.sessions.map((s) => s.agent), ["codex", "codex"]);
  assert.equal(all.json.sessions.find((s) => s.id.includes("aaaaaaaa")).status, "stale");
  const claude = await run(SCRIPT, ["--agent", "claude"], env);
  assert.ok(claude.json.sessions.every((s) => s.agent === "claude"));
  const bad = await run(SCRIPT, ["--agent", "gemini"], env);
  assert.equal(bad.json.ok, false);
  assert.equal(bad.json.error, "bad_args");
});

test("sessions on an empty home returns an empty list, not an error", async () => {
  const { json } = await run(SCRIPT, [], { CONDUCTOR_HOME: makeHome() });
  assert.deepEqual(json, { ok: true, sessions: [], warnings: [] });
});
