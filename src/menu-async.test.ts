import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
let body = "";
function visit(node: ts.Node): void {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "menuItems") body = node.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(body, "exercise the actual main-process menu reader");
const js = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const pendingRestart = { label: "High", flag: "--thinking high" };
const session = { sessionId: "live", pendingRestart };
const switcher = () => [];
const steps = [{ act: "snooze", label: "Later" }];
const expo = [{ kind: "act", act: "closeExpo" }];
let keys = 0;
const context = vm.createContext({
  line: { sessions: [session], expos: [{ sessionId: "expo" }] },
  rowMenuUp: false,
  menuSource: undefined,
  keepKeys: () => keys++,
  lineSwitcher: switcher,
  reloadModels() {},
  rowItems: (...args: unknown[]) => args,
  expoItems: () => expo,
  waitingSteps: () => steps,
});
const open = vm.runInContext(`${js}\nmenuItems`, context);
assert.deepEqual(open("live"), [session, pendingRestart, switcher, steps], "the drawn row supplies its actions without a scan or plugin discovery");
assert.equal(context.rowMenuUp, true);
assert.equal(keys, 1);
assert.equal(context.menuSource, session, "parking keeps the identity of the row whose menu opened");
assert.equal(open("expo"), expo);
assert.equal(context.menuSource, undefined);
context.line.sessions = [];
assert.equal(open("live").length, 0, "a row removed by a refresh supplies no actions");
context.line = null;
assert.equal(open("live").length, 0, "opening during startup does not trigger a scan");
console.log("ok   row menus use the published Line without waiting for a refresh");
