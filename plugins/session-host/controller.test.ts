import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { controller } from "./controller.ts";

const writes = join(mkdtempSync(join(tmpdir(), "passe-controller-")), "writes");
const cli = `
console.log(JSON.stringify({ event: { type: 'snapshot', seq: 0 } }));
console.log(JSON.stringify({ control: true }));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  require('node:fs').appendFileSync(process.argv[1], line + '\\n');
  process.exit(0);
});`;
const client = controller([process.execPath, ["-e", cli, writes]], process.env, () => {}, () => {});
try {
  const result = await client.message("Close this worktree");
  assert.ok(!result.ok && result.uncertain);
  assert.equal((await client.message("do not send to a disconnected run")).ok, false);
  const frames = readFileSync(writes, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].op, "message");
  assert.equal(frames[0].args.text, "Close this worktree");
  assert.match(frames[0].args.id, /^[a-f0-9-]{36}$/);
} finally { client.close(); }

for (const reply of [
  { error: "Connection closed; operation outcome unknown" },
  { error: "Lost reply", uncertain: true },
  { error: "Agent has not enabled bracketed paste" },
]) {
  const replying = `
console.log(JSON.stringify({ event: { type: 'snapshot', seq: 0 } }));
console.log(JSON.stringify({ control: true }));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  console.log(JSON.stringify({ request: JSON.parse(line).request, ...${JSON.stringify(reply)} }));
});`;
  const viewer = controller([process.execPath, ["-e", replying]], process.env, () => {}, () => {});
  try {
    const result = await viewer.message("Close this worktree");
    if (reply.error === "Agent has not enabled bracketed paste") {
      assert.deepEqual(result, { ok: false, why: reply.error });
    } else {
      assert.ok(!result.ok && result.uncertain);
      assert.match(result.why, /did not confirm/);
      assert.equal((await viewer.message("do not replay")).ok, false);
    }
  } finally { viewer.close(); }
}

const delayedCli = `
console.log(JSON.stringify({ event: { type: 'snapshot', seq: 0 } }));
console.log(JSON.stringify({ control: true }));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  require('node:fs').appendFileSync(process.argv[1], line + '\\n');
  const { request, op, args } = JSON.parse(line);
  if (op === 'message') console.log(JSON.stringify({ request, result: { id: args.id, delivery: 'unconfirmed' } }));
});`;
const later = `${writes}.later`;
const failures: string[] = [];
const disconnected = (note: string) => failures.push(note);
mock.timers.enable({ apis: ["setTimeout"] });
try {
  const slow = controller([process.execPath, ["-e", delayedCli, later]], process.env, () => {
    slow.input("before control");
    slow.resize(90, 30);
  }, disconnected);
  try {
    const expired = slow.message("must never arrive");
    mock.timers.tick(25_000);
    const result = await expired;
    assert.ok(!result.ok && !result.uncertain);
    assert.deepEqual(failures, [], "a message deadline does not detach a slow viewer");
    assert.deepEqual(await slow.message("after the delay"), { ok: true });
    mock.timers.tick(60_000);
    assert.deepEqual(failures, []);
    const frames = readFileSync(later, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(frames.map(f => f.op), ["resize", "message"]);
    assert.equal(frames[1].args.text, "after the delay");
  } finally { slow.close(); }

  const silent = controller([process.execPath, ["-e", "process.stdin.resume()"]], process.env, () => {}, disconnected);
  try {
    mock.timers.tick(60_000);
    assert.match(failures[0], /first screen/);
  } finally { silent.close(); }

  const snapshotOnly = `console.log('{"event":{"type":"snapshot","seq":0}}'); process.stdin.resume()`;
  let received!: () => void;
  const snapshot = new Promise<void>(resolve => { received = resolve; });
  const noGrant = controller([process.execPath, ["-e", snapshotOnly]], process.env, received, disconnected);
  try {
    await snapshot;
    mock.timers.tick(20_000);
    assert.match(failures[1], /did not grant control/);
    assert.equal((await noGrant.message("never sent")).ok, false);
  } finally { noGrant.close(); }
} finally { mock.timers.reset(); }
