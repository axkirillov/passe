import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { browserCatalog as fixtureCatalog } from "./fixture-catalog.ts";
import composerSchema from "../plugins/composer/settings.schema.json" with { type: "json" };

if (process.platform !== "linux" || !process.env.GITHUB_ACTIONS || !process.env.DISPLAY) {
  console.log("SKIP native picture paste: needs CI's isolated X clipboard");
  process.exit(0);
}

const home = mkdtempSync(join(tmpdir(), "passe-picture-"));
const main = join(home, "main.cjs");
writeFileSync(main, `
const assert = require("node:assert/strict");
const { app, BrowserWindow, clipboard, ipcMain, nativeImage, net, protocol } = require("electron");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const catalog = ${JSON.stringify(fixtureCatalog)};
protocol.registerSchemesAsPrivileged([{ scheme: "passe-ui", privileges: { standard: true, secure: true } }]);
app.whenReady().then(async () => {
  protocol.handle("passe-ui", request => net.fetch(pathToFileURL(join(${JSON.stringify(resolve("dist"))}, new URL(request.url).pathname)).href));
  ipcMain.on("models:get", event => { event.returnValue = catalog; });
  ipcMain.handle("errors:action", () => null);
  ipcMain.handle("composer:suggestWorkflow", () => null);
  const ready = new Promise(resolve => ipcMain.handle("composer:instantWorkflow", () => { resolve(); return null; }));
  const submitted = new Promise(resolve => ipcMain.handle("composer:start", (_event, text, choice, workflow, inbox, ...pictures) => {
    resolve({ text, pictures });
    return { ok: true };
  }));
  const win = new BrowserWindow({ webPreferences: { preload: ${JSON.stringify(resolve("dist/preload.cjs"))} } });
  const page = win.webContents;
  const run = script => page.executeJavaScript(script);
  await win.loadFile(${JSON.stringify(resolve("plugins/composer/composer.html"))});
  page.send("composer:open", { catalog, choice: { model: "opus", effort: "medium" }, workflows: [], keys: ${JSON.stringify(composerSchema.properties.keys.default)}, mac: false });
  await ready;
  win.focus();
  page.focus();
  assert.equal(await run('document.activeElement.id'), "text");
  const icon = nativeImage.createFromPath(${JSON.stringify(resolve("assets/icon.png"))});
  assert.ok(!icon.isEmpty());
  clipboard.writeImage(icon);
  await run('window.pasted = new Promise(done => document.addEventListener("paste", event => done({ target: event.target.id, types: [...event.clipboardData.types], accepted: event.defaultPrevented }), { once: true })); true');
  page.paste();
  const paste = await run('window.pasted');
  assert.ok(paste.accepted && paste.target === "text", JSON.stringify(paste));
  assert.equal(await run('document.querySelectorAll("#pictures img").length'), 1);
  const width = await run('new Promise(done => { const image = document.querySelector("#pictures img"); const finish = () => done(image.naturalWidth); if (image.complete) finish(); else { image.onload = finish; image.onerror = finish; } })');
  assert.equal(width, icon.getSize().width);
  assert.equal(await run('document.activeElement.id'), "text");
  page.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
  const { text, pictures } = await submitted;
  assert.equal(text, "");
  assert.equal(pictures.length, 1);
  assert.ok(pictures[0] instanceof ArrayBuffer);
  assert.deepEqual(nativeImage.createFromBuffer(Buffer.from(pictures[0])).getSize(), icon.getSize());
  console.log("PASS native picture paste, preview and full-size submission through the isolated bridge");
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
`);

try {
  execFileSync(process.execPath, ["build.mjs"], { stdio: "pipe" });
  const electron = createRequire(import.meta.url)("electron") as string;
  const result = execFileSync(electron, [main], { encoding: "utf8", timeout: 30_000, env: { ...process.env, HOME: home } });
  assert.match(result, /PASS native picture paste/);
  console.log(result.trim());
} finally { rmSync(home, { recursive: true, force: true }); }
