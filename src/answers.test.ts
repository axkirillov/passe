import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Session } from "./line.ts";

const home = mkdtempSync(join(tmpdir(), "answers-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installRequests } = await import("./fixture-requests.ts");
installRequests(process.env.RELAY_QUEUE_DIR);
const { answersPrompt, unreadAnswers } = await import("./answers.ts");
const { heldForAnswer } = await import("./border.ts");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { remindToHandOff } = await import("./handoff-watch.ts");
const { handoffRequest } = await import("./handoff-plugins.ts");
const { messagePath } = await import("./continuation.ts");
const { openingMessage } = await import("./handoff-context.ts");

const accepted = Date.parse("2026-10-27T10:00:43.443Z");
const relay = (id: string, meta: Record<string, string>, diff?: string) => {
  mkdirSync(join(home, id), { recursive: true });
  writeFileSync(join(home, id, "meta.json"), JSON.stringify({ id, ...meta }));
  if (diff !== undefined) writeFileSync(join(home, id, "diff.patch"), diff);
};
const conversation = { agent: "claude" as const, sessionId: "936b5521" };

try {
  relay("20261027-103737-questions", { accepted: new Date(accepted).toISOString() }, "+No\n");
  assert.deepEqual(unreadAnswers(conversation, ["20261027-103737-questions"], accepted - 60_000), []);
  assert.deepEqual(unreadAnswers(conversation, [], accepted - 60_000), ["20261027-103737-questions"]);
  assert.deepEqual(unreadAnswers(conversation, [], undefined), ["20261027-103737-questions"]);
  assert.deepEqual(unreadAnswers(conversation, [], accepted + 300), []);
  assert.deepEqual(unreadAnswers(conversation, [], accepted - 60_000), [], "once read, an answer is forgotten");

  relay("20261026-112438-doc", {});
  assert.deepEqual(unreadAnswers(conversation, ["20261026-112438-doc"], undefined), []);
  assert.deepEqual(unreadAnswers(conversation, [], undefined), [], "a relay closed without a reply leaves nothing to read");

  assert.deepEqual(unreadAnswers(conversation, ["../escape"], undefined), []);
  assert.equal(existsSync(join(dirname(messagePath(conversation)), "relays", "..", "escape")), false);

  const prompt = answersPrompt(["20261027-103737-questions"])!;
  assert.match(prompt, /never read them/);
  assert.match(prompt, /```diff\n\+No\n```/);
  relay("20261027-110109-ok", { accepted: "2026-10-27T10:05:00.000Z" });
  assert.match(answersPrompt(["20261027-110109-ok"])!, /accepted it without edits/);
  assert.equal(answersPrompt([]), undefined);
  assert.equal(openingMessage({ kind: "handoff", note: "Carry on.", unread: prompt }).endsWith(`Carry on.\n\n${prompt}`), true);

  const row = {
    agent: "claude", sessionId: "936b5521", context: 210_000, address: "source:@1.%1", status: "idle",
    steps: [], unread: ["20261027-103737-questions"],
  } as unknown as Session;
  assert.equal(heldForAnswer(row), true);
  assert.equal(heldForAnswer({ ...row, unread: undefined }), false);
  const sent: string[] = [];
  const send = async (_: Session, text: string) => { sent.push(text); return { ok: true as const }; };
  await remindToHandOff(row, send);
  assert.deepEqual(sent, [], "no handoff reminder while the session has not read its answer");
  await remindToHandOff({ ...row, unread: undefined }, send);
  assert.deepEqual(sent, [handoffRequest()]);
} finally {
  rmSync(home, { recursive: true, force: true });
}
