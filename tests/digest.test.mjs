import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { run, makeHome, REPO } from "./helpers.mjs";
import { buildDigest, renderMarkdown } from "../skills/conductor-digest/scripts/digest.mjs";

const S = [
  { agent: "claude", id: "claude:1", cwd: "/p/api", status: "waiting", since: "2026-09-13T10:00:00.000Z" },
  { agent: "claude", id: "claude:2", cwd: "/p/web", status: "busy", since: "2026-09-13T10:00:00.000Z" },
  { agent: "claude", id: "claude:3", cwd: "/p/web", status: "idle", since: null },
  { agent: "codex", id: "codex:a", cwd: "/p/api", status: "active", since: "2026-09-13T10:00:00.000Z" },
  { agent: "codex", id: "codex:b", cwd: "/p/ml", status: "recent", since: "2026-09-13T09:00:00.000Z" },
  { agent: "codex", id: "codex:c", cwd: "/p/ml", status: "recent", since: "2026-09-13T09:00:00.000Z" },
];
const L = new Map([
  ["claude:1", { role: "assistant", text: "Which DB should I use?" }],
  ["claude:2", { role: "assistant", text: "[tool_use: Bash]" }],
  ["claude:3", null],
  ["codex:a", { role: "assistant", text: "Should I delete the old migration?" }],
  ["codex:b", { role: "assistant", text: "Done." }],
  ["codex:c", { role: "user", text: "why?" }],
]);

test("buildDigest groups and flags heuristics", () => {
  const d = buildDigest(S, L);
  assert.deepEqual(d.waiting.map((r) => [r.id, r.heuristic ?? false]), [["claude:1", false], ["codex:a", true]]);
  assert.deepEqual(d.working.map((r) => r.id), ["claude:2"]);
  assert.deepEqual(d.idle.map((r) => r.id), ["claude:3", "codex:b", "codex:c"]);
  assert.equal(d.waiting[0].project, "api");
  assert.equal(d.waiting[0].last, "Which DB should I use?");
});

test("renderMarkdown has the three sections in order", () => {
  const md = renderMarkdown(buildDigest(S, L));
  const i = ["## Waiting on you", "## Working", "## Idle"].map((h) => md.indexOf(h));
  assert.ok(i[0] >= 0 && i[0] < i[1] && i[1] < i[2]);
  assert.match(md, /- \*\*api\*\* codex:a \(active, heuristic\): Should I delete the old migration\?/);
});

test("digest CLI works on an empty home", async () => {
  const { json } = await run(path.join(REPO, "skills", "conductor-digest", "scripts", "digest.mjs"), ["--md"], { CONDUCTOR_HOME: makeHome() });
  assert.equal(json.ok, true);
  assert.match(json.markdown, /## Waiting on you\n\n_none_/);
});
