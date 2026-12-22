import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "./line.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-pending-stop-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests, relayFixture } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
(await import("./waiting.ts")).useWakeConditions([relayFixture.wakeCondition]);
const { archive, archiveCaller, settleArchiving } = await import("./archive.ts");
const { parkCaller, settleParking } = await import("./parking.ts");
const messages = await import("../plugins/waiting/messages.ts");
const { waitingApi, waitingSend } = await import("./waiting-host.ts");
const askToParkOnRelay = (one: Session, round: string, later: Parameters<typeof waitingSend>[0]) => relayFixture.askToParkOnRelay(waitingApi(), one, round, waitingSend(later));
const { keyOf, read } = await import("./parked.ts");
const { beginLeaving, changeState, readRecord } = await import("./session-record.ts");
const { ensureRecord } = await import("./record-steps.ts");

let pid = 4000;
function session(worktree: string): Session {
  const cwd = join(home, worktree);
  mkdirSync(cwd, { recursive: true });
  const row: Session = { agent: "pi", sessionId: `s-${++pid}`, pid, worktree, cwd, address: `w:@1.%${pid}`, first: false, status: "idle", bucket: "idle", name: worktree, detail: "", steps: [], tooFull: false };
  return { ...row, recordId: ensureRecord(row).id };
}
const entry = { cause: "test", by: "check" as const };
const ok = async () => ({ ok: true as const });
const noClose = () => assert.fail("a stale request must not close a session");
const round = "20261201-130000-which";
const row = session("relay");
const id = row.recordId!;
const pending = () => read(keyOf(row.cwd));
assert.ok((await askToParkOnRelay(row, round, async () => {
  const step = readRecord(id)?.leaving;
  assert.equal(step?.intent, "schedule");
  assert.equal(step?.step, "asked");
  assert.equal(step?.detail?.round, round);
  assert.equal(step?.askedAt, pending()?.askedAt);
  assert.equal(pending()?.recordId, id);
  return ok();
})).ok);
assert.equal((await askToParkOnRelay(row, "different", async () => assert.fail("a refused request must not send"))).ok, false);
assert.deepEqual(pending()?.wake, { relay: round });
assert.ok(parkCaller(row, "Handoff note").ok);
assert.equal(readRecord(id)?.leaving?.step, "noted");
assert.ok(changeState(id, "live", entry).ok);
assert.equal(pending(), undefined, "abandonment drops even a noted park before settlement");

const refused = await askToParkOnRelay(row, round, async () => ({ ok: false, why: "pane gone" }));
assert.equal(refused.ok, false);
assert.equal(readRecord(id)?.state, "live");
assert.equal(pending(), undefined);

assert.ok((await askToParkOnRelay(row, round, ok)).ok);
assert.deepEqual(await settleParking({ sessions: [{ ...row, request: { onScreen: false, round: "new" } }], close: noClose }), []);
assert.equal(readRecord(id)?.state, "live", "moving past the request releases the step as well as the wake");
assert.ok(beginLeaving(id, { intent: "handoff", within: 60_000, by: "command" }, entry).ok);
assert.equal((await askToParkOnRelay(row, round, async () => assert.fail())).ok, false);
assert.equal(parkCaller(row, "Late note").ok, false);
assert.equal(readRecord(id)?.leaving?.step, "asked");
assert.equal(pending(), undefined);

for (const mode of ["park", "archive", "close"]) {
  const source = session(mode);
  if (mode === "park") {
    assert.ok((await askToParkOnRelay(source, round, ok)).ok);
    assert.ok(parkCaller(source, "Ready").ok);
  } else {
    assert.ok((await archive(source, ok, mode === "close")).ok);
    assert.ok(archiveCaller(source, "Ready").ok);
  }
  const replacement = session(mode);
  const sessions = [replacement];
  assert.deepEqual(await settleParking({ sessions, close: noClose }), []);
  assert.deepEqual(await settleArchiving({ sessions, close: noClose }), []);
  assert.equal(read(keyOf(source.cwd)), undefined);
  assert.equal(readRecord(source.recordId!)?.state, "live");
  assert.equal(readRecord(replacement.recordId!)?.state, "live");
  assert.ok(existsSync(source.cwd));
}

const expired = session("expired");
assert.ok((await archive(expired, ok)).ok);
const deadline = readRecord(expired.recordId!)!.leaving!.deadline;
assert.ok(beginLeaving(expired.recordId!, { intent: "restart", within: 1000, by: "window" }, entry, deadline + 1).ok);
assert.equal(read(keyOf(expired.cwd)), undefined, "replacing an expired archive drops the request immediately");

const finished = session("finished");
assert.ok((await askToParkOnRelay(finished, round, ok)).ok);
assert.ok(changeState(finished.recordId!, "parked", entry).ok);
assert.equal((await settleParking({ sessions: [], close: noClose, alive: () => false })).length, 1);
assert.ok(changeState(finished.recordId!, "ended", entry).ok);
const settled = read(keyOf(finished.cwd));
assert.ok(settled?.parkedAt);
assert.deepEqual(settled.wake, { relay: round }, "completion by the checker preserves the wake through settlement");

console.log("ok   pending park and archive requests follow only their owning step and worktree session");
