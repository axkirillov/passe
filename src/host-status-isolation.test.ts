import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunAdapter } from "./plugin-api.ts";

const home = mkdtempSync(join(tmpdir(), "passe-host-status-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "session-host");
const { workerLine } = await import("./line.ts");
const { adapterFor } = await import("./multiplexer-plugins.ts");
const { hostAddress, inspectHosts } = await import("./session-host.ts");
const { createRecord } = await import("./session-record.ts");
const { doneTarget, endTargetOf } = await import("./done-target.ts");
const { doneFace } = await import("../plugins/done-card/index.ts");
const targetFace = (target: Parameters<typeof endTargetOf>[0]) => doneFace(endTargetOf(target));
const { slowHostChanges } = await import("./slow-log.ts");
const { expoCandidates, verdict } = await import("./expo.ts");
const { roundDir } = await import("./paths.ts");

const host = adapterFor("session-host");
assert.ok(host.kind === "run");
const { inspect, inspectAsync } = host;

async function expoInspection(host: RunAdapter) {
  const addresses = Array.from({ length: 7 }, () => hostAddress(randomUUID()));
  const names = addresses.map((address, n) => {
    const name = `expo-${n}`;
    mkdirSync(roundDir(name), { recursive: true });
    writeFileSync(join(roundDir(name), "expo.json"), JSON.stringify({ pid: process.pid, sessionId: name, started: 1000, cwd: home, address }));
    return name;
  });
  let probing = 0;
  let most = 0;
  host.inspect = () => assert.fail("expos are not inspected one after another");
  host.inspectAsync = async (address) => {
    most = Math.max(most, ++probing);
    await new Promise(resolve => setTimeout(resolve, 5));
    probing--;
    return address === addresses[0] ? { phase: "ended", ready: false } : { phase: "ready", ready: true };
  };
  const observed = await expoCandidates(names);
  assert.equal(most, 4, "waiting expos are checked four at a time");
  assert.deepEqual(observed.map(one => one.sessionId), names);
  assert.deepEqual(observed.map(one => one.hostPhase), ["ended", ...Array(6).fill("ready")]);
  assert.equal(verdict(observed[0]!), "exited");

  host.inspectAsync = (_address, signal) => new Promise((_resolve, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  const stalled = await expoCandidates(names, 50);
  assert.ok(stalled.every(one => one.hostPhase === "outcome-unknown"), "an expo that does not answer in time does not fail the inventory");
  assert.ok(stalled.every(one => verdict(one) === "running"), "a missing answer is not proof that an expo exited");
  host.inspect = inspect;
  for (const name of names) rmSync(roundDir(name), { recursive: true });
}
const entry = { cause: "fixture", by: "window" as const };
const local = hostAddress(randomUUID());
const guests = Array.from({ length: 6 }, () => hostAddress(randomUUID(), "box"));
const localPid = 4242;
const guestProbes: AbortSignal[] = [];

function hostedRecord(address: string, pid: number, machine?: string) {
  const worktree = mkdtempSync(join(home, "tree-"));
  const harnessId = randomUUID();
  const transcript = join(worktree, "session.jsonl");
  writeFileSync(transcript, JSON.stringify({ type: "session", id: harnessId, cwd: worktree }) + "\n" +
    JSON.stringify({ type: "message", id: "said", message: { role: "assistant", content: "Delivered the change." } }) + "\n");
  return createRecord({ origin: "launched", agent: "pi", state: "live", harnessId, transcript,
    run: { worktree, pane: address, ...(machine ? { machine } : {}), pid, startedAt: Date.now() } }, entry);
}

try {
  await expoInspection(host);
  host.inspectAsync = async (address, signal) => {
    if (address === local) return { phase: "ready", ready: true, pid: localPid };
    guestProbes.push(signal);
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
  };

  const mixed = await inspectHosts([...guests, local], undefined, 200);
  assert.equal(mixed.states.get(local)?.phase, "ready", "a local host queued behind a stalled guest still gets its answer");
  assert.deepEqual(mixed.states.get(guests[0]), { phase: "outcome-unknown", reason: "box did not answer the status check within 0.2 s" });
  assert.equal(guestProbes.length, 4, "a stalled guest still runs at most four probes at a time");
  assert.ok(guestProbes.every(signal => signal.aborted), "the stalled guest probes are cancelled at the budget");
  assert.deepEqual(mixed.slow.map(({ place, unanswered }) => ({ place, unanswered })), [{ place: "box", unanswered: guests.length }]);

  const cancelled = new AbortController();
  const pending = inspectHosts([...guests, local], cancelled.signal, 60_000);
  cancelled.abort();
  await assert.rejects(pending, { name: "AbortError" }, "a cancel from the caller still discards the whole batch");

  const source = hostedRecord(local, localPid);
  const stalled = guests.map((address, n) => hostedRecord(address, 900 + n, "box"));
  guestProbes.length = 0;
  const began = Date.now();
  const line = await workerLine({ processes: { parents: new Map(), args: new Map() }, panes: { live: undefined, panes: [] }, args: [] }, () => {});
  assert.ok(Date.now() - began < 6_000, "the line is read within the window's freshness limit");
  assert.equal(line.slowHosts?.[0]?.place, "box", "diagnostics name the slow guest");
  assert.equal(line.slowHosts?.[0]?.unanswered, guests.length);
  assert.equal(line.hostFacts?.[stalled[0]!.id]?.reason, "box did not answer the status check within 5 s");

  const target = doneTarget(source.harnessId!, source.id, line.sessions);
  assert.equal(target.kind, "source", "the healthy local session is the one confirmed live session");
  const face = targetFace(target);
  assert.equal(face.buttons[0]?.label, "Done");
  assert.notEqual(face.buttons[0]?.disabled, true, "the Done card for the local session stays usable");

  const guestTarget = doneTarget(stalled[0]!.harnessId!, stalled[0]!.id, line.sessions);
  assert.equal(guestTarget.kind, "unavailable", "a session whose host did not answer is never confirmed live");
  assert.equal(targetFace(guestTarget).buttons[0]?.disabled, true);

  const known = new Set<string>();
  assert.deepEqual(slowHostChanges(line.slowHosts ?? [], known).slowed.map(h => h.place), ["box"]);
  assert.deepEqual(slowHostChanges(line.slowHosts ?? [], known), { slowed: [], recovered: [] }, "a host that stays slow is reported once");
  assert.deepEqual(slowHostChanges([], known), { slowed: [], recovered: ["box"] });
  console.log("ok   a stalled guest leaves the local Done card usable, never confirms its own runs and is named once in diagnostics");
} finally {
  Object.assign(host, { inspect, inspectAsync });
  rmSync(home, { recursive: true, force: true });
}
