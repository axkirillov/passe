import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "../../src/line.ts";
import type { WaitingSession } from "../../src/waiting-api.ts";

process.env.RELAY_QUEUE_DIR = join(mkdtempSync(join(tmpdir(), "long-wait-")), "queue");
const nudges = await import("./nudges.ts");
const { relayFixture } = await import("../../src/fixture-requests.ts");
const { relayParkDelay } = relayFixture;
const { assumedCacheLifeMs, scheduleRequest } = nudges;
const { waitingApi } = await import("../../src/waiting-host.ts");
const passe = waitingApi();
const parkOnUnansweredRelay = (one: Session, asked: Set<string>, later: Parameters<typeof relayFixture.parkOnUnansweredRelay>[3], now?: number) => relayFixture.parkOnUnansweredRelay(passe, one, asked, later, now);
const askToScheduleLongWait = (one: Session, asked: Map<string, number>, seen: Map<string, number>, later: Parameters<typeof nudges.askToScheduleLongWait>[4], now?: number) => nudges.askToScheduleLongWait(passe, one, asked, seen, later, now);

const half = assumedCacheLifeMs / 2;
const now = 10 * assumedCacheLifeMs;
const due = now - half;
const relayDue = now - relayParkDelay({} as Session);
const session = (sessionId: string, extra: Partial<Session> = {}) => ({
  agent: "claude", sessionId, address: "source:@1.%1", status: "shell", backgroundJob: true, statusUpdatedAt: due,
  steps: [], ...extra,
}) as Session;
const sent: [string, string][] = [];
const send = async (row: WaitingSession, text: string) => { sent.push([row.sessionId, text]); return { ok: true as const }; };

for (const agent of ["claude", "pi"] as const) {
  const asked = new Map<string, number>();
  const row = session(agent, { agent, status: agent === "claude" ? "shell" : "idle" });
  sent.length = 0;
  assert.equal(await askToScheduleLongWait({ ...row, statusUpdatedAt: due + 1 }, asked, new Map(), send, now), false);
  assert.equal(await askToScheduleLongWait(row, asked, new Map(), send, now), true);
  assert.deepEqual(sent, [[agent, scheduleRequest(passe)]]);
  assert.equal(await askToScheduleLongWait(row, asked, new Map(), send, now + 60_000), false);
  assert.equal(sent.length, 1);
  const later = { ...row, statusUpdatedAt: now + 1_000 };
  assert.equal(await askToScheduleLongWait(later, asked, new Map(), send, now + 1_000 + half - 1), false);
  assert.equal(await askToScheduleLongWait(later, asked, new Map(), send, now + 1_000 + half), true);
  assert.equal(sent.length, 2);
}

const shortCache = session("five-minute", { cacheLifeMs: 5 * 60_000, statusUpdatedAt: now - 150_000 });
assert.equal(await askToScheduleLongWait({ ...shortCache, statusUpdatedAt: now - 149_999 }, new Map(), new Map(), send, now), false);
assert.equal(await askToScheduleLongWait(shortCache, new Map(), new Map(), send, now), true);

const guards: Partial<Session>[] = [
  { backgroundJob: false }, { backgroundJob: undefined }, { statusUpdatedAt: undefined }, { address: undefined },
  { request: { onScreen: true, document: "a.md" } },
  { handingOff: "pi" }, { moving: "pi" }, { restarting: "high" }, { parking: true }, { scheduling: true }, { archiving: true }, { closing: true },
];
sent.length = 0;
for (const [index, guard] of guards.entries()) {
  assert.equal(await askToScheduleLongWait(session(`held-${index}`, guard), new Map(), new Map(), send, now), false);
}
assert.equal(sent.length, 0);

{
  const seen = new Map<string, number>();
  const answeredAt = now - 1_000;
  sent.length = 0;
  assert.equal(await askToScheduleLongWait(session("answered", { request: { onScreen: true, round: "r" } }), new Map(), seen, send, answeredAt), false);
  assert.equal(await askToScheduleLongWait(session("answered"), new Map(), seen, send, now), false, "a relay just answered does not count as a long idle job");
  assert.equal(await askToScheduleLongWait(session("answered"), new Map(), seen, send, answeredAt + half), true, "the clock starts when the relay was last seen");
  assert.equal(sent.length, 1);
}

const asked = new Map<string, number>();
await assert.rejects(() => askToScheduleLongWait(session("no-nvim"), asked, new Map(), async () => ({ ok: false as const, why: "no nvim" }), now), /no nvim/);
assert.equal(asked.has("no-nvim"), false);

const onRelay = (sessionId: string, extra: Partial<Session> = {}) =>
  session(sessionId, { status: "idle", backgroundJob: false, statusUpdatedAt: relayDue, request: { onScreen: false, round: `round-${sessionId}` }, ...extra });
sent.length = 0;
assert.equal(await parkOnUnansweredRelay(onRelay("halfway", { statusUpdatedAt: due }), new Set(), send, now), false);
assert.equal(await parkOnUnansweredRelay(onRelay("early", { statusUpdatedAt: relayDue + 1 }), new Set(), send, now), false);
const relayGuards: Partial<Session>[] = [
  { request: undefined }, { request: { onScreen: true } }, { status: "working" }, { status: "shell" }, { statusUpdatedAt: undefined }, { address: undefined },
  { handingOff: "pi" }, { moving: "pi" }, { restarting: "high" }, { parking: true }, { scheduling: true }, { archiving: true }, { closing: true },
];
for (const [index, guard] of relayGuards.entries()) {
  assert.equal(await parkOnUnansweredRelay(onRelay(`relay-held-${index}`, guard), new Set(), send, now), false);
}
assert.equal(await parkOnUnansweredRelay(onRelay("asked", { statusUpdatedAt: now }), new Set(["round-asked"]), send, now + relayParkDelay({} as Session)), false);
assert.equal(sent.length, 0);
assert.equal(await parkOnUnansweredRelay(onRelay("short", { cacheLifeMs: 5 * 60_000, statusUpdatedAt: now - 149_999 }), new Set(), send, now), false);
assert.equal(await parkOnUnansweredRelay(onRelay("gemini-early", { cacheLifeMs: 10 * 60_000, statusUpdatedAt: now - 299_999 }), new Set(), send, now), false);
assert.equal(sent.length, 0);
assert.equal(relayParkDelay(onRelay("one-hour", { cacheLifeMs: 60 * 60_000 })), 48 * 60_000);
assert.equal(relayParkDelay(onRelay("gemini", { cacheLifeMs: 10 * 60_000 })), 5 * 60_000);
assert.equal(relayParkDelay(onRelay("five-minute", { cacheLifeMs: 5 * 60_000 })), 150_000);

console.log("ok long-wait");
