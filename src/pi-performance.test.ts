import assert from "node:assert/strict";
import fs, { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Processes } from "./line.ts";
import { piSessions, piTranscript } from "../plugins/pi/sessions.ts";
import type { Pane } from "./tmux.ts";
import { condense, labelOf } from "./transcript.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-pi-performance-")));
const root = join(home, "sessions");
const cwd = join(home, "tree");
const originalList = fs.readdirSync;
const originalRealpath = fs.realpathSync;
const originalRead = fs.readFileSync;
const originalReadBytes = fs.readSync;
const processes: Processes = { parents: new Map(), args: new Map([[100, "pi"], [200, "pi"]]) };
let listings = 0;
let paths = 0;
let reads = 0;

try {
  mkdirSync(root);
  mkdirSync(cwd);
  symlinkSync(cwd, join(home, "alias"));
  const text = `**Start**\n${"word ".repeat(200)}\nLast line`;
  const input = { command: "x".repeat(200), ignored: "x".repeat(100_000) };
  const rows = [
    { type: "session", id: "first", cwd },
    { type: "model_change", id: "m", provider: "fixture", modelId: "fixture-model" },
    { type: "thinking_level_change", id: "e", parentId: "m", thinkingLevel: "high" },
    { type: "message", id: "a", parentId: "e", message: { role: "assistant", usage: { input: 100, cacheRead: 10 }, content: [
      { type: "thinking", thinking: "x".repeat(100_000) },
      { type: "text", text },
      { type: "toolCall", id: "call", name: "bash", arguments: input },
    ] } },
  ];
  const file = join(root, "first.jsonl");
  writeFileSync(file, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  const second = join(root, "second.jsonl");
  writeFileSync(second, JSON.stringify({ type: "session", id: "second", cwd: join(home, "alias") }) + "\n");
  const panes: Pane[] = [
    { pid: 100, target: "first-pane", cwd, journalTranscript: file },
    { pid: 200, target: "second-pane", cwd, journalTranscript: second },
  ];
  for (let i = 0; i < 100; i++) {
    const path = join(root, `old-${i}.jsonl`);
    writeFileSync(path, JSON.stringify({ type: "session", id: `old-${i}`, cwd: join(home, `old-${i}`) }) + "\n");
    utimesSync(path, 1, 1);
  }
  fs.readdirSync = ((...args: Parameters<typeof fs.readdirSync>) => {
    listings++;
    return originalList(...args);
  }) as typeof fs.readdirSync;
  fs.realpathSync = Object.assign(((...args: Parameters<typeof fs.realpathSync>) => {
    paths++;
    return originalRealpath(...args);
  }) as typeof fs.realpathSync, { native: originalRealpath.native });
  fs.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
    reads++;
    return originalRead(...args);
  }) as typeof fs.readFileSync;
  fs.readSync = ((...args: Parameters<typeof fs.readSync>) => {
    reads++;
    return originalReadBytes(...args);
  }) as typeof fs.readSync;
  syncBuiltinESMExports();

  const scan = () => piSessions(processes, panes, root);
  const first = scan()[0]!;
  assert.equal(listings, 0, "explicit paths never list transcript history");
  assert.equal(paths, 0, "explicit paths do not resolve unrelated worktrees");
  assert.equal(first.tail.lastWords, condense(text));
  assert.equal(first.tail.steps[0]!.label, labelOf("bash", input, cwd));
  assert.equal(first.status, "shell");
  assert.equal(first.tail.context, 110);
  reads = 0;
  assert.equal(scan()[0]!.tail, first.tail, "unchanged transcripts reuse their computed summary");
  assert.equal(reads, 0, "unchanged transcripts do not reread any bytes");
  panes[0] = { ...panes[0]!, target: "replacement-pane" };
  assert.equal(scan()[0]!.address, "replacement-pane", "pane state is never cached in the transcript summary");

  const result = JSON.stringify({ type: "message", id: "r", parentId: "a", message: { role: "toolResult", toolCallId: "call", content: [{ type: "text", text: "x".repeat(100_000) }] } });
  appendFileSync(file, result.slice(0, 40));
  assert.equal(scan()[0]!.status, "shell", "a partial write preserves the last complete reading");
  appendFileSync(file, result.slice(40) + "\n");
  const answered = scan()[0]!;
  assert.equal(answered.status, "busy");
  assert.equal(answered.tail.steps[0]!.running, false);
  appendFileSync(file, JSON.stringify({ type: "compaction", id: "c", parentId: "r" }) + "\n");
  assert.equal(scan()[0]!.tail.context, undefined, "compaction invalidates old context use");
  appendFileSync(file, JSON.stringify({ type: "message", id: "fork", parentId: "e", message: { role: "assistant", content: [{ type: "text", text: "New branch" }] } }) + "\n");
  const forked = scan()[0]!;
  assert.equal(forked.tail.lastWords, "New branch");
  assert.deepEqual(forked.tail.steps, []);
  assert.equal(forked.tail.effort, "high");
  assert.equal(forked.tail.model, "fixture-model");

  const oldStat = statSync(file);
  const replacement = join(root, "replacement.jsonl");
  writeFileSync(replacement, readFileSync(file, "utf8").replace('"first"', '"other"'));
  utimesSync(replacement, oldStat.atime, oldStat.mtime);
  renameSync(replacement, file);
  assert.equal(scan()[0]!.sessionId, "other", "atomic replacement with unchanged size and mtime is detected");
  const sameSize = statSync(file);
  writeFileSync(file, readFileSync(file, "utf8").replace('"other"', '"third"'));
  utimesSync(file, sameSize.atime, sameSize.mtime);
  assert.equal(scan()[0]!.sessionId, "third", "in-place same-size edits with restored mtime are detected");
  assert.equal(piTranscript("third", root), file);
  assert.equal(piTranscript("first", root), undefined);

  paths = 0;
  const unbound = piSessions(processes, panes.map(({ journalTranscript, ...pane }) => ({ ...pane, startedAt: 10_000 })), root);
  assert.deepEqual(new Set(unbound.map(session => session.sessionId)), new Set(["third", "second"]));
  assert.equal(paths, 2, "only the candidate worktree and its alias need resolving");
  paths = 0;
  const absent = piSessions(processes, [{ ...panes[0], journalTranscript: undefined, cwd: home, startedAt: 10_000 }], root);
  assert.equal(absent[0]?.status, "starting");
  assert.equal(paths, 3, "a missing match does not probe the worktrees of older transcripts");

  piSessions({ ...processes, args: new Map() }, [], root);
  reads = 0;
  scan();
  assert.ok(reads > 0, "transcript bodies are released when their sessions leave the line");
  rmSync(file);
  assert.equal(scan()[0]!.status, "starting", "a deleted explicit path never borrows another transcript");
  console.log("ok   pi scans reuse summaries, skip unrelated history, release ended sessions and track writes and forks");
} finally {
  fs.readdirSync = originalList;
  fs.realpathSync = originalRealpath;
  fs.readFileSync = originalRead;
  fs.readSync = originalReadBytes;
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
