import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, ERROR_CODES, now, home } from "../skills/conductor/scripts/lib/io.mjs";

test("parseArgs reads --key value and bare flags", () => {
  const r = parseArgs(["--id", "claude:12", "--quiet", "--tail", "5", "extra"]);
  assert.deepEqual(r.flags, { id: "claude:12", quiet: true, tail: "5" });
  assert.deepEqual(r.positional, ["extra"]);
});

test("parseArgs treats a trailing flag as true", () => {
  assert.deepEqual(parseArgs(["--all"]).flags, { all: true });
});

test("parseArgs reads --key=value, splitting on the first = only", () => {
  const r = parseArgs(["--id=claude:12", "--text=a=b", "--quiet"]);
  assert.deepEqual(r.flags, { id: "claude:12", text: "a=b", quiet: true });
  assert.deepEqual(parseArgs(["--text="]).flags, { text: "" });
});

test("parseArgs treats everything after a bare -- as positional", () => {
  const r = parseArgs(["--id", "claude:12", "--", "--text", "-C", "x"]);
  assert.deepEqual(r.flags, { id: "claude:12" });
  assert.deepEqual(r.positional, ["--text", "-C", "x"]);
});

test("ERROR_CODES is the spec list, minus the code nothing emits", () => {
  // "unsupported" was in the spec's list but no verb ever returns it: stop's
  // honest no is {ok:true, supported:false}, not a failure.
  assert.deepEqual([...ERROR_CODES], ["not_found","not_live","agent_missing","refused","format_drift","bad_args"]);
});

test("now() and home() honor CONDUCTOR_* overrides", () => {
  process.env.CONDUCTOR_NOW = "12345";
  process.env.CONDUCTOR_HOME = "/tmp/x";
  assert.equal(now(), 12345);
  assert.equal(home(), "/tmp/x");
  delete process.env.CONDUCTOR_NOW;
  delete process.env.CONDUCTOR_HOME;
  assert.ok(now() > 1_700_000_000_000);
});

test("a script run through a symlink still runs its CLI body", async () => {
  const { run, SCRIPTS } = await import("./helpers.mjs");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "link-"));
  const link = path.join(dir, "sessions.mjs");
  fs.symlinkSync(path.join(SCRIPTS, "sessions.mjs"), link);
  const { json } = await run(link, [], { CONDUCTOR_HOME: fs.mkdtempSync(path.join(os.tmpdir(), "h-")) });
  assert.equal(json?.ok, true);
});
