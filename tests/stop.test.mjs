import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { run, makeHome, SCRIPTS, REPO } from "./helpers.mjs";

const SCRIPT = path.join(SCRIPTS, "stop.mjs");
const FIX = path.join(REPO, "tests", "fixtures");

function seed(home, pid) {
  const entry = JSON.parse(fs.readFileSync(path.join(FIX, "roster", "12222.json"), "utf8"));
  entry.pid = pid;
  fs.writeFileSync(path.join(home, ".claude", "sessions", `${pid}.json`), JSON.stringify(entry));
}

test("stop sends SIGTERM to a live claude session", async () => {
  const home = makeHome();
  const victim = spawn(process.execPath, ["-e", "setInterval(()=>{}, 1000)"], { stdio: "ignore" });
  const exited = new Promise((r) => victim.on("exit", (code, sig) => r(sig)));
  seed(home, victim.pid);
  const { json } = await run(SCRIPT, ["--id", `claude:${victim.pid}`], { CONDUCTOR_HOME: home, CONDUCTOR_SELF_PIDS: String(process.pid) });
  assert.deepEqual(json, { ok: true, id: `claude:${victim.pid}`, stopped: true, supported: true });
  assert.equal(await exited, "SIGTERM");
});

test("stop refuses self, reports not_live for dead pids", async () => {
  const home = makeHome();
  seed(home, process.pid);
  const self = await run(SCRIPT, ["--id", `claude:${process.pid}`], { CONDUCTOR_HOME: home });
  assert.equal(self.json.error, "refused");
  const dead = await run(SCRIPT, ["--id", "claude:99999"], { CONDUCTOR_HOME: home });
  assert.equal(dead.json.error, "not_live");
});

test("stop codex is an honest no", async () => {
  const { json } = await run(SCRIPT, ["--id", "codex:01a00000-1111-7222-8333-444455556666"], { CONDUCTOR_HOME: makeHome() });
  assert.deepEqual(json, { ok: true, id: "codex:01a00000-1111-7222-8333-444455556666", stopped: false, supported: false, reason: "codex has no external stop; use its TUI" });
});
