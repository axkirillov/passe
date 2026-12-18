import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Session } from "./line.ts";
import type { AskCardButton } from "./plugins.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-ask-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { askKey, askOf, asksDir, awaitResult, doneFace, markDeclined, markWorking, readAskData, reportAnswer, takeDeclined, takeReply, takeResult, writeAsk, writeReply, writeResult } = await import("./ask.ts");

const session = { sessionId: "s1", worktree: "tree" } as Session;

{
  const file = writeAsk("done", session, "\nMerged into main.\n", new Date("2026-10-30T14:05:09Z"));
  assert.equal(file, join(asksDir("done"), "20261030-140509-s1.md"));
  assert.equal(readFileSync(file, "utf8"), "Merged into main.\n");
  assert.deepEqual(askOf(file), { kind: "done", sessionId: "s1", file }, "the file names the session that asked");
  const merge = writeAsk("merge", session, "Ready: https://github.com/o/r/pull/7", new Date("2026-10-30T14:05:09Z"), { command: "gh pr merge 7 --squash" });
  assert.equal(merge, join(asksDir("merge"), "20261030-140509-s1.md"));
  assert.deepEqual(askOf(merge), { kind: "merge", sessionId: "s1", file: merge });
  assert.deepEqual(readAskData(merge), { command: "gh pr merge 7 --squash" });
  const simultaneous = writeAsk("merge", session, "Another request", new Date("2026-10-30T14:05:09Z"), { command: "gh pr merge 8" });
  assert.notEqual(simultaneous, merge);
  assert.equal(askOf(simultaneous)?.sessionId, session.sessionId);
  assert.deepEqual(readAskData(simultaneous), { command: "gh pr merge 8" });
  assert.deepEqual(readAskData(merge), { command: "gh pr merge 7 --squash" });
  assert.equal(readAskData(file), undefined);
  const bound = writeAsk("done", { sessionId: "s2", recordId: "origin" }, "Shipped.");
  assert.deepEqual(readAskData(bound), { recordId: "origin" });
  assert.equal(askOf(join(home, "20261030-140509-s1.md")), undefined, "only an ask names one");
  assert.equal(askOf(join(asksDir("done"), "notes.md")), undefined);
  assert.equal(askOf(join(asksDir("done"), "nested", "20261030-140509-s1.md")), undefined);
  assert.equal(askOf(undefined), undefined);
  console.log("ok   an ask is a file in its kind's folder, named for the session that asked, with optional JSON data");
}

{
  const press = (key: string, extra = {}) => ({ type: "keyDown", key, meta: true, ...extra });
  const doneButtons = doneFace().buttons;
  assert.equal(askKey(doneButtons, press("d")), "done");
  assert.equal(askKey(doneButtons, press("y")), "not-done");
  assert.equal(askKey(doneButtons, press("y", { meta: false })), undefined, "typing y does not answer the card");
  assert.equal(askKey(doneButtons, press("n")), undefined, "⌘N is New Task");
  assert.equal(askKey(doneButtons, press("m")), undefined, "⌘M is not Done");
  assert.equal(askKey(doneButtons, press("s")), "hold", "relay's send key answers nothing on the card");

  const mergeButtons: AskCardButton[] = [
    { id: "merge", label: "Merge", key: "m", tone: "primary" },
    { id: "not-yet", label: "Not yet", key: "y" },
    { id: "diff", label: "Diff", key: "d", disabled: true },
    { id: "open", label: "Open PR", key: "⌘O" },
  ];
  assert.equal(askKey(mergeButtons, press("m")), "merge");
  assert.equal(askKey(mergeButtons, press("y")), "not-yet");
  assert.equal(askKey(mergeButtons, press("d")), "hold", "a disabled button holds its shortcut without firing");
  assert.equal(askKey(mergeButtons, press("o")), "open");
  assert.equal(askKey(mergeButtons, press("o", { meta: false, control: true })), undefined, "⌃O still closes the log");
  assert.equal(askKey(mergeButtons, press("s")), "hold");
  for (const key of ["a", "c", "k", "x"]) assert.equal(askKey(mergeButtons, press(key)), undefined);
  assert.equal(askKey(mergeButtons, press("Escape", { meta: false })), undefined);
  assert.equal(askKey(mergeButtons, press("M", { shift: true })), undefined);
  assert.equal(askKey(mergeButtons, { ...press("m"), type: "keyUp" }), undefined);
  const sendButtons: AskCardButton[] = [
    { id: "send", label: "Send", key: "s", tone: "primary" },
    { id: "cancel", label: "Cancel", key: "y" },
  ];
  assert.equal(askKey(sendButtons, press("s")), "send", "a button that claims ⌘S takes it from relay");
  assert.equal(askKey([{ ...sendButtons[0], disabled: true }], press("s")), "hold");
  console.log("ok   askKey matches any button shortcut on the card, holds disabled buttons and an unclaimed ⌘S, and passes other chords through");
}

