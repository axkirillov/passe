import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { refreshQueue } from "./refresh-queue.ts";

const source = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
let startup = "";
function visit(node: ts.Node): void {
  if (ts.isCallExpression(node) && node.expression.getText(source) === "app.whenReady().then") {
    const timedStart = node.arguments[0];
    assert.ok(timedStart && ts.isCallExpression(timedStart) && timedStart.expression.getText(source) === "timed");
    const callback = timedStart.arguments[1];
    assert.ok(callback && ts.isArrowFunction(callback) && ts.isBlock(callback.body));
    const statements = callback.body.statements;
    const firstTick = statements.findIndex(statement => statement.getText(source) === "tick();");
    assert.ok(firstTick >= 0);
    startup = statements.slice(firstTick).map(statement => statement.getText(source)).join("\n");
  }
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(startup, "exercise the actual startup after event handlers and timers are registered");
const js = ts.transpileModule(startup, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

for (const firstPage of ["empty", "document", "skipped"] as const) for (const dark of [false, true]) {
  const events: string[] = [];
  let reads = 0;
  let complete: (() => void) | undefined;
  const lineReads = refreshQueue({
    read: () => { reads++; return new Promise<void>(resolve => { complete = resolve; }); },
    publish: () => { events.push("publish"); return true; },
    failed: error => { throw error; },
  });
  const context = vm.createContext({
    dark,
    refreshTrackerPlugins() {},
    lineReads,
    tick: () => {
      events.push(firstPage);
      if (firstPage !== "skipped") void lineReads.request(true);
    },
    argument: () => undefined,
    round: () => "on",
    openChannel: () => events.push("channel"),
    phase() {},
  });
  vm.runInContext(js, context);
  assert.equal(reads, 0, "startup does not block on process reads");
  const pending = lineReads.request();
  await Promise.resolve();
  assert.equal(reads, 1, `${firstPage} startup starts exactly one read`);
  assert.deepEqual(events, [firstPage, "channel"]);
  complete!();
  assert.equal(await pending, true);
  assert.deepEqual(events, [firstPage, "channel", "publish"]);
}
console.log("ok   startup joins the first tick's read, falls back when needed, and keeps the window available while loading");
