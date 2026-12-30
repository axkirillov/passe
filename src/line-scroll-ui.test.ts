import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (process.platform !== "darwin" && !process.env.DISPLAY) {
  console.log("SKIP Line scroll: Electron needs a display");
  process.exit(0);
}

const home = mkdtempSync(join(tmpdir(), "passe-line-scroll-"));
const preload = join(home, "preload.cjs");
const main = join(home, "main.cjs");
writeFileSync(preload, `
const groupsOf = line => [
  { id: 'waiting', title: 'waiting', empty: 'nothing waiting', rows: line.scheduled.map(one => ({ kind: 'scheduled', id: one.key })) },
  { id: 'parked', title: 'parked', empty: 'nothing parked', rows: line.parked.map(one => ({ kind: 'parked', id: one.key })) },
];
window.passe = { onLine(handler) { window.scan = line => handler({ groups: groupsOf(line), ...line }); }, onKeys() {}, onMenuClose() {} };
`);
writeFileSync(main, `
const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
app.setPath('userData', ${JSON.stringify(join(home, "profile"))});
app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 380, height: 500, webPreferences: { preload: ${JSON.stringify(preload)}, contextIsolation: false, sandbox: false } });
  await win.loadFile(${JSON.stringify(resolve("dist/line.html"))});
  const run = js => win.webContents.executeJavaScript(js);
  await run(\`
    const list = document.getElementById('list');
    const now = Date.now();
    const waiting = key => ({ key, worktree: key, cwd: '/fixture', agent: 'pi', parkedAt: now, wake: { command: 'check' }, waitGroup: 'waiting', waitText: 'check' });
    const rows = Array.from({ length: 40 }, (_, i) => waiting('row-' + i));
    const refresh = (scheduled, elapsed) => scan({ sessions: [], parked: [], gone: [], scheduled, waitGroups: [{ id: 'waiting', title: 'waiting' }], scannedAt: now + elapsed });
    const offset = key => list.querySelector('[data-parked="' + key + '"]').getBoundingClientRect().top - list.getBoundingClientRect().top;
    refresh(rows, 0);
    list.scrollTop = offset('row-20') + 8;
  \`);
  const at = await run("offset('row-20')");
  assert.ok(Math.abs(at + 8) <= 1, 'row 20 starts partly above the viewport');
  const stays = async (key, before) => assert.ok(Math.abs(await run('offset(' + JSON.stringify(key) + ')') - before) <= 1, key + ' moved during refresh');
  await run("list.querySelector('[data-parked=row-21] time').focus(); refresh(rows, 1000)");
  assert.equal(await run('document.activeElement.dateTime'), await run('new Date(now).toISOString()'));
  assert.equal(await run('document.activeElement.textContent'), '1s');
  assert.equal(await run('document.activeElement.closest("[data-parked]").dataset.parked'), 'row-21');
  assert.ok(await run('document.activeElement.getAttribute("aria-label")'));
  await stays('row-20', at);
  await run(\`rows[3].waitStalled = 'no check for 3m'; refresh([waiting('new'), ...rows], 2000)\`);
  assert.equal(await run("list.querySelector('[data-parked=row-3] .stalled') !== null"), true);
  await stays('row-20', at);
  const nextAt = await run("offset('row-21')");
  await run("refresh(rows.filter(r => r.key !== 'row-20'), 3000)");
  await stays('row-21', nextAt);
  await run("list.scrollTop = 0; refresh([waiting('new'), ...rows], 4000)");
  assert.equal(await run('list.scrollTop'), 0);
  const parked = await run(\`
    scan({ sessions: [], scheduled: [], gone: [], scannedAt: now,
      lineFilters: [{ field: 'group', label: 'Group', foldable: false }],
      parked: [{ key: 'note', worktree: 'task', agent: 'pi', note: 'Line one\\\\nLine two\\\\nLine three\\\\nLine four' }] });
    const title = list.querySelector('.parked .what');
    const note = list.querySelector('.parked .words');
    ({ title: getComputedStyle(title).color, note: getComputedStyle(note).color,
       lines: note.getBoundingClientRect().height / parseFloat(getComputedStyle(note).lineHeight),
       direct: title.parentElement.nextElementSibling === note });
  \`);
  assert.notEqual(parked.title, parked.note);
  assert.ok(Math.abs(parked.lines - 3) < 0.1, 'a long note stays within three lines');
  assert.equal(parked.direct, true, 'without metadata the note follows the title');
  console.log('PASS Waiting keeps the visible row in place across scans');
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
`);

try {
  execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
  const electron = createRequire(import.meta.url)("electron") as string;
  const output = execFileSync(electron, [main], { encoding: "utf8", timeout: 40_000, env: { ...process.env, HOME: home } });
  assert.match(output, /PASS Waiting/);
  console.log(output.trim());
} finally {
  rmSync(home, { recursive: true, force: true });
}
