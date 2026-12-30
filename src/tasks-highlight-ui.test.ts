import { fixtureProfiles } from "./fixture-profiles.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { exampleCatalog } from "./fixture-models.ts";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP tasks highlight UI: Electron needs a display");
  process.exit(0);
}

const book = (id: string, title: string) => ({ id, title, path: `/logs/${id}`, parts: 1, writtenAt: Date.now(), text: `# ${title}\n\nwords.` });
const books = [book("only-in-requests", "Beta"), book("first", "Alpha one"), book("second", "Alpha two")];
const requested = { "only-in-requests": "alpha in a request answer" };
const catalog = JSON.stringify({ ...exampleCatalog, profiles: fixtureProfiles });

const home = mkdtempSync(join(tmpdir(), "passe-tasks-highlight-"));
const preload = join(home, "preload.cjs");
const main = join(home, "main.cjs");
writeFileSync(preload, `
let release;
const held = new Promise(done => { release = done; });
let opened;
window.requestsArrive = () => release(${JSON.stringify(requested)});
window.opened = () => opened;
window.passe = {
  errors: { act() {}, action: async () => undefined },
  logs: {
    onOpen(handler) { window.openTasks = () => handler({ task: null, mode: "tasks", catalog: ${catalog} }); },
    onClose() {},
    list: async () => ${JSON.stringify(books)},
    texts: async ids => ${JSON.stringify(books)}.filter(b => ids.includes(b.id)).map(b => ({ id: b.id, text: b.text })),
    cancelSearch() {},
    matches: async terms => ({ hits: terms.map(() => []), unreadable: 0 }),
    requests: () => held,
    open: async id => { opened = id; return { drawn: false, why: "held by the test" }; },
    close() {},
  },
  tasks: { onBack() {} },
};
`);
writeFileSync(main, `
const { app, BrowserWindow } = require("electron");
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { preload: ${JSON.stringify(preload)}, contextIsolation: false, sandbox: false } });
  await win.loadFile(${JSON.stringify(resolve("dist/logs.html"))});
  const run = js => win.webContents.executeJavaScript(js);
  const settle = () => run("new Promise(done => setTimeout(done, 20))");
  const highlighted = () => run("document.querySelector('#list .row[data-on] .what')?.textContent ?? null");
  const key = (k, extra = {}) => run(\`document.dispatchEvent(new KeyboardEvent("keydown", { key: \${JSON.stringify(k)}, bubbles: true, ...\${JSON.stringify(extra)} }))\`);
  const search = text => run(\`(() => { const f = document.getElementById("find"); f.value = \${JSON.stringify(text)}; f.dispatchEvent(new Event("input")); })()\`);
  const seen = {};
  await run("window.openTasks()");
  await settle();
  await search("alpha");
  await key("ArrowDown");
  seen.beforeRequests = await highlighted();
  await run("window.requestsArrive()");
  await settle();
  seen.rows = await run("document.querySelectorAll('#list .row').length");
  seen.afterRequests = await highlighted();
  await key("o", { ctrlKey: true, code: "KeyO" });
  await settle();
  seen.opened = await run("window.opened()");
  await search("alpha ");
  seen.afterNewSearch = await highlighted();
  seen.requestExcerpt = await run("document.querySelector('.excerpt .words')?.textContent");
  seen.requestSource = await run("document.querySelector('.excerpt .match-source')?.textContent");
  seen.requestHits = await run("Array.from(document.querySelectorAll('.excerpt .hit')).map(el => el.textContent)");
  await search("");
  seen.unfilteredExcerpt = await run("document.querySelector('.excerpt .words')?.textContent");
  seen.unfilteredSource = await run("document.querySelector('.excerpt .match-source')?.textContent ?? null");
  console.log("SEEN " + JSON.stringify(seen));
  app.quit();
});
`);

try {
  execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
  const electron = createRequire(import.meta.url)("electron") as string;
  const output = execFileSync(electron, [main], { encoding: "utf8", timeout: 30_000, env: { ...process.env, HOME: home } });
  const line = output.split("\n").find(l => l.startsWith("SEEN "));
  assert.ok(line, output);
  const seen = JSON.parse(line.slice("SEEN ".length));
  assert.equal(seen.beforeRequests, "Alpha two");
  assert.equal(seen.rows, 3, "the request text adds a match above the highlighted task");
  assert.equal(seen.afterRequests, "Alpha two", "request results arriving keep the highlighted task");
  assert.equal(seen.opened, "second", "⌃O opens the task that is highlighted");
  assert.equal(seen.afterNewSearch, "Beta", "a new search highlights its first result");
  assert.equal(seen.requestExcerpt, "alpha in a request answer", "a Request-only match shows the matching reply, not unrelated log prose");
  assert.equal(seen.requestSource, "match in Request");
  assert.deepEqual(seen.requestHits, ["alpha"]);
  assert.equal(seen.unfilteredExcerpt, "words.", "clearing search restores the log preview");
  assert.equal(seen.unfilteredSource, null, "an unfiltered log is not labelled as a Request match");
  console.log("tasks highlight: late Request results preserve selection, matching replies show their source and highlights");
} finally {
  rmSync(home, { recursive: true, force: true });
}
