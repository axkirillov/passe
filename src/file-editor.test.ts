import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { buildSync } from "esbuild";
import { runInNewContext } from "node:vm";
import { fileReference } from "./linked-files.ts";

class Contents extends EventEmitter {
  mainFrame = {};
  sent: unknown[][] = [];
  dead = false;
  send(...args: unknown[]) { this.sent.push(args); }
  close() { this.dead = true; }
  isDestroyed() { return this.dead; }
  focus() {}
  setWindowOpenHandler() {}
  async loadFile() {}
}
class View {
  webContents = new Contents();
  visible = true;
  bounds: unknown;
  setVisible(visible: boolean) { this.visible = visible; }
  getVisible() { return this.visible; }
  setBounds(bounds: unknown) { this.bounds = bounds; }
}
const ipc = Object.assign(new EventEmitter(), { handle: (name: string, handler: Function) => handlers.set(name, handler) });
const handlers = new Map<string, Function>();
const candidates = [{ path: "/resolved/a.ts", locations: ["Worktree"] }, { path: "/resolved/b.ts", locations: ["Document folder"] }];
let resolving: (() => void) | undefined;
let holdResolution = false;
let valid = true;
let restores = 0;
const reveals: string[] = [];
const processes: any[] = [];
const compiled = buildSync({ entryPoints: [new URL("./file-editor.ts", import.meta.url).pathname], bundle: true, platform: "node", format: "cjs", external: ["electron", "./file-editor-process.ts", "./linked-files.ts", "./terminal-shell.ts"], write: false });
const mod = { exports: {} as { fileEditor: Function } };
runInNewContext(compiled.outputFiles[0].text, {
  module: mod, exports: mod.exports, setTimeout, clearTimeout,
  require(name: string) {
    if (name === "electron") return { WebContentsView: View, ipcMain: ipc, shell: { showItemInFolder: (path: string) => reveals.push(path) } };
    if (name === "node:path") return { join: (...parts: string[]) => parts.join("/"), dirname: () => "/resolved" };
    if (name === "node:fs") return { statSync: () => ({ isDirectory: () => true }) };
    if (name === "./linked-files.ts") return {
      fileReference,
      resolveFiles: async () => { if (holdResolution) await new Promise<void>(done => { resolving = done; }); return candidates; },
      textFileProblem: async () => undefined,
    };
    if (name === "./terminal-shell.ts") return { dimensions: (value: any) => value?.cols > 1 && value?.rows > 0 ? value : null };
    assert.equal(name, "./file-editor-process.ts");
    return { openFileEditor: (file: unknown, cwd: string) => {
      const process = { file, cwd, closes: 0, kills: 0, writes: [] as string[], sizes: [] as number[][], out: undefined as Function | undefined, exit: undefined as Function | undefined };
      processes.push(process);
      return { requestClose: async () => { process.closes++; }, terminal: {
        onData: (fn: Function) => { process.out = fn; }, onExit: (fn: Function) => { process.exit = fn; },
        write: (text: string) => process.writes.push(text), resize: (...size: number[]) => process.sizes.push(size), kill: () => { process.kills++; },
      } };
    } };
  },
});
const document = new View();
const stranger = new View();
const context = { view: document, url: "http://trusted/", source: "/docs/request.md", cwd: "/worktree" };
const editor = mod.exports.fileEditor("/app", {
  window: () => ({ contentView: { addChildView() {}, removeChildView() {} } }),
  document: (sender: Contents) => sender === document.webContents ? context : null,
  valid: () => valid, layout() {}, keys() {}, restore: () => { restores++; },
});
const event = (view: View) => ({ sender: view.webContents, senderFrame: view.webContents.mainFrame });
const open = (view: View, reference: unknown) => handlers.get("document:open-file")!(event(view), reference);
const send = (view: View, channel: string, value?: unknown) => ipc.emit(channel, event(view), value);
const settle = () => new Promise(done => setTimeout(done, 0));
assert.equal((await open(stranger, { path: "a.ts" })).ok, false);
assert.equal((await handlers.get("document:open-file")!({ ...event(document), senderFrame: {} }, { path: "a.ts" })).ok, false);
assert.equal((await open(document, { path: "a.ts", line: -1 })).ok, false);
holdResolution = true;
const pending = open(document, { path: "a.ts", line: 2 });
assert.equal(editor.active(), true);
assert.equal((await open(document, { path: "a.ts" })).ok, false);
valid = false; resolving!();
assert.equal((await pending).ok, false);
assert.equal(editor.active(), false);
valid = true; holdResolution = false;
assert.equal((await open(document, { path: "a.ts", line: 2 })).ok, true);
const view = editor.view();
send(view, "file-editor:ready", { cols: 80, rows: 40 });
assert.equal(processes.length, 0, "ambiguous candidates wait for a choice");
send(stranger, "file-editor:choose", 0);
send(view, "file-editor:choose", -1);
await settle();
assert.equal(processes.length, 0);
send(view, "file-editor:choose", 1);
await settle();
assert.equal(processes.length, 1);
assert.equal(processes[0].file.path, "/resolved/b.ts");
assert.equal(processes[0].file.line, 2);
assert.equal(processes[0].cwd, "/worktree");
send(stranger, "file-editor:input", "ignored");
send(view, "file-editor:input", "typed");
assert.deepEqual(processes[0].writes, ["typed"]);
send(stranger, "file-editor:reveal", 0);
send(view, "file-editor:reveal");
assert.deepEqual(reveals, ["/resolved/b.ts"]);
editor.sync({ x: 200, y: 0, width: 600, height: 900 }, true);
assert.equal(view.visible, false);
editor.sync({ x: 200, y: 0, width: 600, height: 900 }, false);
assert.equal(view.visible, true);
assert.equal(view.bounds.height, 900);
await editor.back();
assert.equal(processes[0].closes, 1);
assert.equal(processes[0].kills, 0);
assert.equal(editor.active(), true, "asking to close does not discard modified buffers");
processes[0].exit({ exitCode: 0 });
assert.equal(editor.active(), false);
assert.equal(view.webContents.dead, true);
assert.equal(restores, 1);
assert.equal((await open(document, { path: "a.ts" })).ok, true);
await editor.back();
assert.equal(editor.active(), false, "Back from chooser needs no process");
console.log("ok editor sender isolation, stale resolution, chooser, full-height bounds and non-destructive return");
