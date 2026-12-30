import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { inboxChecks } from "./inbox-sources.ts";
import { openSessionRequests } from "./sessions-cli.ts";
import { start } from "./log.ts";
import { archivedDir, requestFile, roundDir, tasksHome } from "./paths.ts";

const main = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
const source = ts.createSourceFile("main.ts", main, ts.ScriptTarget.Latest, true);
function inboxCheck(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "checkInboxSources") return node.getText(source);
  return ts.forEachChild(node, inboxCheck);
}
const check = ts.transpileModule(`(${inboxCheck(source)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-inbox-requests-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const original = fs.readdirSync;
try {
  const ids = ["20261201-080000-one", "20261201-090000-two", "20261201-100000-parked", "20261201-110000-scheduled"];
  const sessions = ids.slice(0, 2).map(id => ({ cwd: join(home, id) }));
  for (const [i, id] of ids.entries()) {
    start(id, id);
    writeFileSync(requestFile(id), id);
    mkdirSync(roundDir(id), { recursive: true });
    if (sessions[i]) writeFileSync(join(roundDir(id), "worktree"), sessions[i]!.cwd);
  }
  let inventories = 0;
  let archives = 0;
  fs.readdirSync = ((...args: Parameters<typeof original>) => {
    if (args[0] === tasksHome()) inventories++;
    if (args[0] === archivedDir()) archives++;
    return original(...args);
  }) as typeof original;
  syncBuiltinESMExports();
  let sends = 0;
  const modes: boolean[] = [];
  let due = false;
  const sources = [{ name: "inbox", sync({ openRequests, manual }: { openRequests(): string[]; manual: boolean }) {
    modes.push(manual);
    if (due) {
      assert.deepEqual(openRequests(), ids);
      assert.deepEqual(openRequests(), ids);
    }
  } }];
  let refreshed = 0;
  const context = vm.createContext({ useIssueSources: (installed: unknown) => { assert.equal(installed, sources); refreshed++; }, line: null, sendInbox: () => { sends++; }, loadInboxSources: async () => sources, inboxSources: sources,
    readInboxRequests: openSessionRequests, inboxContext: () => ({}), reportSourceError: (_name: string, error: Error) => { throw error; } });
  const checks = inboxChecks(vm.runInContext(check, context));
  await checks.poll();
  assert.equal(modes.length, 0, "startup waits for the published line rather than scanning processes on the main thread");
  context.line = { sessions, parked: [{ task: requestFile(ids[2]!) }], scheduled: [{ task: requestFile(ids[3]!) }] };
  await checks.poll();
  assert.equal(inventories, 0, "a source that is not due does not read task history");
  due = true;
  const poll = checks.poll();
  const refresh = checks.refresh();
  assert.equal(checks.refresh(), refresh, "repeat refreshes share the pending manual check");
  await Promise.all([poll, refresh]);
  assert.equal(inventories, 2, "one historical index serves every repeated request in each check");
  assert.deepEqual(modes, [false, false, true], "a click during a poll still requests an immediate source sync");
  assert.equal(sends, 1, "refresh rereads the list even when the source reports no changes");
  assert.equal(archives, 0, "closed tasks play no part in the open request list");
  sources.length = 0;
  await checks.refresh();
  assert.equal(refreshed, 2, "manual refresh also updates the issue providers");
  assert.equal(sends, 2, "with no sources installed, refresh still rereads local items");
} finally {
  fs.readdirSync = original;
  syncBuiltinESMExports();
  rmSync(home, { recursive: true, force: true });
}
