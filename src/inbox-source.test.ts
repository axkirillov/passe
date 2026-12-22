import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { inboxContext, orderedInbox, sourceCache } from "./inbox-sources.ts";
import { takeFromInbox } from "./inbox-take.ts";
import { installPlugins, listInstalledPlugins, removePlugin } from "./plugin-install.ts";

const home = mkdtempSync(join(tmpdir(), "passe-inbox-source-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const installed = sourceCache();
const context = { ...inboxContext(), openRequests: () => ["TASK-22"] };
const { inbox, taskHome } = context;
const ledger = join(taskHome, "jira-inbox.json");
const calls = join(home, "calls");
try {
  const note = inbox.add("my note", Date.now());
  const manual = inbox.add("TASK-25", Date.now());
  assert.deepEqual(await installed(), []);
  assert.deepEqual(takeFromInbox("TASK-23", undefined, undefined, await installed()), { changed: false });
  assert.equal(existsSync(ledger), false);

  const [plugin] = installPlugins(join(import.meta.dirname, "../plugins/jira-inbox"));
  assert.deepEqual((await listInstalledPlugins()).plugins.map(p => p.provides), [["inboxSource"]]);
  const sources = await installed();
  const source = sources[0]!;
  const twg = join(home, "twg");
  writeFileSync(twg, `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
const jql = process.argv[process.argv.indexOf("--jql") + 1];
appendFileSync(${JSON.stringify(calls)}, jql + "\\n");
const keys = jql === "assigned" ? ["TASK-21", "TASK-22", "TASK-23", "TASK-25"] : jql === "sprint" ? ["TASK-25"] : ["TASK-21"];
console.log(JSON.stringify({data: {issues: keys.map(key => ({ key, summary: "task", issuetype: "Bug" }))}}));
`, { mode: 0o700 });
  process.env.PASSE_TWG = twg;
  writeFileSync(join(taskHome, "passe.json"), JSON.stringify({ jira: false }));
  assert.equal(await source.sync!(context), false);
  assert.equal(await source.sync!({ ...context, manual: true }), false);
  assert.equal(existsSync(calls), false);
  writeFileSync(join(taskHome, "passe.json"), JSON.stringify({ jira: { jql: "assigned", sprintJql: "sprint" } }));
  writeFileSync(join(plugin!.dir, "plugin.json"), JSON.stringify({ flaggedJql: "flags", firstJql: "first", site: "example.atlassian.net" }));
  writeFileSync(ledger, JSON.stringify({ "TASK-23": "already-dismissed" }));
  assert.equal(await source.sync!(context), true);
  assert.equal(await source.sync!(context), false);
  assert.equal(readFileSync(calls, "utf8"), "assigned\nflags\nsprint\nfirst\n");
  assert.equal(await source.sync!({ ...context, manual: true }), false);
  assert.equal(await source.sync!(context), false);
  assert.equal(readFileSync(calls, "utf8"), "assigned\nflags\nsprint\nfirst\n".repeat(2));
  const mirrored = inbox.list().find(item => item.text.includes("TASK-21"))!;
  assert.equal(mirrored.text, "---\ntype: Bug\n---\nTASK-21 task\nhttps://example.atlassian.net/browse/TASK-21");
  assert.deepEqual(orderedInbox(inbox.list(), sources, context).map(({ id, onTop }) => [id, !!onTop]), [[manual.id, true], [mirrored.id, true], [note.id, false]]);
  assert.deepEqual(orderedInbox(inbox.list(), sources, context).filter(item => item.blocked).map(item => item.id), [mirrored.id]);
  assert.deepEqual(takeFromInbox("TASK-21", undefined, undefined, sources), { changed: true });
  removePlugin("jira-inbox");
  const record = readFileSync(ledger, "utf8");
  assert.deepEqual(await installed(), []);
  takeFromInbox("TASK-77", manual.id, undefined, await installed());
  assert.deepEqual(inbox.list(), [note]);
  assert.equal(readFileSync(ledger, "utf8"), record);
} finally { rmSync(home, { recursive: true, force: true }); }
