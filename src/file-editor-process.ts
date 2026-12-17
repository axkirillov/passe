import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FileReference } from "./linked-files.ts";
import { openPty, terminalEnvironment } from "./terminal-shell.ts";

export function editorArguments(socket: string, file: FileReference): string[] {
  return ["--listen", socket, ...(file.line ? ["-c", `call cursor(${file.line},${file.column ?? 1})`] : []), "--", file.path];
}

export function openFileEditor(file: FileReference, cwd: string, cols: number, rows: number, home: string) {
  const directory = mkdtempSync(join(tmpdir(), "passe-nvim-"));
  const socket = join(directory, "rpc");
  const clean = () => rmSync(directory, { recursive: true, force: true });
  try {
    const terminal = openPty("nvim", editorArguments(socket, file), cwd, cols, rows, home);
    terminal.onExit(clean);
    return {
      terminal,
      requestClose: () => new Promise<void>((resolve, reject) => {
        execFile("nvim", ["--server", socket, "--remote-expr", "luaeval(\"vim.schedule(function() vim.cmd('confirm qall') end)\")"],
          { env: terminalEnvironment(process.env), timeout: 3000 }, error => error ? reject(error) : resolve());
      }),
    };
  } catch (error) { clean(); throw error; }
}
