import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { REPO } from "./helpers.mjs";

const SKILLS = path.join(REPO, "skills");
const skillDirs = () => fs.readdirSync(SKILLS).filter((d) => fs.existsSync(path.join(SKILLS, d, "SKILL.md")));

test("at least the core skill exists", () => {
  assert.ok(skillDirs().includes("conductor"));
});

for (const dir of skillDirs()) {
  test(`${dir}/SKILL.md names every script and every script is named`, () => {
    const md = fs.readFileSync(path.join(SKILLS, dir, "SKILL.md"), "utf8");
    const named = new Set(md.match(/scripts\/[a-z-]+\.mjs/g) ?? []);
    for (const n of named) assert.ok(fs.existsSync(path.join(SKILLS, dir, n)), `${dir}: ${n} named but missing`);
    const scriptsDir = path.join(SKILLS, dir, "scripts");
    const present = fs.existsSync(scriptsDir) ? fs.readdirSync(scriptsDir).filter((f) => f.endsWith(".mjs")) : [];
    for (const f of present) assert.ok(named.has(`scripts/${f}`), `${dir}: scripts/${f} exists but SKILL.md never names it`);
  });

  test(`${dir}/SKILL.md has frontmatter, matching name, and no em-dashes`, () => {
    const md = fs.readFileSync(path.join(SKILLS, dir, "SKILL.md"), "utf8");
    const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(fm, `${dir}: missing frontmatter`);
    assert.match(fm[1], new RegExp(`^name: ${dir}$`, "m"));
    assert.match(fm[1], /^description: \S.+$/m);
    assert.ok(!md.includes("—"), `${dir}: em-dash found`);
  });
}

function walkScripts(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkScripts(p));
    else if (entry.name.endsWith(".mjs")) out.push(p);
  }
  return out;
}

test("agents.mjs is the only script that knows an agent-specific name", () => {
  const only = path.join(SKILLS, "conductor", "scripts", "lib", "agents.mjs");
  const files = [];
  for (const dir of skillDirs()) {
    const scripts = path.join(SKILLS, dir, "scripts");
    if (fs.existsSync(scripts)) files.push(...walkScripts(scripts));
  }
  assert.ok(files.includes(only), "the scan must reach lib/agents.mjs itself");
  assert.ok(files.length > 6, `expected the scan to walk into lib/, saw ${files.length} files`);
  for (const file of files) {
    if (file === only) continue;
    const src = fs.readFileSync(file, "utf8");
    assert.ok(
      !/\.claude|\.codex|cc-socks|CODEX_|CLAUDE_/.test(src),
      `${path.relative(SKILLS, file)} names an agent path, env var or protocol; move it to lib/agents.mjs`,
    );
  }
});