{
  const done = doneFace();
  assert.equal(done.heading, "Task done?");
  assert.deepEqual(done.buttons, [
    { id: "done", label: "Done", key: "d", tone: "primary" },
    { id: "not-done", label: "Not yet", key: "y" },
  ]);
  console.log("ok   doneFace describes the built-in Task done? card");
}

{
  const file = writeAsk("merge", session, "Ready.", new Date("2026-11-10T10:00:00Z"), { command: "gh pr merge 7 --squash" });
  assert.equal(readFileSync(file, "utf8"), "Ready.\n", "the document is the reason alone");
  assert.equal(takeResult(file), undefined, "no result before the action ran");
  writeResult(file, { ok: false, why: "#7 got new commits" });
  assert.deepEqual(takeResult(file), { ok: false, why: "#7 got new commits" });
  assert.equal(takeResult(file), undefined, "the result is read once");

  assert.equal(takeReply(file), undefined);
  writeReply(file, "--- a\n+++ b\n");
  assert.equal(takeReply(file), "--- a\n+++ b\n");
  assert.equal(takeReply(file), undefined, "the reply is read once");
  console.log("ok   an ask hands back a one-shot result or reply file");
}

{
  const file = writeAsk("merge", session, "Ready.", new Date("2026-11-10T10:01:00Z"), { command: "gh pr merge 7 --squash" });
  assert.equal(await awaitResult(file), undefined, "a card closed without working hands back no result");

  markWorking(file, 4242);
  let waits = 0;
  const completed = await awaitResult(file, () => true, async () => {
    waits += 1;
    if (waits === 2) writeResult(file, { ok: true, note: "#7 merged." });
  });
  assert.deepEqual(completed, { ok: true, note: "#7 merged." }, "the agent waits past the closed card for the action's result");
  assert.equal(waits, 2);

  markWorking(file, 4242);
  const lost = await awaitResult(file, () => false, async () => assert.fail("no wait once passe is gone"));
  assert.ok(lost && !lost.ok && /passe quit/.test(lost.why), "the agent stops waiting when passe quits mid-action");
  assert.equal(await awaitResult(file), undefined, "the mark is cleared");
  console.log("ok   the card closes while work runs and the agent waits for the result");
}

{
  const file = writeAsk("done", session, "Shipped.", new Date("2026-11-10T09:28:03Z"));
  const unchanged = "no changes — the human accepted the document as written\n";
  assert.equal(takeDeclined(file), false, "an ask nobody declined");
  markDeclined(file);
  assert.equal(takeDeclined(file), true);
  assert.equal(takeDeclined(file), false, "the mark is read once");
  assert.equal(reportAnswer(unchanged, true, "not done"), 'the user replied with "not done"\n');
  assert.equal(reportAnswer(unchanged, true), 'the user replied with "not yet"\n');
  assert.equal(reportAnswer(unchanged, false), unchanged, "Done keeps relay's words");
  const diff = "--- a\n+++ b\n@@ -1 +1 @@\n-Shipped.\n+Not shipped.\n";
  assert.equal(reportAnswer(diff, true), diff, "an edited reply comes back as the diff");
  console.log("ok   an unedited decline reaches the agent as the user's answer, not as an acceptance");
}
