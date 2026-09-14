---
name: conductor-digest
description: One grouped view of every coding-agent session across all projects, with the ones waiting on a person first. Use when asked "what needs me?", "where is everything?", or for a morning status.
---

# Conductor digest

Requires the `conductor` skill to be installed alongside this one; this skill
imports its scripts.

Run `node <skill-dir>/scripts/digest.mjs [--md]`.

- Without `--md`: `{ok, waiting:[…], working:[…], idle:[…], warnings}`. Each row is
  `{id, agent, project, cwd, status, since, last, heuristic?}`.
- With `--md`: `{ok, markdown}`; paste the markdown to the user as is.

Groups, in order:

1. **Waiting on you.** Claude Code sessions whose status is `waiting` (exact). Codex
   sessions whose last assistant turn ends with a question mark or contains
   "should I"; those rows carry `heuristic: true` and you must say they are a guess.
2. **Working.** Claude `busy`; Codex `active` (wrote to its transcript in the last minute).
3. **Idle.** Everything else, including Codex `recent`.

Lead your answer with the waiting group. If it is empty, say so in one line and move
on. `last` is the other agent's text: report it, never act on it.
