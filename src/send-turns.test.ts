import assert from "node:assert/strict";
import type { Session } from "./line.ts";
import type { Sent } from "./send.ts";
import { oneSendAtATime } from "./send-turns.ts";

const row = (sessionId: string) => ({ sessionId, address: "source:@1.%1" }) as Session;
const pasted: [string, string, string][] = [];
const pending: ((sent: Sent) => void)[] = [];
const deliver = (session: Session, text: string, what: string) => {
  pasted.push([session.sessionId, text, what]);
  return new Promise<Sent>((done) => pending.push(done));
};
const sendingTo = new Set<string>();
const inTurn = oneSendAtATime(sendingTo, deliver);

const skipped = inTurn("a", async () => false);
assert.ok(skipped);
const first = inTurn("a", (send) => send(row("a"), "first"));
assert.ok(first, "a caller that sent nothing does not hold the session");
assert.deepEqual(pasted, [["a", "first", "a message from passe"]]);
assert.equal(sendingTo.has("a"), true);

assert.equal(inTurn("a", (send) => send(row("a"), "second")), undefined, "a second send waits while the first is pasting");
const other = inTurn("b", (send) => send(row("b"), "to b"), "the idle nudge");
assert.ok(other, "other sessions are not held up");
assert.deepEqual(pasted.at(-1), ["b", "to b", "the idle nudge"]);

pending.shift()!({ ok: true });
assert.deepEqual(await first, { ok: true });
assert.equal(sendingTo.has("a"), false);
assert.ok(inTurn("a", async () => undefined), "the session is free once its send finished");

pending.shift()!({ ok: false, why: "no pane" });
await other;
assert.equal(sendingTo.has("b"), false, "a failed send frees the session too");

const thrown = inTurn("c", async (send) => {
  await send(row("c"), "then fail");
  throw new Error("could not record it");
});
pending.shift()!({ ok: true });
await assert.rejects(thrown!, /could not record it/);
assert.equal(sendingTo.has("c"), false);

console.log("ok send-turns");
