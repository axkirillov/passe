import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs, { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as pause } from "node:timers/promises";

import { workerLine, withLinks, type LineScan } from "./line.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { parkedDir } from "./paths.ts";
import { piLastWords } from "./fixture-pi-sessions.ts";
import { hostAddress, inspectHosts } from "./session-host.ts";
import { changeState, createRecord } from "./session-record.ts";

const home = mkdtempSync(join(tmpdir(), "passe-line-cost-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "session-host");
const host = adapterFor("session-host");
assert.ok(host.kind === "run");
const { inspect, inspectAsync } = host;
const { realpathSync, readFileSync, readdirSync } = fs;
const addresses = Array.from({ length: 11 }, () => hostAddress(randomUUID(), "box"));
const controller = new AbortController();
const input: LineScan = { processes: { parents: new Map(), args: new Map() }, panes: { live: undefined, panes: [] }, args: [] };
const transcript = join(home, "hosted.jsonl");
const message = (id: string) => JSON.stringify({ type: "message", id, message: { role: "assistant", content: id } }) + "\n";
const entry = { cause: "fixture", by: "window" as const };
try {
  host.inspect = () => ({ phase: "ended" });
  delete host.inspectAsync;
  assert.equal((await inspectHosts([addresses[0]], controller.signal)).states.get(addresses[0])?.phase, "ended", "legacy run adapters keep their synchronous inspector");
  let started = 0;
  host.inspectAsync = async (_address, signal) => {
    started++;
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return { phase: "ended" };
  };
  const aborted = inspectHosts(addresses, controller.signal);
  assert.equal(started, 4, "a slow guest cannot start an unbounded number of commands");
  controller.abort();
  await assert.rejects(aborted, { name: "AbortError" });
  assert.equal(started, 4, "a cancelled batch cannot dispatch more commands or return partial exit evidence");

  let active = 0, peak = 0, calls = 0;
  host.inspectAsync = async address => {
    calls++;
    peak = Math.max(peak, ++active);
    await pause();
    active--;
    if (address === addresses.at(-1)) throw new Error("offline");
    return { phase: "ready", pid: 800 + addresses.indexOf(address) };
  };
  const { states } = await inspectHosts([...addresses, addresses[0]], new AbortController().signal);
  assert.equal(peak, 4);
  assert.equal(calls, addresses.length, "each run address gets one probe per batch");
  assert.equal(states.get(addresses.at(-1)!)?.phase, "outcome-unknown");
  assert.equal(states.get(addresses[3])?.pid, 803);

  writeFileSync(transcript, JSON.stringify({ type: "session", id: "live", cwd: home }) + "\n" + message("first"));
  const record = createRecord({ origin: "launched", agent: "pi", state: "live", harnessId: "live", transcript,
    run: { worktree: home, pane: addresses[0], machine: "box", startedAt: 1 } }, entry);
  let resolutions = 0, bodies = 0, listings = 0;
  fs.realpathSync = Object.assign(((...args: Parameters<typeof realpathSync>) => {
    if (args[0] === home) resolutions++;
    return realpathSync(...args);
  }) as typeof realpathSync, { native: realpathSync.native });
  fs.readFileSync = ((...args: Parameters<typeof readFileSync>) => {
    if (args[0] === transcript) bodies++;
    return readFileSync(...args);
  }) as typeof readFileSync;
  fs.readdirSync = ((...args: Parameters<typeof readdirSync>) => {
    if (args[0] === parkedDir()) listings++;
    return readdirSync(...args);
  }) as typeof readdirSync;
  syncBuiltinESMExports();
  const scan = async () => withLinks(await workerLine(input, () => {}));
  assert.equal((await scan()).sessions[0]?.lastWords, "first");
  assert.equal(resolutions, 1, "routing, row labels, parked exclusions and links share the worktree lookup");
  assert.equal(listings, 1, "parked and scheduled rows use the same directory listing");
  assert.equal((await scan()).sessions[0]?.lastWords, "first");
  appendFileSync(transcript, message("second"));
  assert.equal((await scan()).sessions[0]?.lastWords, "second");
  assert.equal(bodies, 1, "active hosted transcripts are not reread in full, even without local pane transcripts");
  assert.ok(changeState(record.id, "ended", entry).ok);
  assert.equal((await scan()).sessions.length, 0);
  assert.equal(piLastWords(transcript), "second");
  assert.equal(bodies, 2, "the transcript leaves the cache with its host");
} finally {
  Object.assign(host, { inspect, inspectAsync });
  Object.assign(fs, { realpathSync, readFileSync, readdirSync });
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
