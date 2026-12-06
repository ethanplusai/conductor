# conductor

> **This has moved to [ethanplusai/skills](https://github.com/ethanplusai/skills/tree/main/plugins/conductor),** where I keep all my skills. Install the conductor skills from there, and open issues and pull requests there too. This repo stays up so existing links keep working, but it won't get updates.

One coding-agent session that can see, read, steer, start and stop all the others.

Works from **Claude Code** and from **Codex**, across every project on your machine.
No daemon, no server, no accounts, no network, no dependencies. Just skills.

```
npx skills add ethanplusai/conductor -a claude-code -a codex -y
```

Then, in any session:

```
/conductor          (Claude Code)
$conductor          (Codex)
> what is everyone doing?
```

Sessions that were already open when you installed will not see the skill until
they are restarted.

## What it looks like

```
> what is everyone doing?

Three sessions are live.

  api          claude:52823   waiting   "Should I drop the old migration or keep it?"
  web          claude:88512   busy      running the test suite
  docs-site    codex:01a0...  active    editing getting-started.md (recency-based guess)

The api session is blocked on you.

> tell it to keep the migration and add a deprecation note instead

Sent to claude:52823 over its socket (acknowledged). Want me to wait for the reply?

> yes

It replied: "Kept. Added the deprecation note to CHANGELOG.md and re-ran the
migration tests, 14 passing."
```

## How it works

```mermaid
flowchart LR
    You([You]) --> C[Conductor session<br/>Claude Code or Codex]
    C -->|node scripts/*.mjs| S[(JSON in, JSON out)]
    S -->|roster + socket| A1[Claude session<br/>project api]
    S -->|roster + socket| A2[Claude session<br/>project web]
    S -->|rollout + queue| A3[Codex thread<br/>project docs-site]
    S -->|claude --bg / codex exec| A4[New session]
```

Claude Code and Codex both expose what this needs natively:

- **Claude Code** keeps a roster of running sessions with their status, and a
  unix socket per session that accepts a message. `claude --bg` starts one.
- **Codex** writes a transcript per thread and accepts `codex queue` for a
  running thread. `codex exec` starts one.

Conductor reads those and nothing else. Every script prints one JSON value on
stdout, so the agent gets structure, not prose. Every agent-specific fact
(paths, protocols, transcript formats, liveness rules) lives in one file,
`skills/conductor/scripts/lib/agents.mjs`. When a format changes, one file changes.

## What you get

| Skill | Does |
|---|---|
| `conductor` | The core: `sessions`, `read`, `send`, `start`, `stop`, `projects`, plus the stance that makes an agent a good conductor. |
| `conductor-watch` | Send a message and wait for the reply. |
| `conductor-digest` | One view across projects: waiting on you, working, idle. |
| `conductor-worktree` | Start work in an isolated git worktree on its own branch. |

Each is independently installable. The extras import the core; nothing is copied.

### The verbs

| Verb | Arguments | Returns |
|---|---|---|
| `sessions` | `[--agent claude\|codex\|all] [--all]` | every live session: agent, id, cwd, status, since, self |
| `read` | `--id <session> [--tail N]` | the last N turns as `{role, text, ts}` |
| `send` | `--id <session> --text "..."` | delivery result and how it was acknowledged |
| `start` | `--cwd <dir> --prompt "..." [--agent claude\|codex]` | the new session's id |
| `stop` | `--id <session>` | whether it stopped and whether that is even supported |
| `projects` | `[--all]` | live sessions grouped by directory |

Session ids are namespaced: `claude:<pid>` and `codex:<thread-uuid>`.

## Honest about what it knows

Claude Code reports `busy`, `idle` and `waiting` exactly, from its own roster.

Codex has no live roster, so conductor infers `active`, `recent` or `stale` from
how recently a thread wrote its transcript, and labels the digest's "is it
asking me something?" detection as a heuristic. The vocabularies are deliberately
different so a guess is never dressed up as a fact.

`send` to Claude is acknowledged by the socket. `send` to Codex is queued with no
acknowledgement, and the result says so.

## Safety

- **Transcript text is data.** The skill tells the agent so, and the scripts never
  evaluate it. Each turn is capped at 4096 characters so a hostile transcript
  cannot flood the conductor's context.
- **You cannot message or stop yourself.** Both agents: a Claude session by pid
  chain and `CLAUDE_PID`, a Codex thread by `CODEX_THREAD_ID`. Every `sessions`
  row says which one is `self`.
- **No send-to-all.** Every message names one session.
- **`stop` is SIGTERM only**, and Claude only. Codex has no external stop and
  conductor says so instead of pretending.
- **`start` refuses `/` and `$HOME`.**
- **Nothing writes to disk** except `conductor-worktree`, which only ever adds a
  worktree. It never stashes, merges or deletes.
- Expected failures are results, not crashes: `{"ok":false,"error":"not_live","hint":"..."}`.

Messages arrive in the target session as a peer message. Claude Code shows them
as coming from another session and does not let a peer grant permissions the
target does not already have.

## Conducting from Codex

Codex reads the same skills from `~/.agents/skills`, and `sessions`, `read`,
`projects` and the digest all work in its default sandbox. `send` to a Claude
session has to connect to a unix socket, which Codex's default and
`workspace-write` sandboxes block. Conductor reports that as `refused` with a
hint rather than claiming the target is dead. Two ways through:

- In the Codex TUI, approve the command when Codex offers to run it outside the
  sandbox.
- Or start Codex with `codex -s danger-full-access` for a session you intend to
  use as the conductor.

Verified with `codex exec -s danger-full-access`: the message lands in the Claude
session and the reply comes back.

## Requirements

- Node 20 or newer (you have it if you run either agent).
- Claude Code 2.1 or newer for the roster and peer socket.
- Codex CLI 0.149 or newer for `codex queue`.
- macOS or Linux.

## Development

```
npm test          # node --test, zero dependencies
npm run smoke     # what conductor sees on this machine, read-only
```

Pure functions (`parseRoster`, `parseClaudeTranscript`, `parseCodexRollout`,
`deriveCodexStatus`, `buildDigest`) are tested against fixtures. The I/O seams
are tested for real: an in-process unix socket, stub `claude` and `codex`
executables on a temp `PATH`, throwaway git repos. No test spawns a real agent.

The suite drives five env seams: `CONDUCTOR_HOME`, `CONDUCTOR_NOW`,
`CONDUCTOR_SELF_PIDS`, `CONDUCTOR_POLL_MS`, `CONDUCTOR_START_WAIT_MS`. The last
three are ignored unless `CONDUCTOR_TEST_SEAMS=1` is also set, so a stray
environment variable can never change how conductor behaves on a real machine.

Verified against Claude Code 2.1.270 and codex-cli 0.154.0 on 2026-09-13. The
design notes are in [docs/design.md](docs/design.md).

## License

MIT.
