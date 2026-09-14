#!/usr/bin/env node
// Dev-only: run sessions against the real machine and print what conductor sees.
import { listSessions } from "../skills/conductor/scripts/sessions.mjs";
import { VERIFIED } from "../skills/conductor/scripts/lib/agents.mjs";
import { spawnSync } from "node:child_process";

const ver = (bin, args) => { const r = spawnSync(bin, args, { encoding: "utf8" }); return r.error ? "missing" : (r.stdout || r.stderr).trim().split("\n")[0]; };
console.error(`verified against claude ${VERIFIED.claudeCode}, codex ${VERIFIED.codexCli} on ${VERIFIED.date}`);
console.error(`this machine: claude "${ver("claude", ["--version"])}", codex "${ver("codex", ["--version"])}"`);
const r = await listSessions({ agent: "all", all: true });
console.log(JSON.stringify(r, null, 2));
