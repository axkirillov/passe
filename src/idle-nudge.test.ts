import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Session } from "./line.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-idle-nudge-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { dueNudges: due, nudged } = await import("./idle-nudge.ts");
const { idleCheck } = await import("../plugins/idle-check/index.ts");
type Nudging = import("./idle-nudge.ts").Nudging;

const idleBeforeNudge = 20_000;
const check = (one: import("./plugins.ts").IdleSession) => idleCheck.nudge(one, { taskHome: home });
const dueNudges = (sessions: Session[], nudging: Nudging, now: number) => due(sessions, nudging, now, check).map((one) => one.session);
const nudgeMessage = (one: Session) => {
  const nudging: Nudging = new Map();
  due([one], nudging, 0, check);
  return due([one], nudging, idleBeforeNudge, check)[0]!.message;
};

const session = (extra: Partial<Session> = {}): Session =>
  ({ sessionId: "s1", worktree: "tree", address: "tree:@1.%1", bucket: "idle", status: "idle", origin: "launched", ...extra }) as Session;

{
  const nudging: Nudging = new Map();
  assert.deepEqual(dueNudges([session()], nudging, 0), [], "a row just seen idle waits");
  assert.deepEqual(dueNudges([session()], nudging, idleBeforeNudge - 1), []);
  const due = dueNudges([session()], nudging, idleBeforeNudge);
  assert.deepEqual(due.map((s) => s.sessionId), ["s1"], "idle for the whole wait");
  nudged(nudging, due[0]);
  assert.deepEqual(dueNudges([session()], nudging, idleBeforeNudge * 5), [], "one nudge per stretch of idle");
}

{
  const nudging: Nudging = new Map();
  dueNudges([session()], nudging, 0);
  dueNudges([session({ bucket: "working", status: "busy" })], nudging, 1_000);
  assert.deepEqual(dueNudges([session()], nudging, idleBeforeNudge), [], "a flicker back to work restarts the wait");
  assert.equal(dueNudges([session()], nudging, 1_000 + idleBeforeNudge).length, 1);
}

{
  const nudging: Nudging = new Map();
  let now = 0;
  const stretch = (extra: Partial<Session> = {}) => {
    dueNudges([session({ bucket: "working" })], nudging, now);
    dueNudges([session(extra)], nudging, now);
    now += idleBeforeNudge;
    const due = dueNudges([session(extra)], nudging, now);
    for (const one of due) nudged(nudging, one);
    now += 1;
    return due.length;
  };
  assert.equal(stretch({ request: {} as Session["request"] }), 0, "no nudge while its request window is open");
  assert.equal(stretch(), 1);
  assert.equal(stretch(), 0, "a session is nudged once, not once per stretch");
  dueNudges([session({ bucket: "needsYou", request: {} as Session["request"] })], nudging, now);
  assert.equal(stretch(), 0, "a relay in between does not earn another nudge");
}

{
  const nudging: Nudging = new Map();
  for (const extra of [{ origin: "found" as const }, { origin: undefined }, { address: undefined }, { workflow: { name: "w", phase: "p", status: "advancing" } }, { workflow: { name: "w", phase: "p", status: "blocked" } }, { parking: true }, { archiving: true }, { scheduling: true }]) {
    nudging.clear();
    dueNudges([session(extra)], nudging, 0);
    assert.deepEqual(dueNudges([session(extra)], nudging, idleBeforeNudge), [], JSON.stringify(extra));
  }
}

{
  const nudging: Nudging = new Map();
  for (const status of ["running", "completed"]) {
    nudging.clear();
    const row = session({ workflow: { name: "review", phase: "build", status } });
    dueNudges([row], nudging, 0);
    assert.equal(dueNudges([row], nudging, idleBeforeNudge).length, 1, `a ${status} workflow row is nudged`);
  }
  const phase = nudgeMessage(session({ workflow: { name: "review", phase: "build", status: "running" } }));
  assert.match(phase, /build phase of the review workflow/);
  assert.match(phase, /passe phase done --message <file\.md>/);
  assert.doesNotMatch(phase, /passe (task )?done/, "a phase finishes its phase, not the task");
  assert.match(nudgeMessage(session({ workflow: { name: "review", phase: "build", status: "completed" } })), /passe task done --message <file\.md>/);
  assert.match(nudgeMessage(session()), /passe task done --message <file\.md>/);
}

{
  const nudging: Nudging = new Map();
  dueNudges([session()], nudging, 0);
  dueNudges([], nudging, 1);
  assert.equal(nudging.size, 0, "a session that is gone is forgotten");
}

{
  const nudging: Nudging = new Map();
  const custom = (after: number | undefined) => () => after === undefined ? undefined : { after, message: "still there?" };
  due([session()], nudging, 0, custom(5));
  assert.deepEqual(due([session()], nudging, 5, custom(5)).map((one) => one.message), ["still there?"], "the plugin picks the wait and the message");
  nudging.clear();
  due([session()], nudging, 0, custom(undefined));
  assert.deepEqual(due([session()], nudging, 10 * idleBeforeNudge, custom(undefined)), [], "a plugin that returns nothing turns the check off");
  assert.deepEqual(due([session()], nudging, 10 * idleBeforeNudge, undefined), [], "no idle check, no nudge");
}

console.log("ok   idle-nudge");
