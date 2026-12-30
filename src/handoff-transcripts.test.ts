import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-handoff-transcripts-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude");
const { installSessionPlugin } = await import("./fixture-session-plugins.ts");
installSessionPlugin("log");
const { conversationFile } = await import("./conversation.ts");
const { transcriptChain } = await import("./handoff-context.ts");
const { start } = await import("./log.ts");
const { rememberSession } = await import("./task-history.ts");

try {
  const folder = join(home, "expo");
  const linked = join(home, "linked");
  mkdirSync(folder);
  symlinkSync(folder, linked);
  const id = "20261230-120000-transcripts";
  start(id, "Follow the history");
  const transcript = conversationFile("claude", "moved", linked)!;
  mkdirSync(dirname(transcript), { recursive: true });
  writeFileSync(transcript, "");
  const missing = join(home, "missing.jsonl");
  rememberSession(id, { agent: "claude", sessionId: "moved", cwd: linked, startedAt: 1 }, join(home, "old-name", "moved.jsonl"));
  rememberSession(id, { agent: "claude", sessionId: "gone", cwd: linked, startedAt: 2 }, missing);
  assert.deepEqual(transcriptChain(id), [transcript, missing]);
  console.log("ok   a transcript saved under another name of its folder is found, and a missing one keeps its path");
} finally { rmSync(home, { recursive: true, force: true }); }
