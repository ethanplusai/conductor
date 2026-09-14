import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run, makeHome, makeBin, SCRIPTS, REPO } from "./helpers.mjs";

const SCRIPT = path.join(SCRIPTS, "start.mjs");
const FIX = path.join(REPO, "tests", "fixtures");

test("start claude runs claude --bg in cwd and resolves the roster entry", async () => {
  const home = makeHome();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "proj-"));
  const log = path.join(bin, "argv.log");
  const entry = JSON.parse(fs.readFileSync(path.join(FIX, "roster", "12222.json"), "utf8"));
  entry.pid = process.pid;
  entry.cwd = fs.realpathSync(cwd);
  entry.sessionId = "54c6924c-3c54-4ed8-927d-9bee9bacae1a";
  const rosterFile = path.join(home, ".claude", "sessions", `${process.pid}.json`);
  // The stub writes the roster entry itself, after printing, to mimic the real delay.
  makeBin(bin, "claude", `printf '%s\\n' "$@" > "${log}"\npwd >> "${log}"\necho "Starting background service…"\necho "backgrounded · 54c6924c"\n(sleep 0.5; printf '%s' '${JSON.stringify(entry)}' > "${rosterFile}") >/dev/null 2>&1 &`);
  const { json } = await run(SCRIPT, ["--cwd", cwd, "--prompt", "fix the tests"], { CONDUCTOR_HOME: home, PATH: `${bin}:${process.env.PATH}` });
  assert.equal(json.ok, true);
  assert.equal(json.agent, "claude");
  assert.equal(json.id, `claude:${process.pid}`);
  assert.equal(json.handle, "54c6924c");
  const lines = fs.readFileSync(log, "utf8").trim().split("\n");
  assert.deepEqual(lines.slice(0, 3), ["--bg", "--", "fix the tests"]);
  assert.equal(fs.realpathSync(lines[3]), fs.realpathSync(cwd));
});

test("start claude with unparseable output is format_drift", async () => {
  const home = makeHome();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "proj-"));
  makeBin(bin, "claude", `echo "something new"`);
  const { json } = await run(SCRIPT, ["--cwd", cwd, "--prompt", "x"], { CONDUCTOR_HOME: home, PATH: `${bin}:${process.env.PATH}` });
  assert.equal(json.error, "format_drift");
});

test("start codex spawns codex exec and finds the new rollout by cwd", async () => {
  const home = makeHome();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "proj-")));
  const log = path.join(bin, "argv.log");
  const d = new Date();
  const day = path.join(home, ".codex", "sessions", String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, "0"), String(d.getUTCDate()).padStart(2, "0"));
  fs.mkdirSync(day, { recursive: true });
  const rollout = fs.readFileSync(path.join(FIX, "codex-rollout.jsonl"), "utf8").replace("/Users/me/code/api", cwd).replaceAll("01a00000-1111-7222-8333-444455556666", "bbbbbbbb-0000-4000-8000-000000000000");
  const target = path.join(day, "rollout-new-bbbbbbbb-0000-4000-8000-000000000000.jsonl");
  makeBin(bin, "codex", `if [ "$1" = "--version" ]; then echo codex-cli 0.154.0; exit 0; fi\nprintf '%s\\n' "$@" > "${log}"\nsleep 0.5\ncat > "${target}" <<'EOF'\n${rollout}\nEOF`);
  const { json } = await run(SCRIPT, ["--cwd", cwd, "--prompt", "say hi", "--agent", "codex"], { CONDUCTOR_HOME: home, PATH: `${bin}:${process.env.PATH}` });
  assert.equal(json.ok, true);
  assert.equal(json.agent, "codex");
  assert.equal(json.id, "codex:bbbbbbbb-0000-4000-8000-000000000000");
  assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n"), ["exec", "--json", "--skip-git-repo-check", "-C", cwd, "--", "say hi"]);
});

test("start refuses /, $HOME, missing dirs, and bad agents", async () => {
  const home = makeHome();
  const env = { CONDUCTOR_HOME: home };
  for (const cwd of ["/", home, "/definitely/not/here"]) {
    const { json } = await run(SCRIPT, ["--cwd", cwd, "--prompt", "x"], env);
    assert.equal(json.ok, false, cwd);
    assert.ok(["refused", "not_found"].includes(json.error), cwd);
  }
  const bad = await run(SCRIPT, ["--cwd", os.tmpdir(), "--prompt", "x", "--agent", "gemini"], env);
  assert.equal(bad.json.error, "bad_args");
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "empty-"));
  const missing = await run(SCRIPT, ["--cwd", os.tmpdir(), "--prompt", "x"], { ...env, PATH: empty });
  assert.equal(missing.json.error, "agent_missing");
});
