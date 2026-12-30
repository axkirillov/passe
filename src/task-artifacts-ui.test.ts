import { fixtureProfiles } from "./fixture-profiles.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { exampleCatalog } from "./fixture-models.ts";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP task artifacts UI: Electron needs a display");
  process.exit(0);
}

const home = mkdtempSync(join(tmpdir(), "passe-task-artifacts-"));
const preload = join(home, "preload.cjs");
const main = join(home, "main.cjs");
const catalog = JSON.stringify({ ...exampleCatalog, profiles: fixtureProfiles });
const book = { id: "artifacts", title: "A task with many files", path: "/fixture/log", parts: 1, writtenAt: Date.now(), text: "Look at the task's history." };
const artifacts = Array.from({ length: 78 }, (_, i) => ({ name: i === 3 ? "<b>older</b>.md" : i === 4 ? "screenshots" : `report-${String(i).padStart(2, "0")}.log`, path: `/fixture/${i}`, folder: i === 4, size: 2048, writtenAt: Date.now() - i * 60000 }));
const sessions = [
  { agent: "pi", sessionId: "live", state: "working", startedAt: 200, recordedAt: 200, worktrees: ["/fixture/live"], transcripts: [], address: "fixture:0.0" },
  { agent: "pi", sessionId: "archived", state: "archived", startedAt: 100, recordedAt: 100, worktrees: ["/fixture/archived"], transcripts: [], archived: "archive-key" },
];
const requests = Array.from({ length: 8 }, (_, i) => ({ id: `request-${i}`, title: `Reply ${i}`, document: "reply.md", openedAt: 100 - i, answer: { unchanged: true } }));
writeFileSync(preload, `
let back;
window.artifactCount = 78;
window.sessions = ${JSON.stringify(sessions)};
window.tokens = undefined;
window.wakes = [];
window.openedArtifacts = [];
window.openedRequests = [];
window.focusedSessions = [];
window.restored = [];
window.passe = {
  errors: { act() {}, action: async () => undefined },
  logs: {
    onOpen(handler) { window.openTasks = () => handler({ task: null, mode: "tasks", catalog: ${catalog} }); },
    onClose() {},
    list: async () => [${JSON.stringify(book)}], texts: async ids => ids.map(id => ({ id, text: "Look at the task's history." })), requests: async () => ({}), close() {},
  },
  tasks: {
    onBack(handler) { back = handler; }, back() { back(); },
    detail: async () => ({ id: "artifacts", original: "Look at the task's history.", warnings: [], artifacts: ${JSON.stringify(artifacts)}.slice(0, window.artifactCount), sessions: window.sessions, tokens: window.tokens, requests: ${JSON.stringify(requests)} }),
    wake: async (agent, id) => { window.wakes.push([agent, id]); return { ok: true }; },
    artifact: async name => { window.openedArtifacts.push(name); return { drawn: true }; },
    focus: async (agent, id) => { window.focusedSessions.push(id); return { drawn: true }; },
    read: async id => { window.openedRequests.push(id); return { drawn: true }; },
    restore: async key => { window.restored.push(key); return { ok: false, why: "fixture remains open" }; },
  },
};
`);
writeFileSync(main, `
const assert = require("node:assert/strict");
const { app, BrowserWindow } = require("electron");
app.setPath("userData", ${JSON.stringify(join(home, "profile"))});
app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 720, height: 850, webPreferences: { preload: ${JSON.stringify(preload)}, contextIsolation: false, sandbox: false } });
  await win.loadFile(${JSON.stringify(resolve("dist/logs.html"))});
  const run = js => win.webContents.executeJavaScript(js);
  const settle = () => run("new Promise(done => setTimeout(done, 20))");
  const key = (value, extra = {}) => run(
    'document.dispatchEvent(new KeyboardEvent("keydown", { key: ' + JSON.stringify(value) + ', bubbles: true, ...' + JSON.stringify(extra) + ' }))'
  );
  const visible = () => run("[...document.querySelectorAll('.artifact')].filter(el => !el.closest('[data-hidden]')).map(el => el.querySelector('.artifact-name').textContent)");
  const selected = () => run("document.querySelector('#task-detail .row[data-on]')?.className");
  const label = () => run("document.getElementById('open-key').textContent");
  const conversationActions = () => run("Array.from(document.querySelectorAll('.task-current button, .conversation .opens')).filter(el => el.checkVisibility() && el.textContent === 'go to conversation').map(el => el.closest('.conversation') ? 'row' : 'summary')");
  const click = selector => run('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const reopen = async count => {
    await run('window.artifactCount = ' + count + '; window.openTasks()');
    await settle();
    await key("Enter");
    await settle();
    assert.equal(await run("document.getElementById('task-detail').hasAttribute('data-hidden')"), false);
  };

  for (const count of [0, 1, 3]) {
    await reopen(count);
    assert.deepEqual(await conversationActions(), ["row"]);
    assert.match(await selected(), /opens/);
    await key("ArrowUp");
    assert.equal(await label(), "open log");
    await key("ArrowDown");
    assert.equal(await label(), "go to conversation");
    assert.equal((await visible()).length, 0);
    await key("Tab");
    assert.deepEqual(await conversationActions(), ["summary"]);
    assert.equal((await visible()).length, count);
    assert.equal(await run("document.querySelector('.artifact-toggle')"), null);
    assert.equal(await run("document.querySelectorAll('.artifacts').length"), count ? 1 : 0);
    if (!count) {
      assert.equal(await run("document.querySelector('#record-artifacts').textContent"), "No artifacts saved for this task.");
      assert.equal(await run("document.getElementById('open-key').parentElement.hasAttribute('data-hidden')"), true);
    }
    await key("Tab", { shiftKey: true });
    assert.deepEqual(await conversationActions(), ["row"]);
    assert.match(await selected(), /opens/);
    assert.equal(await label(), "go to conversation");
  }

  await reopen(4);
  await click('#record-artifacts-tab');
  assert.equal((await visible()).length, 3);
  assert.equal(await run("document.querySelector('.artifact-toggle').textContent"), "show all 4 artifacts ▸");
  await click(".artifact-toggle");
  assert.equal((await visible()).length, 4);
  await key("ArrowDown");
  assert.equal(await run("document.querySelector('.artifact[data-on] .artifact-name').textContent"), "<b>older</b>.md");
  assert.equal(await run("document.querySelectorAll('.artifact b').length"), 0);
  await key("Enter");
  assert.deepEqual(await run("window.openedArtifacts"), ["<b>older</b>.md"]);

  await reopen(78);
  await key("Tab");
  assert.deepEqual(await visible(), ["report-00.log", "report-01.log", "report-02.log"]);
  assert.equal(await run("document.querySelector('[role=tab][aria-selected=true]').textContent"), "Artifacts 78");
  for (let i = 0; i < 3; i++) await key("ArrowDown");
  assert.match(await selected(), /artifact-toggle/);
  assert.equal(await label(), "show all artifacts");
  await key("Enter");
  assert.equal((await visible()).length, 78);
  assert.equal(await run("document.querySelector('.artifact-toggle').getAttribute('aria-expanded')"), "true");
  assert.match(await selected(), /artifact-toggle/);
  assert.equal(await label(), "show fewer artifacts");
  assert.equal(await run("(()=>{const r=document.querySelector('.artifact-toggle').getBoundingClientRect();const d=document.getElementById('task-detail').getBoundingClientRect();return r.top>=d.top&&r.bottom<=d.bottom})()"), true);
  await key("ArrowDown");
  await key("ArrowDown");
  assert.equal(await run("document.querySelector('.artifact[data-on] .artifact-name').textContent"), "screenshots/");
  await key("Enter");
  assert.equal(await run("window.openedArtifacts.at(-1)"), "screenshots");
  await click(".artifact:last-child");
  assert.equal(await run("window.openedArtifacts.at(-1)"), "report-77.log");
  await key("ArrowDown");
  assert.equal(await label(), "open in reader", "ArrowDown cannot select another section's hidden row");
  await click('#record-conversations-tab');
  assert.equal(await label(), "go to conversation");
  await key("Enter");
  assert.deepEqual(await run("window.focusedSessions"), ["live"]);

  await key("Tab");
  await click(".artifact-toggle");
  assert.equal((await visible()).length, 3);
  assert.equal(await run("document.querySelector('.artifact-toggle').getAttribute('aria-expanded')"), "false");
  assert.match(await selected(), /artifact-toggle/);
  assert.equal(await run("document.querySelectorAll('#task-detail .row[data-on]').length"), 1);
  await key("Tab", { shiftKey: true });
  assert.equal(await label(), "go to conversation");
  await key("ArrowDown");
  assert.equal(await label(), "show details");
  await key("ArrowDown");
  assert.equal(await label(), "restore");
  assert.equal(await run("document.getElementById('drop-key-hint').hasAttribute('data-hidden')"), false);
  await key("d", { ctrlKey: true, code: "KeyD" });
  assert.match(await run("document.querySelector('.ask').textContent"), /Forget archived/);
  await key("Escape");
  await key("Enter");
  assert.match(await run("document.querySelector('.ask').textContent"), /restore archived/);
  await key("Enter");
  await settle();
  assert.deepEqual(await run("window.restored"), ["archive-key"]);

  await click('#record-requests-tab');
  await click(".request.earlier");
  assert.equal(await run("document.querySelectorAll('.request').length"), 8);
  assert.equal(await run("document.querySelector('.request[data-on] .request-title').textContent"), "Reply 5");
  await key("Enter");
  assert.deepEqual(await run("window.openedRequests"), ["request-5"]);
  await click('#record-artifacts-tab');
  for (let i = 0; i < 3; i++) {
    await click(".artifact-toggle");
    assert.equal((await visible()).length, 78);
    await key("j", { ctrlKey: true, code: "KeyJ" });
    assert.equal((await visible()).length, 3);
  }
  await click('#record-requests-tab');
  await click(".request:last-child");
  assert.equal(await run("window.openedRequests.at(-1)"), "request-7");
  assert.equal(await run("document.querySelector('.request[data-on] .request-title').textContent"), "Reply 7");
  await key("ArrowUp");
  await key("Enter");
  assert.equal(await run("window.openedRequests.at(-1)"), "request-6");

  await key("Tab");
  assert.equal(await run("document.querySelector('#record-usage').textContent"), "No token usage recorded for this task.");
  await click('#record-artifacts-tab');
  await click(".artifact-toggle");
  await key("Escape");
  assert.equal(await run("document.getElementById('task-detail').hasAttribute('data-hidden')"), true);
  await key("Enter");
  await settle();
  assert.equal((await visible()).length, 0);
  assert.equal(await label(), "go to conversation");
  assert.equal(await run("document.getElementById('task-detail').scrollTop"), 0);
  await key("Tab");
  assert.equal((await visible()).length, 3);

  await run("window.sessions = ['build', 'docs'].map(id => ({agent:'pi',sessionId:id,state:'waiting',startedAt:0,recordedAt:100,worktrees:['/fixture/release'],transcripts:[],schedule:{key:id,label:'Waiting for CI'}}))");
  await run("const tokens={input:100,output:25,cacheRead:0,cacheWrite5m:0,cacheWrite1h:0}; window.tokens={total:tokens,cost:0.02,unpriced:[],parts:[{model:'opus',agent:'claude',tokens,cost:0.02}]}");
  await reopen(2);
  assert.equal(await label(), 'Wake now');
  assert.deepEqual(await run("Array.from(document.querySelectorAll('.schedule-reason .muted'), e => e.textContent)"), ['pi in release (build)', 'pi in release (docs)']);
  await key('ArrowDown');
  assert.equal(await label(), 'Park it');
  await key('ArrowDown');
  await key('Enter');
  await settle();
  assert.deepEqual(await run('window.wakes'), [['pi','docs']]);
  await click('#record-usage-tab');
  assert.match(await run("document.querySelector('#record-usage').textContent"), /125 tokens/);
  await click('#refresh');
  await settle();
  assert.equal(await run("document.querySelector('[role=tab][aria-selected=true]').textContent"), 'Usage');
  win.setSize(400, 640);
  await settle();
  assert.equal(await run("(()=>{const row=document.querySelector('.task-schedule');return row.querySelector('button').offsetTop >= row.querySelector('.schedule-reason').offsetTop + row.querySelector('.schedule-reason').offsetHeight && row.scrollWidth <= row.clientWidth})()"), true);
  console.log("PASS task artifacts: small/large lists, safe filenames, files/folders, keyboard/mouse toggles, stable selection, conversation actions, request expansion and reopening");
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
`);

try {
  execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
  const electron = createRequire(import.meta.url)("electron") as string;
  const output = execFileSync(electron, [main], { encoding: "utf8", timeout: 40_000, env: { ...process.env, HOME: home } });
  assert.match(output, /PASS task artifacts:/);
  console.log(output.trim());
} finally {
  rmSync(home, { recursive: true, force: true });
}
