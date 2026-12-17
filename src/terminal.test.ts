import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { buildSync } from "esbuild";
import { runInNewContext } from "node:vm";

const ipc = new EventEmitter();
const views: View[] = [];
let focused: Contents | null = null;
class Contents extends EventEmitter {
  sent: unknown[][] = [];
  dead = false;
  send(...args: unknown[]) { this.sent.push(args); }
  close() { this.dead = true; }
  isDestroyed() { return this.dead; }
  focus() { focused?.emit("blur"); focused = this; this.emit("focus"); }
  setWindowOpenHandler() {}
  async loadFile() {}
}
class View {
  webContents = new Contents();
  visible = true;
  bounds: unknown;
  constructor() { views.push(this); }
  setVisible(value: boolean) { this.visible = value; }
  getVisible() { return this.visible; }
  setBounds(bounds: unknown) { this.bounds = bounds; }
}
const shells: { cwd: string; killed: boolean; written: string[]; sized: number[][]; out?: (data: string) => void; exit?: (event: { exitCode: number }) => void }[] = [];
const compiled = buildSync({ entryPoints: [new URL("./terminal.ts", import.meta.url).pathname], bundle: true, platform: "node", format: "cjs", external: ["electron", "./terminal-shell.ts"], write: false });
const mod = { exports: {} as { terminals: (home: string, host: unknown) => any } };
runInNewContext(compiled.outputFiles[0].text, {
  module: mod, exports: mod.exports, setTimeout, clearTimeout,
  require(name: string) {
    if (name === "electron") return { WebContentsView: View, ipcMain: ipc };
    if (name === "node:path") return { join: (...args: string[]) => args.join("/") };
    assert.equal(name, "./terminal-shell.ts");
    return {
      dimensions: (value: { cols: number; rows: number }) => value.cols > 0 && value.rows > 0 ? value : null,
      openShell(cwd: string) {
        const shell = { cwd, killed: false, written: [] as string[], sized: [] as number[][], out: undefined as ((data: string) => void) | undefined, exit: undefined as ((event: { exitCode: number }) => void) | undefined };
        shells.push(shell);
        return {
          onData: (fn: typeof shell.out) => { shell.out = fn; }, onExit: (fn: typeof shell.exit) => { shell.exit = fn; },
          write: (data: string) => shell.written.push(data), resize: (...size: number[]) => shell.sized.push(size), kill: () => { shell.killed = true; },
        };
      },
    };
  },
});
let cwd: string | null = "/task/a";
const doc = new View();
let documentFocuses = 0;
const bounds = { x: 100, y: 0, width: 800, height: 900 };
const terminals = mod.exports.terminals("/app/dist", {
  window: () => ({ contentView: { addChildView() {}, removeChildView() {} } }),
  cwd: () => cwd, document: () => doc,
  layout: () => terminals.sync(bounds, false), focusDocument: () => { documentFocuses++; doc.webContents.focus(); }, keys() {},
});
const send = (view: View, channel: string, value?: unknown) => ipc.emit(channel, { sender: view.webContents }, value);
terminals.swap(doc);
const a = views.at(-1)!;
send(a, "terminal:ready", { cols: 80, rows: 24 });
send(a, "terminal:ready", { cols: 80, rows: 24 });
assert.equal(shells.length, 1);
assert.equal(shells[0].cwd, "/task/a");
send(doc, "terminal:input", "untrusted");
send(a, "terminal:input", "hello\r");
assert.deepEqual(shells[0].written, ["hello\r"]);
shells[0].out!("output");
assert.deepEqual(a.webContents.sent.at(-1), ["terminal:data", "output"]);
terminals.swap(a);
assert.equal(documentFocuses, 1);
assert.equal(focused, doc.webContents);
terminals.swap(doc);
assert.equal(focused, a.webContents);
assert.equal(documentFocuses, 1);
assert.equal(shells[0].killed, false);
cwd = "/task/b";
assert.equal(terminals.sync(bounds, false), 0);
assert.equal(a.visible, false);
terminals.swap(doc);
const b = views.at(-1)!;
send(b, "terminal:ready", { cols: 90, rows: 30 });
assert.equal(shells.length, 2);
send(a, "terminal:take", "stale");
assert.equal(doc.webContents.sent.length, 0);
cwd = "/task/a";
assert.equal(terminals.sync(bounds, false), 360);
assert.equal(a.visible, true);
assert.equal(b.visible, false);
assert.equal(shells.length, 2);
send(a, "terminal:take", "selected output");
assert.deepEqual(doc.webContents.sent.at(-1), ["document:terminal-output", "selected output"]);
terminals.sync(bounds, true);
assert.equal(a.visible, false);
terminals.sync(bounds, false);
send(a, "terminal:close");
assert.equal(shells[0].killed, true);
assert.equal(a.webContents.dead, true);
assert.equal(shells[1].killed, false);
terminals.dispose();
assert.equal(shells[1].killed, true);
assert.equal(b.webContents.dead, true);
console.log("ok terminal sessions, focus, output bridge, sender isolation and teardown");
