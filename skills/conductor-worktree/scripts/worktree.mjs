#!/usr/bin/env node
// Start work in an isolated git worktree. Never merges, never deletes, never stashes.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs, emit, fail, isMain } from "../../conductor/scripts/lib/io.mjs";
import { startSession } from "../../conductor/scripts/start.mjs";

const git = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8" });

export function slugify(s) {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
}

export function createWorktree({ repo, slug }) {
  if (!slug) return { ok: false, error: "bad_args", hint: "--slug produced an empty name" };
  let root;
  try { root = fs.realpathSync(repo); } catch { return { ok: false, error: "not_found", hint: `${repo} does not exist` }; }
  const top = git(root, ["rev-parse", "--show-toplevel"]);
  let topReal = null;
  // git can succeed while the path it names is gone or unresolvable.
  try { topReal = fs.realpathSync(top.stdout.trim()); } catch {}
  if (top.status !== 0 || topReal !== root) {
    return { ok: false, error: "refused", hint: "not a git repository root" };
  }
  const st = git(root, ["status", "--porcelain"]);
  if (st.stdout.trim()) return { ok: false, error: "refused", reason: "dirty", hint: "commit or stash first; worktree never stashes for you" };
  const target = path.join(path.dirname(root), `${path.basename(root)}-${slug}`);
  if (fs.existsSync(target)) return { ok: false, error: "refused", hint: `${target} already exists` };
  if (git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${slug}`]).status === 0) {
    return { ok: false, error: "refused", hint: `branch ${slug} already exists` };
  }
  const add = git(root, ["worktree", "add", target, "-b", slug]);
  if (add.status !== 0) return { ok: false, error: "refused", hint: (add.stderr || "git worktree add failed").trim().slice(0, 500) };
  return { ok: true, worktree: target, branch: slug };
}

export async function worktreeStart({ repo, slug, prompt, agent = "claude", noStart = false }) {
  const wt = createWorktree({ repo, slug });
  if (!wt.ok) return wt;
  if (noStart || !String(prompt ?? "").trim()) return { ...wt, session: null };
  const session = await startSession({ cwd: wt.worktree, prompt, agent });
  return { ...wt, session };
}

if (isMain(import.meta.url)) {
  const { flags } = parseArgs(process.argv.slice(2));
  if (typeof flags.repo !== "string" || typeof flags.slug !== "string") fail("bad_args", "usage: worktree --repo <dir> --slug <name> [--prompt <text>] [--agent claude|codex] [--no-start]");
  const r = await worktreeStart({
    repo: flags.repo, slug: slugify(flags.slug), prompt: typeof flags.prompt === "string" ? flags.prompt : "",
    agent: flags.agent === undefined ? "claude" : String(flags.agent), noStart: flags["no-start"] === true,
  });
  if (r.ok === false) fail(r.error, r.hint, r.reason ? { reason: r.reason } : {});
  emit(r);
}
