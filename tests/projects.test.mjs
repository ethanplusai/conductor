import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { run, makeHome, SCRIPTS } from "./helpers.mjs";
import { buildProjects } from "../skills/conductor/scripts/projects.mjs";

test("buildProjects groups sessions by cwd and sorts by recency", () => {
  const projects = buildProjects([
    { agent: "claude", id: "claude:1", cwd: "/p/a", since: "2026-09-13T10:00:00.000Z" },
    { agent: "codex", id: "codex:x", cwd: "/p/a", since: "2026-09-13T12:00:00.000Z" },
    { agent: "claude", id: "claude:2", cwd: "/p/b", since: null },
    { agent: "claude", id: "claude:3", cwd: null, since: "2026-09-13T13:00:00.000Z" },
  ]);
  assert.deepEqual(projects, [
    { path: "/p/a", name: "a", agents: ["claude", "codex"], sessions: ["claude:1", "codex:x"], lastActive: "2026-09-13T12:00:00.000Z" },
    { path: "/p/b", name: "b", agents: ["claude"], sessions: ["claude:2"], lastActive: null },
  ]);
});

test("projects CLI prints the envelope on an empty home", async () => {
  const { json } = await run(path.join(SCRIPTS, "projects.mjs"), [], { CONDUCTOR_HOME: makeHome() });
  assert.deepEqual(json, { ok: true, projects: [], warnings: [] });
});
