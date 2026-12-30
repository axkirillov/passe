import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import ts from "typescript";
import { artifactPage, markdownFile, opensInChrome } from "./artifacts.ts";

const source = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const names = new Set(["openLog", "openParkedLog", "showLogAt", "showLogPage", "openArtifact", "openPage", "readerPage", "makeReadView", "endRead", "showDocument", "browse"]);
const selected: string[] = [];
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && names.has(node.name?.text ?? "")) selected.push(node.getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(selected.length, names.size);
const js = ts.transpileModule(`${selected.join("\n")}\n({${[...names].join(",")}})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const home = mkdtempSync(join(tmpdir(), "passe-log-navigation-"));
const first = join(home, "goal.md");
const second = join(home, "progress.md");
const artifact = join(home, "report.markdown");
const tree = join(home, "tree");
const book = { id: "book", cwd: tree, session: "one" };
const row = { sessionId: "one", cwd: tree, worktree: "one", request: { queued: "waiting" } };
const lookups: { resolve(value: { sessions: (typeof row)[] }): void; reject(error: Error): void }[] = [];
const views: View[] = [];
const errors: string[] = [];
class View {
  loaded: string[] = [];
  preload: string;
  webContents = Object.assign(new EventEmitter(), { loadURL: (url: string) => { this.loaded.push(url); }, close() {}, isDestroyed: () => false });
  constructor(options: { webPreferences: { preload: string } }) {
    this.preload = options.webPreferences.preload;
    views.push(this);
  }
}
const context = vm.createContext({
  readRequest: 0, quitting: false, linkedEditor: { active: () => false },
  win: { contentView: { addChildView() {}, removeChildView() {} }, isDestroyed: () => false },
  WebContentsView: View, __dirname: home, join, dirname, pathToFileURL, layout() {}, keepKeys() {}, claimKeys() {},
  readingRound: null, readingPage: null, readerChild: null, readView: null, readingUrl: null, readOnTop: false,
  asked: "waiting", books: [book], existsSync: (path: string) => { try { statSync(path); return true; } catch { return false; } },
  readFileSync, statSync, artifactPage,
  endBrowse() {}, markdownFile, opensInChrome, homedir: () => home, tilde: (p: string) => p,
  sessionLog: () => home, logId: () => book.id, firstLogPage: () => first,
  logPagesOf: () => [{ path: first }, { path: second }], parkedRecord: () => row, parkedTaskId: () => book.id,
  drawnSession: (id: string) => new Promise((resolve, reject) => lookups.push({ resolve: seen => resolve(seen.sessions.find(one => one.sessionId === id)), reject })),
  browsing: true, booksView: { webContents: { focus() {}, send() {} } }, endWorkflows() {}, closeRowMenu() {},
  endComposer() {}, endPrune() {}, reloadModels() {}, windowUp: () => true, startTaskReads() {}, whenLoaded() {},
  browsingTask: null, historyRequest: 0, booksRequest: 0, browsingDirect: false,
  process: { env: {}, stderr: { write: (text: string) => errors.push(text) } },
  stopReader: () => assert.fail("reading a page must not touch a relay"),
  spawn: () => assert.fail("reading a page must not start a program"),
});
const api = vm.runInContext(js, context);
const readerPage = (contents: unknown) => ({ ...api.readerPage(contents) });
const shown = () => readerPage(context.readView.webContents);

try {
  mkdirSync(tree);
  for (const [file, text] of [[first, "# Goal\n"], [second, "# Progress\n"], [artifact, "# Report\n"]]) writeFileSync(file, text);
  const live = api.openLog("one");
  assert.equal(views.length, 0, "a log opens once its row is known");
  lookups.shift()!.resolve({ sessions: [row] });
  await live;
  assert.equal(views.at(-1)!.preload, join(home, "reader-preload.cjs"));
  assert.deepEqual(views.at(-1)!.loaded, [pathToFileURL(join(home, "reader.html")).href], "passe draws the page itself");
  assert.deepEqual(shown(), { markdown: "# Goal\n", base: home });
  assert.equal(context.readingPage.source, first);
  assert.equal(context.readingPage.cwd, tree);
  assert.equal(context.readingPage.log.owner, row.sessionId);
  const oldView = context.readView;
  assert.equal((await api.showLogPage(artifact)).drawn, false);
  assert.equal((await api.showLogPage(second)).drawn, true);
  oldView.webContents.emit("destroyed");
  assert.equal(context.readingPage.source, second, "late destruction cannot close the replacement");
  assert.deepEqual(readerPage(oldView.webContents), { why: "This page is no longer open." });
  assert.equal(shown().markdown, "# Progress\n");

  const opened = api.openArtifact(artifact, book.id);
  assert.equal((await opened).drawn, true);
  assert.equal(shown().markdown, "# Report\n");
  assert.equal(context.readingPage.log, undefined);
  writeFileSync(artifact, "# Updated while open\n");
  assert.equal(shown().markdown, "# Updated while open\n", "the page reads the file, not a copy");
  context.readView.webContents.emit("destroyed");
  assert.equal(context.readView, null);
  assert.equal(readFileSync(artifact, "utf8"), "# Updated while open\n");
  assert.equal(context.asked, "waiting");

  for (const open of [() => api.showLogAt(book.id), () => api.openParkedLog("parked")]) {
    await open();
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
    const before: number = views.length;
    lookup.resolve({ sessions: [row] });
    await late;
    assert.equal(views.length, before, `${next} supersedes a pending row lookup`);
    context.quitting = false;
  }
  const failedLookup = api.openLog("one");
  lookups.shift()!.reject(new Error("fixture lookup failed"));
  await failedLookup;
  assert.equal(errors.length, 1);
  assert.match(errors[0], /fixture lookup failed/);
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log("ok   log pages and artifacts open in passe's own reader, scoped to the current selection and independent of pending replies");
