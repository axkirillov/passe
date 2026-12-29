import assert from "node:assert/strict";

import type { Line, ParkedRow, Session } from "./line.ts";
import { parkOther, pick, unparkNamed } from "./park-cli.ts";

const session = (cwd: string, extra: Partial<Session> = {}): Session =>
  ({ agent: "claude", pid: 4_000, sessionId: cwd, cwd, name: "?", repo: cwd.split("/").at(-2), worktree: cwd.split("/").pop()!, status: "busy", first: false, ...extra }) as Session;

const parkedRow = (cwd: string): ParkedRow =>
  ({ key: `key-${cwd.split("/").pop()}`, mode: "park", cwd, agent: "claude", worktree: cwd.split("/").pop()!, repo: cwd.split("/").at(-2), sessionId: "s", pid: 1, askedAt: 0, parkedAt: 1 }) as ParkedRow;

const line = (sessions: Session[], parked: ParkedRow[] = []): Line => ({ sessions, gone: [], parked, scheduled: [] }) as unknown as Line;

const rows = [session("/w/passe/feed"), session("/w/relay/feed"), session("/w/passe/pace")];

assert.equal(pick(rows, "pace", "running").cwd, "/w/passe/pace");
assert.equal(pick(rows, "relay/feed", "running").cwd, "/w/relay/feed");
assert.equal(pick(rows, "/w/passe/feed", "running").cwd, "/w/passe/feed");
assert.throws(() => pick(rows, "feed", "running"), /feed names 2 running sessions \(\/w\/passe\/feed, \/w\/relay\/feed\); name one by its path\./);
assert.throws(() => pick(rows, "nowhere", "running"), /no running session is nowhere; passe sessions running lists them\./);
console.log("ok   a session is named by its worktree, repo/worktree or path, and only one may match");

const unsent = () => { throw new Error("nothing should be sent"); };
assert.deepEqual(await parkOther("pace", line([session("/w/passe/pace", { parking: true })]), unsent), { ok: true, note: "pace is already being parked." });
assert.deepEqual(await parkOther("pace", line([session("/w/passe/pace", { archiving: true })]), unsent), { ok: true, note: "pace is already being archived." });
assert.deepEqual(await parkOther("pace", line([session("/w/passe/pace")]), unsent), { ok: false, why: "pace has no pane — nothing was parked." });
console.log("ok   parking another session leaves one already stopping alone and refuses one without a pane");

const woken: string[] = [];
const done = await unparkNamed("pace", { text: "CI is green." }, line([], [parkedRow("/w/passe/pace")]), async (record, message) => { woken.push(record.key); assert.deepEqual(message, { text: "CI is green." }); return { ok: true, note: `${record.worktree} is back.` }; });
assert.deepEqual([done, woken], [{ ok: true, note: "pace is back." }, ["key-pace"]]);
await assert.rejects(unparkNamed("feed", undefined, line([session("/w/passe/feed")], [])), /no parked session is feed/);
console.log("ok   unpark wakes the named parked session and never a running one");

console.log("\nall ok");
