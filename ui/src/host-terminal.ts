import { init, setGhosttyWasmUrl, Terminal } from "@gkoreli/ghostty-vt-js/browser-terminal";
import bytes from "@gkoreli/ghostty-vt-js/wasm";
import { followTheme, terminalTheme } from "./colour-theme.ts";
import type { HostScreen } from "../../src/session-host.ts";

type HostTerminal = {
  onScreen(fn: (screen: HostScreen) => void): void;
  onTitle(fn: (title: string) => void): void;
  onError(fn: (error: string) => void): void;
  ready(cols: number, rows: number): void;
  input(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
};

const host = (window as unknown as { terminalHost: HostTerminal }).terminalHost;
const notice = document.getElementById("notice")!;
document.getElementById("close")!.addEventListener("click", () => host.close());

async function open() {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/wasm" }));
  setGhosttyWasmUrl(url);
  try { await init(); } finally { URL.revokeObjectURL(url); }
  const term = new Terminal({ fontFamily: '"Hack Nerd Font Mono", monospace', fontSize: 16,
    cursorStyle: "block", cursorBlink: false, macOptionIsMeta: true, scrollback: 256, theme: terminalTheme(), linkSchemes: [], focusReport: false });
  followTheme(() => { term.options.theme = terminalTheme(); });
  term.open(document.getElementById("terminal")!);
  term.onProposal(size => host.resize(size.cols, size.rows));
  term.onData(data => {
    const event = window.event;
    if (event?.isTrusted && /^(key|input|beforeinput|paste|composition|mouse|pointer|wheel)/.test(event.type)) host.input(data);
  });
  term.attachCustomKeyEventHandler(event => {
    if (event.isTrusted && event.type === "keydown" && event.ctrlKey && !event.altKey && !event.metaKey && event.code === "KeyJ") {
      host.input("\r");
      return true;
    }
    return false;
  });
  let pending: HostScreen | undefined, drawing = false;
  function draw() {
    if (drawing || !pending) return;
    const screen = pending;
    drawing = true;
    pending = undefined;
    term.applyGeometry({ cols: screen.cols, rows: screen.rows });
    term.write("\x1bc" + screen.ansi, () => { drawing = false; draw(); });
  }
  host.onScreen(screen => { pending = screen; draw(); });
  host.onTitle(title => { notice.textContent = title; });
  host.onError(error => { notice.textContent = error; term.options.disableStdin = true; });
  const { cols, rows } = term.proposal;
  host.ready(cols, rows);
  term.focus();
}

void open().catch(error => {
  console.error("Ghostty viewer initialization failed", error);
  notice.textContent = "Could not open the Ghostty terminal. Detach and reopen this row.";
});
