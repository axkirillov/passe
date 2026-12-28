import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { front } from "./front.ts";
import type { Waiting } from "@axkirillov/relay-contract/queue";

const source = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const names = ["tick", "shelve", "logOnScreen", "shut"];
const functions = new Map<string, string>();
function visit(node: ts.Node): void {
  if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) functions.set(node.name.text, node.getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(functions.size, names.length, "exercise the actual main-process tick and its helpers");
const js = ts.transpileModule([...functions.values()].join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const book = "/fixture/log/goal.md";
const ticket: Waiting = { name: "first", at: 1, pid: 1, rank: "normal", source: "/fixture/reply.md", url: "http://fixture/first" };

function rig() {
  let waiting = [ticket];
  let latest = waiting;
  let reads = 0;
  const shown: string[] = [];
  let empty = 0;
  let paints = 0;
  let linked = false;
  const context = vm.createContext({
    quitting: false, linkedEditor: { active: () => linked }, phase: () => {},
    waitingReads: {
      request: () => { reads++; latest = waiting.map(row => ({ ...row })); },
      latest: () => latest,
    }, front,
    asked: null, pendingCardJump: null, noteClosed: () => {}, putAwayAt: 0, showing: ticket.url, docReady: true,
    readingPage: { source: book, log: { id: "book" } },
    asking: false, paletting: false, acting: false, composing: false, editing: false, browsing: false,
    pruning: false, settling: false, readView: null, askCardFor: null,
    logId: (path: string) => path.startsWith("/fixture/log/") ? "book" : null,
    logWrittenAt: () => 1, summaryOf: () => "/fixture/log/SUMMARY.md",
    shelfMark: `${book}\u00001`, shelved: book, win: {}, layout: () => {}, paintLogPages: () => paints++,
    show: (url: string) => { shown.push(url); context.showing = url; }, showEmpty: () => empty++, syncAskCard: () => {},
  });
  vm.runInContext(js, context);
  return {
    context, shown,
    tick: () => vm.runInContext("tick()", context),
    reads: () => reads,
    empty: () => empty,
    paints: () => paints,
    queue: (next: Waiting[]) => { waiting = next; },
    link: () => { linked = true; },
  };
}

const steady = rig();
steady.tick();
assert.equal(steady.reads(), 1, "one queue read while a log is open");
assert.equal(steady.paints(), 0, "an unchanged page shelf is not repainted");
assert.deepEqual(steady.shown, [], "an unchanged document is not reloaded");
steady.queue([{ ...ticket, name: "new", at: 2, url: "http://fixture/new" }]);
steady.tick();
assert.equal(steady.reads(), 2, "every tick asks for a fresh read");
assert.deepEqual(steady.shown, ["http://fixture/new"]);
steady.queue([]);
steady.tick();
assert.equal(steady.reads(), 3);
assert.equal(steady.empty(), 1, "a removed ticket is noticed on the next tick");

assert.equal(steady.context.shelved, book, "queue changes behind the preview do not replace the log shelf");

for (const mode of ["quitting", "linked"]) {
  const paused = rig();
  if (mode === "quitting") paused.context.quitting = true;
  else paused.link();
  paused.tick();
  assert.equal(paused.reads(), 0, "inactive ticks do no queue work");
}

const covered = rig();
covered.context.composing = true;
covered.tick();
assert.equal(covered.reads(), 1);
assert.equal(covered.context.shelved, null, "an overlay still hides the log shelf");
assert.equal(vm.runInContext("logOnScreen()", covered.context), false);
assert.equal(covered.reads(), 1, "covered log checks stay lazy outside a tick");
covered.context.composing = false;
assert.equal(vm.runInContext("logOnScreen()", covered.context), true);
assert.equal(covered.reads(), 1, "standalone checks use the latest read and touch no disk");
covered.queue([]);
covered.tick();
assert.equal(vm.runInContext("logOnScreen()", covered.context), true, "a log preview needs no queue ticket");
covered.context.readingPage = { source: "/fixture/artifact.md" };
assert.equal(vm.runInContext("logOnScreen()", covered.context), false, "an artifact is not a log");
assert.equal(covered.reads(), 2);

const reopened = rig();
vm.runInContext("shut()", reopened.context);
reopened.tick();
assert.equal(reopened.empty(), 1, "closing the window puts the waiting card away");
reopened.context.asked = ticket.name;
reopened.context.showing = null;
reopened.tick();
reopened.tick();
assert.deepEqual(reopened.shown, [ticket.url], "a card opened after the close stays on screen");
assert.equal(reopened.empty(), 1);
vm.runInContext("shut()", reopened.context);
reopened.tick();
assert.equal(reopened.empty(), 2, "closing the window again puts the opened card away");

console.log("ok   a queue tick shares one snapshot without changing log transitions");
