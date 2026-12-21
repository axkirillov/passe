import "./fixture-profiles.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { ancestorSession, askCwd, askOwner, taggedSession, descendsFrom, expoReasonOf, expoRound, parse, readMessage, runSessionCli, splitMessage, taskDoneMessage } from "./session-cli.ts";
import type { Session } from "./line.ts";

assert.deepEqual(parse(["handoff", "--message", "m.md", "--repo", "/repo", "--create-work-tree=semantic-name"]), { action: "handoff", message: "m.md", repo: "/repo", create: "semantic-name" });
assert.deepEqual(parse(["handoff", "--message=m.md"]), { action: "handoff", message: "m.md" });
assert.throws(() => parse(["handoff"]), /--message <file\.md>/);
assert.deepEqual(parse(["move", "/worktree"]), { action: "move", target: "/worktree" });
assert.deepEqual(parse(["open", "/worktree", "--agent=pi", "--resume", "session"]), { action: "open", target: "/worktree", agent: "pi", resume: "session" });
assert.deepEqual(parse(["start", "--repo", "/repo", "--create-work-tree", "semantic-name"]), { action: "start", repo: "/repo", create: "semantic-name" });
for (const args of [["start"], ["start", "/worktree"], ["start", "--repo=/repo", "--create-work-tree=name", "--agent=pi"], ["handoff", "--create-work-tree", "name"], ["open"], ["move"], ["open", "/one", "/two"], ["move", "/worktree", "--message=x"], ["handoff", "--message=x", "--resume=s"], ["handoff", "--message=x", "--agent=unknown"], ["handoff", "--message=x", "--repo"], ["handoff", "--message=x", "--repo=/one", "--repo=/two"], ["handoff", "--message=x", "--unknown"], ["handoff", "--message=a", "--message=b"]]) assert.throws(() => parse(args));
const source = { pid: 5, sessionId: "source" } as Session;
const unrelated = { pid: 12, sessionId: "other" } as Session;
const ready = { ...source, recordId: "20261124-120000-src1" };
for (const onScreen of [true, false]) {
  const waiting = { ...ready, request: { queued: "ticket", onScreen } };
  assert.equal(askOwner("done", waiting), waiting);
  assert.equal(askOwner("merge", waiting), waiting);
}
assert.equal(askOwner("done", ready), ready);
assert.equal(ancestorSession(9, new Map([[9, 8], [8, 5]]), [unrelated, source]), source);
assert.equal(ancestorSession(9, new Map([[9, 8], [8, 9]]), [source]), undefined);
assert.equal(ancestorSession(9, new Map([[9, 1]]), [source]), undefined);
const guest = { ...source, machine: "linux", address: "session-host/machine/linux/6265fa19-99ad-4b56-a2de-c86de49a4b06" };
assert.equal(ancestorSession(9, new Map([[9, 5]]), [source, guest]), source);
assert.equal(ancestorSession(9, new Map([[9, 5]]), [guest]), undefined, "a guest PID cannot own a local caller");
const harnesses = new Map([["20261124-120000-src1", "source"], ["20261124-120000-gone", "ended"]]);
const harnessOf = (record: string) => harnesses.get(record);
assert.equal(taggedSession("20261124-120000-src1", [unrelated, source], harnessOf), source);
assert.equal(taggedSession("20261124-120000-gone", [unrelated, source], harnessOf), undefined);
assert.equal(taggedSession(undefined, [unrelated, source], harnessOf), undefined);
assert.equal(descendsFrom(9, 5, new Map([[9, 8], [8, 5], [5, 1]])), true);
assert.equal(descendsFrom(9, 9, new Map([[9, 8], [8, 1]])), false, "a process is not its own expo");
assert.equal(descendsFrom(9, 5, new Map([[9, 8], [8, 1]])), false);
assert.equal(descendsFrom(9, 5, new Map([[9, 8], [8, 9]])), false);
assert.equal(descendsFrom(9, 1, new Map([[9, 1]])), false, "launchd adopting a process does not make it the expo's");
delete process.env.PASSE_TASK_ROUND;
assert.throws(() => expoRound(), /no task round/);
assert.throws(() => expoRound(process.pid, "passe expo done"), /^Error: passe expo done is for the expo of a task/);
assert.equal(expoReasonOf(["done", "--reason", " Already running as feat/x. "]), "Already running as feat/x.");
assert.equal(expoReasonOf(["done", "--reason=Not a task."]), "Not a task.");
for (const args of [[], ["done"], ["done", "--reason"], ["done", "--reason", " "], ["done", "--reason=", ""], ["end", "--reason", "x"], ["done", "x"], ["done", "--reason", "a", "b"]]) assert.throws(() => expoReasonOf(args), /passe expo done --reason/);
const dir = mkdtempSync(join(tmpdir(), "session-cli-"));
try {
  const note = join(dir, "note.md");
  writeFileSync(note, "Pick up at the wiring.\n");
  assert.equal(readMessage(note), "Pick up at the wiring.\n");
  writeFileSync(join(dir, "blank.md"), " \n");
  assert.throws(() => readMessage(join(dir, "blank.md")), /empty/);
  assert.throws(() => readMessage(join(dir, "missing.md")), /ENOENT/);
  assert.deepEqual(splitMessage(["test -f x", "--message", note], "usage"), { rest: ["test -f x"], message: "Pick up at the wiring.\n" });
  assert.deepEqual(splitMessage([`--message=${note}`], "usage"), { rest: [], message: "Pick up at the wiring.\n" });
  for (const args of [[], ["--message"], ["--message", note, "--message", note], ["--message="]]) assert.throws(() => splitMessage(args, "usage"), /usage/);
  assert.equal(taskDoneMessage(["done", "--message", note]), "Pick up at the wiring.\n");
  assert.equal(taskDoneMessage(["done", `--message=${note}`]), "Pick up at the wiring.\n");
  assert.equal(taskDoneMessage(["done", note]), "Pick up at the wiring.\n");
  assert.throws(() => taskDoneMessage(["done", "--message", join(dir, "blank.md")]), /empty/);
  for (const args of [[], ["other", note], ["done"], ["done", "--message"], ["done", "--message="], ["done", "--message", "--other"], ["done", "--help"], ["done", note, note]]) {
    assert.throws(() => taskDoneMessage(args), /passe task done --message/);
  }
  assert.equal(askCwd(dir, note), dir);
  assert.equal(askCwd(join(dir, "gone"), note), dir);
  assert.equal(askCwd(join(dir, "gone"), join(dir, "missing", "ask.md")), homedir());
  assert.equal(await runSessionCli(["done", note]), 1);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log("one-call CLI validation, message files, caller attribution and expo ancestry passed");
