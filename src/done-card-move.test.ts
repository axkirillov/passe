import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ActivityUpdate } from "./activity.ts";
import type { Session } from "./line.ts";
import type { AskCardContext, AskCardInstance } from "./plugins.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-done-move-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { advanceLeaving, beginLeaving, changeState, createRecord } = await import("./session-record.ts");
const { archive } = await import("./archive.ts");
const { doneTarget, endTargetOf, sameTarget } = await import("./done-target.ts");
const { askCard: doneCard } = await import("../plugins/done-card/index.ts");
const { bundledAskCards, keyed } = await import("./plugins.ts");
const { askKey, askOf, writeAsk, readAskData } = await import("./ask.ts");
const { notDone, underway } = await import("./actions.ts");
const { keyOf, read: readRequest } = await import("./parked.ts");
const entry = { cause: "test", by: "window" as const };
function session(sessionId: string, pid: number, previous?: string): Session {
  const record = createRecord({ state: "live", origin: "launched", agent: "pi", harnessId: sessionId, previous, run: { worktree: home, pid, startedAt: Date.now() } }, entry);
  return { sessionId, recordId: record.id, agent: "pi", pid, cwd: home, worktree: "w", address: `w:@1.%${pid}`, status: "idle" } as Session;
}
const main = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const bodies: string[] = [];
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && ["doneEnding", "endFromDoneCard", "askLeftQueue"].includes(node.name?.text ?? "")) bodies.push(node.getText(main));
  ts.forEachChild(node, visit);
}
visit(main);
const js = ts.transpileModule(bodies.join("\n") + "\ndoneEnding", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const source = session("source", 100);
const file = writeAsk("done", source, "Delivered the change.");
const url = "http://127.0.0.1:9";
source.request = { onlyDoneAsk: true, source: file, onScreen: true };
const rows = { sessions: [source] };
const target = session("next", 101, source.recordId);
const neighbor = session("next", 102);
const effects: string[] = [];
const move = () => assert.ok(beginLeaving(source.recordId!, { intent: "move", by: "window", within: 60_000 }, entry).ok);
let race = false;
const ending = runInNewContext(js, {
  doneTarget, endTargetOf, sameTarget, readAskData, askCardFor: { url }, showing: url, line: rows,
  sweepLater: async () => rows, taskIdFor: () => "task", refresh() {}, showAskFace() {}, randomUUID: () => "activity",
  runner: { workflows: { archive(row: Session, finish: boolean) {
    if (finish) effects.push(`finish:${row.pid}`);
    else if (race) move();
    return true;
  } } },
  docView: { webContents: {} },
  answerCard: async () => { effects.push("accept"); return { ok: true }; },
  askToArchive: archive, sendFromClickWatching: () => async (row: Session) => { effects.push(`send:${row.pid}`); return { ok: true }; },
  notDone, underway, post: (update: ActivityUpdate) => effects.push(update.state),
  recordDone: (row: Session) => effects.push(`record:${row.pid}`),
  closeRequests: () => true, taskOf: () => "task", queue: () => [], acceptWaitMs: 0, acceptPollMs: 0, setTimeout,
});
const done = ending({ ...askOf(file), url });
const opened = doneCard.open({ endTarget: done.target, endTask: done.end, update() {}, decline: async () => ({ ok: true }) } as unknown as AskCardContext);
const card: AskCardInstance = { ...opened, face: () => keyed(opened.face(), bundledAskCards()[0]!.keys) };
assert.equal(card.face().buttons[0]?.label, "Done");
race = true;
assert.ok((await card.press("done")).ok, "a move winning the claim is not a failed close");
race = false;
rows.sessions.push(target, neighbor);
assert.equal(card.face().heading, "Move in progress");
assert.equal(askKey(card.face().buttons, { type: "keyDown", key: "d", meta: true }), "hold");
assert.ok((await card.press("done")).ok);
assert.ok(advanceLeaving(source.recordId!, "successor-ready", entry, { detail: { successor: target.sessionId } }).ok);
assert.equal(card.face().buttons[0]?.disabled, true, "retirement is still pending");
assert.ok(changeState(source.recordId!, "ended", entry).ok);
for (const candidates of [[neighbor], [{ ...target, pid: neighbor.pid }], [{ ...target, unseen: true }], [target, target]]) {
  rows.sessions = candidates;
  assert.equal(card.face().buttons[0]?.disabled, true, "unconfirmed, unobserved or ambiguous rows cannot end the task");
}
rows.sessions = [neighbor, source, target];
assert.ok((await card.press("done")).ok, "a stale source click does not confirm the successor");
assert.deepEqual(effects, [], "no relay acceptance, workflow completion, close request, history or Activity during a move");
assert.equal(readFileSync(file, "utf8"), "Delivered the change.\n");
const ready = card.face().buttons[0]!;
assert.equal(ready.label, "End task");
assert.ok((await card.press(ready.id)).ok);
assert.deepEqual(effects, ["accept", "finish:101", "running", "send:101", "running"], "history and success wait until the session closes after its note");
const request = readRequest(keyOf(target.cwd));
assert.equal(request?.endsTask?.activity, "activity", "the close request remembers the Done card's Activity item");
assert.equal(request?.endsTask?.task, "task");
assert.equal(request?.endsTask?.session.pid, 101);
console.log("ok   a Done click racing a move leaves the same card pending until the user confirms the linked successor");
