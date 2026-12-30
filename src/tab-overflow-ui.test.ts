import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (process.platform === "darwin" || !process.env.DISPLAY) {
  console.log("SKIP tab overflow: scroll-driven styles need a visible window on a virtual display");
  process.exit(0);
}

const home = mkdtempSync(join(tmpdir(), "passe-tab-overflow-"));
const main = join(home, "main.cjs");
writeFileSync(main, `
const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
app.setPath('userData', ${JSON.stringify(join(home, "profile"))});
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: true, frame: false, width: 700, height: 300 });
  await win.loadFile(${JSON.stringify(resolve("dist/tracker.html"))});
  const run = js => win.webContents.executeJavaScript(js);
  const fades = async (expected, when) => {
    const until = Date.now() + 5000;
    let seen;
    do {
      seen = await run("['--tabs-before', '--tabs-after'].map(name => getComputedStyle(strip).getPropertyValue(name)).join(',')");
      if (seen === expected) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    } while (Date.now() < until);
    assert.equal(seen, expected, when);
  };
  await run("window.strip = document.querySelector('.left-tabs'); strip.innerHTML = ['Activity', 'Inbox', 'Done', 'Merge queue'].map(title => '<button class=\\"label action\\" role=\\"tab\\">' + title + '</button>').join(''); true");
  await fades('0px,0px', 'tabs that fit have no fade');
  await run("strip.style.width = '150px'; true");
  await fades('0px,24px', 'only the right edge fades at the start');
  await run("strip.scrollLeft = strip.scrollWidth; true");
  await fades('24px,0px', 'only the left edge fades at the end');
  console.log('ok   overflowing tabs fade at the cut-off edge');
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
`);
try {
  execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
  const electron = createRequire(import.meta.url)("electron") as string;
  execFileSync(electron, [main], { stdio: "inherit", timeout: 30_000 });
} finally {
  rmSync(home, { recursive: true, force: true });
}
