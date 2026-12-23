import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ActivityUpdate } from "./activity.ts";
import type { Session } from "./line.ts";
import type { AskCardContext, AskCardInstance } from "./plugins.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-done-relays-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { createRecord } = await import("./session-record.ts");
const { archive } = await import("./archive.ts");
const { doneTarget, endTargetOf, sameTarget } = await import("./done-target.ts");
const { askCard: doneCard } = await import("../plugins/done-card/index.ts");
const { bundledAskCards, keyed } = await import("./plugins.ts");
const { askOf, writeAsk, readAskData } = await import("./ask.ts");
const { notDone, underway } = await import("./actions.ts");

const entry = { cause: "test", by: "window" as const };
const record = createRecord({ state: "live", origin: "launched", agent: "pi", harnessId: "source", run: { worktree: home, pid: 100, startedAt: Date.now() } }, entry);
const source: Session = { sessionId: "source", recordId: record.id, agent: "pi", pid: 100, cwd: home, worktree: "w", address: "w:@1.%100", status: "idle" } as Session;
const file = writeAsk("done", source, "Delivered the change.");
const note = join(home, "note.md");
source.request = { source: note, onScreen: false };

const main = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const bodies: string[] = [];
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && ["doneEnding", "endFromDoneCard", "askLeftQueue"].includes(node.name?.text ?? "")) bodies.push(node.getText(main));
  ts.forEachChild(node, visit);
}
visit(main);
const js = ts.transpileModule(bodies.join("\n") + "\ndoneEnding", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const url = "http://127.0.0.1:9";
let tickets = [{ source: file, url }, { source: note }];
const effects: string[] = [];
const closed: unknown[][] = [];
const ending = runInNewContext(js, {
  doneTarget, endTargetOf, sameTarget, readAskData, askCardFor: { url }, showing: url, line: { sessions: [source] },
  sweepLater: async () => { throw new Error("pressing Done must not wait for a line refresh"); },
  taskIdFor: () => "task", refresh() {}, showAskFace() {}, randomUUID: () => "activity",
  runner: { workflows: { archive(row: Session, finish: boolean) {
    if (finish) effects.push(`finish:${row.pid}`);
    return true;
  } } },
  docView: { webContents: {} },
  answerCard: async (answered: string) => { effects.push("accept"); tickets = tickets.filter((one) => one.source !== answered); return { ok: true }; },
  closeRequests: (...args: unknown[]) => { closed.push(args); tickets = tickets.filter((one) => one.source === args[3]); return true; },
  taskOf: () => "task", queue: () => tickets, acceptWaitMs: 1_000, acceptPollMs: 10, setTimeout,
  askToArchive: archive, sendFromClickWatching: () => async (row: Session) => { effects.push(`send:${row.pid}`); return { ok: true }; },
  notDone, underway, post: (update: ActivityUpdate) => effects.push(update.quiet ? `quiet ${update.state}` : update.state),
  recordDone: (row: Session) => effects.push(`record:${row.pid}`),
});

const done = ending({ ...askOf(file), url });
const opened = doneCard.open({ endTarget: done.target, endTask: done.end, update() {}, decline: async () => ({ ok: true }) } as unknown as AskCardContext);
const card: AskCardInstance = { ...opened, face: () => keyed(opened.face(), bundledAskCards()[0]!.keys) };
assert.equal(card.face().buttons[0]?.disabled, undefined, "another open relay does not disable Done");
const result = await card.press("done");
assert.equal(result.ok, true, "Done ends the task while another relay from the session is open");
assert.deepEqual(effects, ["accept", "finish:100", "quiet running", "send:100", "quiet running"], "the archive goes on after its handoff note");
assert.equal(closed.length, 1, "the session's other relays are closed once");
assert.equal(closed[0]![3], file, "the Done card itself is accepted, not killed");
assert.deepEqual(tickets, [], "no relay from the session is left in the queue");
console.log("ok   Done on a card ends the task and closes the session's other open relay without a line refresh");
