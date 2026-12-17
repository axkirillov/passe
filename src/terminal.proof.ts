import assert from "node:assert/strict";
import { app, BaseWindow, WebContentsView } from "electron";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { terminals } from "./terminal.ts";
import { terminalKey } from "./terminal-keys.ts";

async function prove() {
const root = mkdtempSync(join(tmpdir(), "passe-terminal-proof-"));
app.setPath("userData", join(root, "electron"));
process.env.SHELL = "/bin/sh";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
await app.whenReady();
app.dock?.hide();
const home = __dirname;
const win = new BaseWindow({ show: false, width: 1000, height: 800 });
const doc = new WebContentsView({ webPreferences: { preload: join(home, "document-preload.cjs"), contextIsolation: true, nodeIntegration: false } });
win.contentView.addChildView(doc);
const document = join(root, "document.html");
writeFileSync(document, '<html><body>Proof document<script>window.taken=[];window.relayBridge.onTerminalOutput(text=>window.taken.push(text))</script></body></html>');
await doc.webContents.loadFile(document);
const terminalViews: WebContentsView[] = [];
let cwd = root;
const manager = terminals(home, {
  window: () => win, cwd: () => cwd, document: () => doc,
  layout: () => {
    const height = manager.sync({ x: 0, y: 0, width: 1000, height: 800 }, false);
    doc.setBounds({ x: 0, y: 0, width: 1000, height: 800 - height });
  },
  focusDocument: () => doc.webContents.focus(),
  keys: (view) => {
    terminalViews.push(view);
    view.webContents.on("before-input-event", (event, input) => {
      const action = terminalKey(input, true);
      if (!action) return;
      event.preventDefault();
      if (action === "close") manager.close(view);
      else manager.swap(view);
    });
  },
});
const failAfter = setTimeout(() => { console.error("terminal proof timed out"); app.exit(1); }, 20000);
try {
  manager.swap(doc);
  const terminal = terminalViews[0];
  const contents = terminal.webContents;
  await new Promise<void>((resolve) => terminal.webContents.once("did-finish-load", () => resolve()));
  await wait(500);
  const notice = await terminal.webContents.executeJavaScript('document.getElementById("notice").textContent');
  assert.equal(notice, root, `PTY startup failed: ${notice}`);
  terminal.webContents.insertText("printf 'PASSE_PTY_OK\\n'; echo SHELL_PID=$$");
  terminal.webContents.sendInputEvent({ type: "keyDown", keyCode: "J", modifiers: ["control"] });
  terminal.webContents.sendInputEvent({ type: "keyUp", keyCode: "J", modifiers: ["control"] });
  await wait(500);
  await terminal.webContents.executeJavaScript('document.getElementById("take").click()');
  await wait(100);
  const taken: string[] = await doc.webContents.executeJavaScript("window.taken");
  assert.match(taken.join("\n"), /PASSE_PTY_OK\r?\n/);
  const pid = Number(/SHELL_PID=(\d+)/.exec(taken.join("\n"))?.[1]);
  assert.ok(pid > 0, taken.join("\n"));
  process.kill(pid, 0);
  cwd = "/tmp";
  manager.sync({ x: 0, y: 0, width: 1000, height: 800 }, false);
  assert.equal(terminal.getVisible(), false);
  process.kill(pid, 0);
  cwd = root;
  manager.sync({ x: 0, y: 0, width: 1000, height: 800 }, false);
  assert.equal(terminal.getVisible(), true);
  const drawn = await terminal.webContents.executeJavaScript('document.querySelector(".xterm-rows")?.textContent ?? ""');
  assert.match(drawn, /PASSE_PTY_OK/);
  const face = await terminal.webContents.executeJavaScript('getComputedStyle(document.querySelector(".xterm-rows")).fontFamily');
  assert.match(face, /Hack Nerd Font Mono/);
  terminal.webContents.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["meta"] });
  await wait(1300);
  assert.ok(contents.isDestroyed());
  assert.throws(() => process.kill(pid, 0));
  console.log(`ok Electron PTY, Ctrl-J, output bridge, task switching, Cmd-W shell reaping, rows drawn in Hack Nerd Font Mono`);
  clearTimeout(failAfter);
  manager.dispose();
  win.destroy();
  app.exit(0);
} catch (error) {
  console.error(error);
  manager.dispose();
  win.destroy();
  app.exit(1);
}
}
void prove();
