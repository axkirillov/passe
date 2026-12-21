import "./fixture-workflow-host.ts";
import assert from "node:assert/strict";
import { wokenOwner } from "../plugins/workflows/workflow-heir.ts";
import type { Session } from "./line.ts";
import type { SessionRecord } from "./session-record.ts";

const cwd = "/work/tree";
const owner = { sessionId: "old-conversation", cwd, agent: "claude", address: "session-host/machine/box/11111111-1111-4111-8111-111111111111" };
const record = (id: string, state: SessionRecord["state"], pane: string, extra: Partial<SessionRecord> = {}) =>
  ({ version: 1, id, origin: "launched", agent: "claude", state, since: 0, run: { worktree: cwd, pane, startedAt: 0 }, ...extra }) as SessionRecord;
const parked = record("parked", "parked", owner.address, { harnessId: owner.sessionId });
const wokenPane = "session-host/machine/box/22222222-2222-4222-8222-222222222222";
const woken = record("woken", "live", wokenPane, { harnessId: "new-conversation", previous: "parked" });
const session = (recordId: string, extra: Partial<Session> = {}) =>
  ({ sessionId: "new-conversation", cwd, agent: "claude", address: wokenPane, recordId, ...extra }) as Session;
const records = [parked, woken];

assert.equal(wokenOwner(owner, [session("woken")], records)?.recordId, "woken", "the session woken from the parked owner takes over");
assert.equal(wokenOwner(owner, [session("other")], [...records, record("other", "live", wokenPane, { previous: "elsewhere" })]), undefined, "an unrelated session does not");
assert.equal(wokenOwner(owner, [session("woken"), session("other", { sessionId: "second" })], records), undefined, "a second session in the worktree makes the owner ambiguous");
assert.equal(wokenOwner(owner, [session("woken")], [{ ...parked, state: "ended" }, woken]), undefined, "an owner that ended was not parked");
assert.equal(wokenOwner(owner, [session("woken", { agent: "codex" })], records), undefined, "another harness does not take over");
assert.equal(wokenOwner({ ...owner, address: "%3" }, [session("woken")], records), undefined, "pane owners keep the exact match");
console.log("ok   a blocked workflow accepts the session woken from its parked owner");
