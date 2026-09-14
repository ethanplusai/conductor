import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { run, makeHome, makeBin, REPO } from "./helpers.mjs";
import { slugify, createWorktree } from "../skills/conductor-worktree/scripts/worktree.mjs";

const SCRIPT = path.join(REPO, "skills", "conductor-worktree", "scripts", "worktree.mjs");
const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

function makeRepo() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "wt-"));
  const repo = path.join(parent, "app");
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  return fs.realpathSync(repo);
}

test("slugify", () => {
  assert.equal(slugify("Fix Login Bug!!"), "fix-login-bug");
  assert.equal(slugify("  a__b  "), "a-b");
  assert.equal(slugify("x".repeat(60)).length, 40);
});

test("createWorktree adds ../<repo>-<slug> on a new branch", () => {
  const repo = makeRepo();
  const r = createWorktree({ repo, slug: "fix-login" });
  assert.equal(r.ok, true);
  assert.equal(r.worktree, path.join(path.dirname(repo), "app-fix-login"));
  assert.equal(r.branch, "fix-login");
  assert.equal(git(r.worktree, "rev-parse", "--abbrev-ref", "HEAD").trim(), "fix-login");
  const again = createWorktree({ repo, slug: "fix-login" });
  assert.equal(again.error, "refused");
});

test("createWorktree refuses a dirty tree and a non-repo", () => {
  const repo = makeRepo();
  fs.writeFileSync(path.join(repo, "x.txt"), "dirty");
  const r = createWorktree({ repo, slug: "s" });
  assert.deepEqual([r.ok, r.error, r.reason], [false, "refused", "dirty"]);
  const nr = createWorktree({ repo: os.tmpdir(), slug: "s" });
  assert.equal(nr.error, "refused");
});

test("worktree CLI creates the tree and starts a session in it", async () => {
  const repo = makeRepo();
  const home = makeHome();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bin-"));
  const log = path.join(bin, "argv.log");
  makeBin(bin, "claude", `pwd > "${log}"\necho "backgrounded · abcdef12"`);
  const { json } = await run(SCRIPT, ["--repo", repo, "--slug", "Add Docs", "--prompt", "write docs"], { CONDUCTOR_HOME: home, PATH: `${bin}:${process.env.PATH}`, CONDUCTOR_START_WAIT_MS: "300" });
  assert.equal(json.ok, true);
  assert.equal(json.branch, "add-docs");
  assert.equal(json.session.handle, "abcdef12");
  assert.equal(fs.realpathSync(fs.readFileSync(log, "utf8").trim()), fs.realpathSync(json.worktree));
});
