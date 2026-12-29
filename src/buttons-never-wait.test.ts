import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import { underway } from "./actions.ts";

const source = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const extracted = [
  "underWay", "rowName", "rowAct", "drawnSession", "closeExpo", "closeRow", "archiveRow", "doneRow", "parkRow",
  "askEndAgainRow", "reviveOne", "chooseRestart", "bringBack", "forgetOne", "openLog", "showDocument", "putFirst", "renameRow",
];
const onDrawnRow = ["taskIdOf", "openLog", "showDocument", "putFirst", "renameRow", "moveRow", "openActions", "openPr", "forgetOne"];
const fullRead = /\b(?:sweepLater|sweepAsync|loadPlugins|reloadActivityPlugins)\(/;
const functions = new Map<string, string>();
const handlers = new Map<string, ts.Node>();

function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node.getText(source));
  if (ts.isCallExpression(node) && /^ipcMain\.(?:on|handle)$/.test(node.expression.getText(source))) {
    const [channel, handler] = node.arguments;
    if (channel && handler && ts.isStringLiteral(channel)) handlers.set(channel.text, handler);
  }
  ts.forEachChild(node, visit);
}
visit(source);

function readsBeforeAnswering(node: ts.Node): boolean {
  if (ts.isCallExpression(node)) {
    const called = node.expression.getText(source);
    if (called === "underWay") return false;
    if (fullRead.test(`${called}(`)) return true;
  }
  return ts.forEachChild(node, child => readsBeforeAnswering(child) || undefined) ?? false;
}

for (const name of onDrawnRow) {
  assert.ok(functions.has(name), `${name} is in main.ts`);
  assert.doesNotMatch(functions.get(name)!, fullRead, `${name} answers from the row already drawn`);
}
for (const channel of ["line:act", "line:button", "line:restore", "line:forget", "line:rename", "parked:unpark", "parked:archive", "activity:take", "activity:dismiss"]) {
  assert.ok(handlers.has(channel), `${channel} is handled`);
  assert.equal(readsBeforeAnswering(handlers.get(channel)!), false, `${channel} shows its effect before any full read`);
}

type Post = { id: string; state: string; title: string; target?: string; gone?: boolean };
const row = { sessionId: "one", worktree: "tree-one", cwd: "/tree-one", bucket: "idle", request: { queued: "waiting" } };
const expo = { sessionId: "expo", worktree: "tree-expo", address: "expo:1" };
const gone = { sessionId: "lost", worktree: "tree-lost" };
const posts: Post[] = [];
const effects: string[] = [];
let reads = 0;
let ids = 0;
const neverRead = () => { reads++; return new Promise<never>(() => {}); };
const pressed = new Map<string, string>();
const context = createContext({
  underway, pressed, menuSource: undefined, rowMenuUp: true, quitting: false, readRequest: 0,
  line: { sessions: [row], expos: [expo], gone: [gone] },
  sweepLater: neverRead, lineReads: { request: neverRead },
  post: (update: Post) => posts.push(update), randomUUID: () => `press-${++ids}`,
  keepKeys() {}, stale() {}, refresh: () => effects.push("refresh"),
  pickFromAct: () => undefined, acceptOnScreen: () => {}, sameParkingSession: () => true,
  forget: (one: typeof gone) => effects.push(`forget ${one.worktree}`),
  requestSource: () => ({ queue: { flip: (task: string) => effects.push(`first ${task}`) } }),
  taskOf: (cwd: string) => cwd, renameTask: (_task: string, name: string) => name,
  sessionLog: () => "/log", logId: () => "log", firstLogPage: () => "/log/goal.md",
  openPage: (page: { source: string }) => { effects.push(`page ${page.source}`); return { drawn: true }; },
  process: { stderr: { write() {} } },
});
for (const name of extracted) assert.ok(functions.has(name), `${name} is in main.ts`);
const api = runInContext(ts.transpileModule(`${extracted.map(name => functions.get(name)).join("\n")}\n({${extracted.join(",")}})`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText, context);
const turn = () => new Promise<void>(done => setImmediate(done));

for (const [act, id, target, title] of [
  ["park", "one", "tree-one", underway.park],
  ["archive", "one", "tree-one", underway.archive],
  ["done", "one", "tree-one", underway.done],
  ["close", "one", "tree-one", underway.close],
  ["askEndAgain", "one", "tree-one", "Asking again"],
  ["revive", "one", "tree-one", "Bringing it back"],
  ["effort:high", "one", "tree-one", "Restarting"],
  ["closeExpo", "expo", "tree-expo", underway.close],
] as const) {
  posts.length = 0;
  reads = 0;
  void api.rowAct(id, act);
  assert.deepEqual(posts.map(({ state, title, target }) => ({ state, title, target })), [{ state: "running", title, target }], `${act} shows at once`);
  await turn();
  assert.equal(reads, 1, `${act} checks the session behind the press`);
  const again = await api.rowAct(id, act);
  assert.deepEqual({ ok: again.ok, quiet: again.quiet }, { ok: true, quiet: true }, `a second ${act} is only noted`);
  assert.equal(reads, 1, `a second ${act} starts nothing`);
  assert.equal(posts.length, 1);
  pressed.clear();
}

posts.length = 0;
void api.bringBack("lost");
assert.deepEqual(posts.map(({ state, target }) => [state, target]), [["running", "tree-lost"]], "a lost session shows at once that it is coming back");
pressed.clear();

reads = 0;
effects.length = 0;
api.forgetOne("lost");
await api.putFirst("one");
await api.openLog("one");
assert.deepEqual({ ...await api.renameRow("one", "new name") }, { ok: true, named: "new name" });
assert.deepEqual(effects.filter(effect => effect !== "refresh"), ["forget tree-lost", "first /tree-one", "page /log/goal.md"]);
assert.equal(reads, 0, "a press on a drawn row reads nothing again");

posts.length = 0;
await assert.rejects(api.underWay("key", "Working", "target", async () => { throw new Error("work failed"); }), /work failed/);
assert.deepEqual(posts.map(update => update.gone ?? false), [false, true], "the running item goes when the work fails");
assert.equal(posts[0]!.id, posts[1]!.id);
assert.equal(await api.underWay("key", "Working", "target", async () => "finished"), "finished", "the button can be pressed again afterwards");
console.log("ok   every press shows its effect before passe reads the sessions or plugins again");
