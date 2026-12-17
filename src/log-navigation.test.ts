import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { read as readRound } from "@axkirillov/relay-contract/round";
import { markdownFile, opensInChrome, writePreview } from "./artifacts.ts";
import { withoutSessionMarkers } from "./session-markers.ts";

const source = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const names = new Set(["openLog", "openParkedLog", "showLogAt", "showLogPage", "openArtifact", "openPage", "serveRead", "drawServed", "makeReadView", "endRead", "showDocument", "browse"]);
const selected: string[] = [];
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && names.has(node.name?.text ?? "")) selected.push(node.getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(selected.length, names.size);
const js = ts.transpileModule(`${selected.join("\n")}\n({${[...names].join(",")}})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const home = mkdtempSync(join(tmpdir(), "passe-log-navigation-"));
const previews = join(home, "previews");
const first = join(home, "goal.md");
const second = join(home, "progress.md");
const artifact = join(home, "report.markdown");
const tree = join(home, "tree");
const book = { id: "book", cwd: tree, session: "one" };
const row = { sessionId: "one", cwd: tree, worktree: "one", relay: { queued: "waiting" } };
const lookups: { resolve(value: { sessions: (typeof row)[] }): void; reject(error: Error): void }[] = [];
const launches: { dir: string; ready(): void; fail(): void; stopped: boolean }[] = [];
const errors: string[] = [];
class View {
  webContents = Object.assign(new EventEmitter(), { loadURL() {}, close() {}, isDestroyed: () => false });
}
const context = vm.createContext({
  readRequest: 0, quitting: false, linkedEditor: { active: () => false },
  win: { contentView: { addChildView() {}, removeChildView() {} }, isDestroyed: () => false },
  WebContentsView: View, __dirname: home, join, layout() {}, keepKeys() {}, claimKeys() {},
  readingRound: null, readingPage: null, readRelay: null, readView: null, readingUrl: null, readOnTop: false,
  asked: "waiting", books: [book], existsSync, mkdtempSync, rmSync, writeFileSync, tmpdir: () => previews,
  endBrowse() {}, markdownFile, opensInChrome, writePreview, homedir: () => home, tilde: (p: string) => p,
  sessionLog: () => home, logId: () => book.id, firstLogPage: () => first,
  logPagesOf: () => [{ path: first }, { path: second }], parkedRecord: () => row, parkedTaskId: () => book.id,
  sweepLater: () => new Promise((resolve, reject) => lookups.push({ resolve, reject })),
  browsing: true, booksView: { webContents: { focus() {}, send() {} } }, endWorkflows() {}, closeRowMenu() {},
  endCompose() {}, endPrune() {}, reloadModels() {}, windowUp: () => true, startTaskReads() {}, whenLoaded() {},
  browsingTask: null, historyRequest: 0, booksRequest: 0, browsingDirect: false,
  relayBin: () => ({ path: "relay" }), setTimeout, clearTimeout, readWaitMs: 10000,
  withoutSessionMarkers, toolEnv: () => ({ PATH: "/fixture", CLAUDE_CODE_SESSION_ID: "parent", RELAY_SESSION: "parent", PASSE_SESSION: "parent" }),
  process: { env: {}, stderr: { write: (text: string) => errors.push(text) } },
  lastLine: (text: string) => text.trim(), stopRelay: (child: { kill(): void }) => child.kill(),
  spawn: (bin: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
    assert.equal(bin, "relay");
    assert.deepEqual(options.env, { PATH: "/fixture" });
    assert.equal(args.length, 2);
    assert.equal(args[0], "--read", "user-opened pages must not start a relay that accepts replies");
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => { launch.stopped = true; },
    });
    const launch = { dir: args[1], stopped: false, ready: () => child.stdout.emit("data", Buffer.from("http://fixture/\n")), fail: () => child.emit("exit", 2) };
    launches.push(launch);
    return child;
  },
});
const api = vm.runInContext(js, context);
const latest = () => launches.at(-1)!;
function finish() { latest().ready(); }

try {
  mkdirSync(previews);
  mkdirSync(tree);
  for (const [file, text] of [[first, "# Goal\n"], [second, "# Progress\n"], [artifact, "# Report\n"]]) writeFileSync(file, text);
  const live = api.openLog("one");
  assert.equal(launches.length, 0, "opening a live log waits for the worker lookup");
  lookups.shift()!.resolve({ sessions: [row] });
  await new Promise(resolve => setImmediate(resolve));
  const snapshot = readRound(latest().dir);
  assert.equal(snapshot.shown, "# Goal\n");
  assert.equal(snapshot.source, first);
  assert.equal(snapshot.cwd, tree);
  finish();
  await live;
  assert.equal(context.readingPage.log.owner, row.sessionId);
  const previous = latest();
  const oldView = context.readView;
  assert.equal((await api.showLogPage(artifact)).drawn, false);
  const turn = api.showLogPage(second);
  assert.equal(previous.stopped, false, "keep the current page until the new viewer is ready");
  finish();
  assert.equal((await turn).drawn, true);
  oldView.webContents.emit("destroyed");
  assert.equal(context.readingPage.source, second, "late destruction cannot close the replacement");
  assert.equal(existsSync(previous.dir), false);
  assert.equal(previous.stopped, true);

  const failed = api.showLogPage(first);
  latest().fail();
  assert.equal((await failed).drawn, false);
  assert.equal(context.readingPage.source, second);
  assert.equal(existsSync(latest().dir), false);

  const pending = api.showLogPage(first);
  const superseded = latest();
  const opened = api.openArtifact(artifact, book.id);
  assert.equal(readRound(latest().dir).shown, "# Report\n");
  finish();
  assert.equal((await opened).drawn, true);
  superseded.ready();
  assert.equal((await pending).drawn, false);
  assert.equal(superseded.stopped, true);
  assert.equal(context.readingPage.log, undefined);
  writeFileSync(artifact, "# Updated while open\n");
  context.readView.webContents.emit("destroyed");
  assert.equal(latest().stopped, true);
  assert.equal(readFileSync(artifact, "utf8"), "# Updated while open\n");
  assert.equal(context.asked, "waiting");
  assert.deepEqual(readdirSync(previews), []);

  for (const open of [() => api.showLogAt(book.id), () => api.openParkedLog("parked")]) {
    const opening = open();
    finish();
    await opening;
    assert.equal(context.readingPage.log.id, book.id);
    assert.equal(context.readingPage.source, first);
    api.endRead();
  }
  for (const next of ["close", "document", "browse", "row", "quit"]) {
    const late = api.openLog("one");
    const lookup = lookups.shift()!;
    if (next === "close") api.endRead();
    if (next === "document") {
      const opening = api.showDocument("one");
      lookups.shift()!.resolve({ sessions: [row] });
      await opening;
    }
    if (next === "browse") api.browse("other-task");
    if (next === "row") {
      const opening = api.openLog("another");
      lookups.shift()!.resolve({ sessions: [] });
      await opening;
    }
    if (next === "quit") context.quitting = true;
    const before: number = launches.length;
    lookup.resolve({ sessions: [row] });
    await late;
    assert.equal(launches.length, before, `${next} supersedes a pending row lookup`);
    context.quitting = false;
  }
  const failedLookup = api.openLog("one");
  lookups.shift()!.reject(new Error("fixture lookup failed"));
  await failedLookup;
  assert.equal(errors.length, 1);
  assert.match(errors[0], /fixture lookup failed/);
  assert.deepEqual(readdirSync(previews), []);
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log("ok   artifact and log previews are read-only, scoped to the current selection and independent of pending replies");
