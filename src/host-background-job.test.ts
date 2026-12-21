import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unreadAnswers } from "./answers.ts";
import { launchedInPane } from "./fixture-records.ts";
import { lineOf } from "./line.ts";
import { piStateDir } from "../plugins/pi/paths.ts";
import { machineStateDirectory } from "./machine.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { recordDir } from "./session-record.ts";

const home = mkdtempSync(join(tmpdir(), "passe-host-background-job-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "session-host");
const host = adapterFor("session-host");
assert.ok(host.kind === "run");
const inspect = host.inspect;
try {
  const pane = "session-host/machine/box/00000000-0000-4000-8000-000000000001";
  host.inspect = () => ({ phase: "ready", pid: 800, ready: true });
  const startedAt = Date.now();
  const record = launchedInPane(pane, home, "pi", { machine: "box", startedAt });
  const harnessId = "fixture-pi";
  const pid = 801;
  const transcript = join(home, "hosted.jsonl");
  writeFileSync(transcript, [
    { type: "session", id: harnessId, cwd: home },
    { type: "message", id: "one", parentId: null, timestamp: new Date().toISOString(), message: { role: "assistant", content: [], usage: { input: 170000, cacheRead: 30000 } } },
  ].map(entry => JSON.stringify(entry)).join("\n") + "\n");
  writeFileSync(join(recordDir(record.id), "report.json"), JSON.stringify({ harnessId, pid, transcript, activity: "idle", at: startedAt }));
  const dir = machineStateDirectory("box", piStateDir());
  mkdirSync(dir, { recursive: true });
  const state = (childProcess: boolean, sessionId = harnessId, updatedAt = Date.now()) => {
    const path = join(dir, `${pid}.json`);
    writeFileSync(`${path}.tmp`, JSON.stringify({ pid, sessionId, status: "idle", childProcess, updatedAt }));
    renameSync(`${path}.tmp`, path);
  };
  const row = () => {
    const line = lineOf({ processes: { parents: new Map(), args: new Map() }, panes: { live: new Set(), panes: [] }, args: [] });
    const session = line.sessions.find(s => s.recordId === record.id);
    assert.ok(session);
    return session;
  };

  const relay = "20261027-103737-questions";
  mkdirSync(join(home, relay));
  writeFileSync(join(home, relay, "meta.json"), JSON.stringify({ accepted: new Date(startedAt - 1000).toISOString() }));
  const conversation = { agent: "pi" as const, sessionId: harnessId };
  unreadAnswers(conversation, [relay], undefined);
  assert.deepEqual(unreadAnswers(conversation, [], undefined), [relay]);
  assert.equal(row().unread, undefined, "a later assistant message clears the handoff hold");
  assert.equal(row().context, 200000, "hosted pi usage reaches the handoff watcher");
  assert.equal(row().bucket, "idle");
  state(true, "other-pi");
  assert.equal(row().bucket, "idle", "ignore a different session with the same PID");
  state(true, harnessId, startedAt - 60_000);
  assert.equal(row().bucket, "idle", "ignore state from before the hosted run");
  state(true);
  const working = row();
  assert.deepEqual([working.bucket, working.backgroundJob], ["working", true]);
  assert.match(working.detail, /waiting on background job$/);
  state(false);
  assert.equal(row().bucket, "idle", "child exit clears the job without another turn or host report");
} finally {
  host.inspect = inspect;
  rmSync(home, { recursive: true, force: true });
}
