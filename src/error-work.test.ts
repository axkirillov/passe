import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { errorKey, errorWork, readClaims, readOpenErrors } from "./error-work.ts";
import { errorsFromCli } from "./errors-cli.ts";
import type { ActivityUpdate } from "./plugin-api.ts";

const home = mkdtempSync(join(tmpdir(), "error-work-"));
try {
  let now = 1_000;
  const sent: ActivityUpdate[] = [];
  const work = errorWork(() => home, update => sent.push(update), () => now);
  const wake: ActivityUpdate = { id: "retry-wake:r", state: "attention", title: "It was not woken", target: "tree", detail: "no exit\nmore", action: "Retry", error: "wake:tree" };
  const cli = (args: string[], taker = { sessionId: "s1", worktree: "fix-wake", taskId: "t1" }) => {
    const said: string[] = [];
    const code = errorsFromCli(args, home, () => taker, line => said.push(line), now);
    return { code, said: said.join("\n") };
  };

  work.reset();
  assert.match(cli([]).said, /no errors are open/);
  work.show({ id: "run", state: "running", title: "Cleanup" });
  work.show(wake);
  const key = errorKey("wake:tree");
  assert.deepEqual(readOpenErrors(home).map(one => one.key), [key]);
  assert.match(cli(["list"]).said, new RegExp(`^${key}  It was not woken\n  target  tree\n  detail  no exit$`));
  assert.throws(() => cli(["take", "missing"]), /no open error has the id missing/);
  assert.throws(() => cli(["take"]), /usage: passe errors/);
  console.log("ok   open failures are listed with an id");

  const session = { sessionId: "s1", worktree: "fix-wake", task: "t1", address: "host/run" };
  assert.match(cli(["take", key]).said, /now shows that fix-wake is working on it/);
  work.refresh([session]);
  assert.deepEqual(sent.at(-1)!.worker, { name: "fix-wake", pane: "host/run" });
  assert.equal(sent.at(-1)!.action, "Retry");
  const count = sent.length;
  work.refresh([session]);
  assert.equal(sent.length, count, "an unchanged link is not sent again");
  assert.match(cli([]).said, /worked on by  fix-wake/);
  assert.throws(() => cli(["take", key], { sessionId: "s2", worktree: "other", taskId: "t2" }), /fix-wake is already working on this error/);
  assert.equal(cli(["take", key]).code, 0, "the same session can take it again");
  work.refresh([{ ...session, sessionId: "s1-after-handoff", address: "host/next" }]);
  assert.equal(sent.at(-1)!.worker?.pane, "host/next", "a handoff in the same task keeps the link");
  work.show({ ...wake, detail: "refused" });
  assert.equal(sent.at(-1)!.worker?.name, "fix-wake", "an error that comes back is still linked");
  console.log("ok   a session links itself and the link follows its task");

  now += 3 * 60_000;
  work.refresh([]);
  assert.equal(sent.at(-1)!.worker, undefined);
  assert.equal(sent.at(-1)!.title, "It was not woken", "the failure returns to normal when its session is gone");
  work.refresh([session]);
  assert.equal(sent.at(-1)!.worker?.name, "fix-wake", "and is linked again when the task comes back");
  work.finished("t1");
  assert.deepEqual([sent.at(-1)!.worker, sent.at(-1)!.gone], [undefined, undefined], "a failure with its own action stays until its cause is gone");
  assert.deepEqual(readClaims(home), []);
  console.log("ok   the link ends with the session");

  work.show({ id: "once", state: "attention", title: "Cleanup failed", error: "cleanup" });
  work.started({ error: "cleanup", task: "t3", worktree: "fix-cleanup", at: now });
  assert.deepEqual(sent.at(-1)!.worker, { name: "fix-cleanup" }, "fix links the session before the first scan sees it");
  work.finished("t3");
  assert.deepEqual([sent.at(-1)!.id, sent.at(-1)!.gone], ["once", true], "finishing the task removes a one-time failure");

  work.started({ error: "wake:tree", task: "t4", worktree: "fix-again", at: now });
  work.show({ ...wake, gone: true });
  assert.equal(work.isOpen(wake.id), false);
  now += 3 * 60_000;
  work.refresh([]);
  assert.deepEqual(readClaims(home), [], "a link with neither error nor session is deleted");
  work.show(wake);
  work.dismissed(wake.id);
  assert.deepEqual(readOpenErrors(home), []);
  work.show(wake);
  work.reset();
  assert.deepEqual(readOpenErrors(home), [], "a reloaded panel starts without open errors");
  console.log("ok   fixed, dismissed and forgotten failures leave nothing behind");
} finally {
  rmSync(home, { recursive: true, force: true });
}
