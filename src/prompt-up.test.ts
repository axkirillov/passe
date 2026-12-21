import assert from "node:assert/strict";
import { promptUpUpdates } from "./prompt-up.ts";
import type { Session } from "./line.ts";

function session(over: Partial<Session> = {}): Session {
  return {
    agent: "claude", pid: 1, sessionId: "s", cwd: "/fixture/tree", name: "tree", worktree: "tree",
    steps: [], status: "waiting", first: false, tooFull: false, bucket: "needsYou", detail: "prompt up in its pane",
    address: "tree:@1.%1", ...over,
  };
}

const reported = new Map<string, string>();
assert.deepEqual(promptUpUpdates([session({ waitingFor: "Allow Bash?" })], reported), [
  { id: "prompt-up:s", state: "attention", title: "tree — prompt up", pane: "tree:@1.%1", detail: "Allow Bash?" },
]);
assert.deepEqual(promptUpUpdates([session({ waitingFor: "Allow Bash?" })], reported), [], "the same prompt is posted once");
assert.deepEqual(promptUpUpdates([session({ named: "the hunt", waitingFor: "Allow Edit?" })], reported).map((u) => [u.title, u.detail]),
  [["the hunt — prompt up", "Allow Edit?"]], "a new question updates the card");
assert.deepEqual(promptUpUpdates([session({ bucket: "working", status: "busy" })], reported), [
  { id: "prompt-up:s", state: "attention", title: "", gone: true },
], "an answered prompt takes its card away");
assert.deepEqual(promptUpUpdates([
  session({ request: { onScreen: true } }),
  session({ sessionId: "stray", address: undefined }),
  session({ sessionId: "busy", bucket: "working" }),
], reported), [], "a relay, a session with no pane, and a working session post nothing");
assert.deepEqual(promptUpUpdates([session({ sessionId: "stuck", status: "idle", stalled: "missing", archiving: true, detail: "the archive request did not reach it — ask again from its menu" })], new Map()), [
  { id: "prompt-up:stuck", state: "attention", title: "tree — stuck archiving", pane: "tree:@1.%1", detail: "the archive request did not reach it — ask again from its menu" },
], "a stalled archive says what is stuck");
console.log("ok   a prompt up posts one card that can reach its pane, and the card goes when the prompt is answered");
