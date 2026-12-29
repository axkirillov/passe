import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Line, ParkedRow, Session } from "./line.ts";
import { framed, parseSend, parseTarget, sendTo, sendUsage, type Transport } from "./send-cli.ts";

const session = (cwd: string, extra: Partial<Session> = {}): Session =>
  ({ agent: "claude", pid: 4_000, sessionId: cwd, cwd, name: "?", repo: cwd.split("/").at(-2), worktree: cwd.split("/").pop()!, status: "idle", first: false, address: `tmux:%${cwd.length}`, ...extra }) as Session;

const parkedRow = (cwd: string): ParkedRow =>
  ({ key: `key-${cwd.split("/").pop()}`, mode: "park", cwd, agent: "claude", worktree: cwd.split("/").pop()!, repo: cwd.split("/").at(-2), sessionId: "s", pid: 1, askedAt: 0, parkedAt: 1 }) as ParkedRow;

const line = (sessions: Session[], parked: ParkedRow[] = [], scheduled: ParkedRow[] = []): Line => ({ sessions, gone: [], parked, scheduled }) as unknown as Line;

type Seen = { pasted: { address: string; text: string }[] };

function transport(seen: Seen, extra: Partial<Transport> = {}): Transport {
  return {
    paste: async (address, text) => { seen.pasted.push({ address, text }); return { ok: true }; },
    transcript: () => "/nowhere/transcript.jsonl",
    landed: async () => true,
    fresh: () => undefined,
    ...extra,
  };
}

const dir = mkdtempSync(join(tmpdir(), "send-cli-"));
const file = join(dir, "note.md");
writeFileSync(file, "Draft the Slack message for IT.\n");
assert.deepEqual(parseSend(["key-rotation", "--message", file]), { target: "key-rotation", message: "Draft the Slack message for IT.\n" });
assert.deepEqual(parseSend(["--message=Please check the deploy.", "key-rotation"]), { target: "key-rotation", message: "Please check the deploy." });
assert.deepEqual(parseTarget(["key-rotation"], "how"), { target: "key-rotation" });
assert.deepEqual(parseTarget(["key-rotation", "--message", file], "how"), { target: "key-rotation", message: "Draft the Slack message for IT.\n" });
assert.throws(() => parseTarget([], "how"), /^Error: how$/);
assert.throws(() => parseSend(["key-rotation"]), (e: Error) => e.message === sendUsage);
assert.throws(() => parseSend(["a", "b", "--message", "x"]), (e: Error) => e.message === sendUsage);
assert.throws(() => parseSend(["a", "--message", "x", "--message", "y"]), (e: Error) => e.message === sendUsage);
assert.throws(() => parseSend(["a", "--message", "  "]), /the message is empty; nothing was sent to a\./);
console.log("ok   send takes one worktree and one message, read from a file when it names one");

assert.equal(framed("hi", undefined), "hi");
assert.match(framed("hi", session("/w/passe/audit")), /^Message from the session in passe\/audit, sent with passe send\. That session wrote it; the user did not type it\.\n\nhi$/);
console.log("ok   a message from a session says which session wrote it");

{
  const seen: Seen = { pasted: [] };
  const target = session("/w/shop/rotate-key");
  assert.deepEqual(await sendTo("shop/rotate-key", "hello", line([target]), transport(seen)), { ok: true, note: "delivered to rotate-key." });
  assert.deepEqual(seen.pasted, [{ address: target.address, text: "hello" }]);
  console.log("ok   an idle session gets the message and passe confirms it reached the transcript");
}

{
  const seen: Seen = { pasted: [] };
  const result = await sendTo("rotate-key", "hello", line([session("/w/shop/rotate-key", { status: "busy" })]), transport(seen, { landed: async () => { throw new Error("a busy session is not waited on"); } }));
  assert.deepEqual(result, { ok: true, note: "sent to rotate-key; it is busy and reads the message after its current turn." });
  console.log("ok   a busy session gets the message queued without waiting for its turn to end");
}

{
  const seen: Seen = { pasted: [] };
  const result = await sendTo("rotate-key", "hello", line([session("/w/shop/rotate-key")]), transport(seen, { landed: async () => false }));
  assert.deepEqual(result, { ok: false, why: "pasted into rotate-key, but it did not show up in the transcript; go to the session to see whether it is waiting in the input box." });
  const refused = await sendTo("rotate-key", "hello", line([session("/w/shop/rotate-key")]), transport(seen, { paste: async () => ({ ok: false, why: "pane is gone" }) }));
  assert.deepEqual(refused, { ok: false, why: "rotate-key did not take the message: pane is gone" });
  console.log("ok   a message that never arrives, or that the pane refuses, fails clearly");
}

{
  const seen: Seen = { pasted: [] };
  const io = transport(seen);
  assert.deepEqual(await sendTo("rotate-key", "x", line([], [parkedRow("/w/shop/rotate-key")]), io), { ok: false, why: "rotate-key is parked, not running; nothing was sent. passe unpark rotate-key --message <file.md | text> wakes it with the message." });
  assert.deepEqual(await sendTo("rotate-key", "x", line([], [], [parkedRow("/w/shop/rotate-key")]), io), { ok: false, why: "rotate-key is scheduled, not running; nothing was sent. passe unpark rotate-key --message <file.md | text> wakes it with the message." });
  await assert.rejects(sendTo("nowhere", "x", line([session("/w/shop/rotate-key")]), io), /no running session is nowhere; passe sessions lists them\./);
  assert.deepEqual(await sendTo("rotate-key", "x", line([session("/w/shop/rotate-key", { parking: true })]), io), { ok: false, why: "rotate-key is being parked; nothing was sent." });
  assert.deepEqual(await sendTo("rotate-key", "x", line([session("/w/shop/rotate-key", { address: undefined })]), io), { ok: false, why: "rotate-key has no pane to send to; nothing was sent." });
  assert.deepEqual(await sendTo("rotate-key", "x", line([session("/w/shop/rotate-key", { request: {} as Session["request"] })]), io), { ok: false, why: "rotate-key has an unanswered request; answer it first. Nothing was sent." });
  assert.deepEqual(seen.pasted, []);
  console.log("ok   a parked, scheduled, missing, stopping, paneless or relay-held session gets nothing");
}

console.log("\nall ok");
