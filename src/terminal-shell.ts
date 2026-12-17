import { chmodSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import * as pty from "node-pty";

export function terminalEnvironment(env: NodeJS.ProcessEnv): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(env).filter(([key, value]) => value !== undefined && !/^(RELAY_|PASSE_|ELECTRON_)/.test(key))) as Record<string, string>,
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    TERM_PROGRAM: "passe",
  };
}

export function openShell(cwd: string, cols: number, rows: number, home = process.cwd()): pty.IPty {
  return openPty(process.env.SHELL || "/bin/zsh", ["-l"], cwd, cols, rows, home);
}

export function openPty(program: string, args: string[], cwd: string, cols: number, rows: number, home: string): pty.IPty {
  const require = createRequire(join(home, "package.json"));
  const lib = dirname(require.resolve("node-pty"));
  for (const dir of [`../prebuilds/${process.platform}-${process.arch}`, "../build/Release"]) {
    try {
      const helper = join(lib, dir, "spawn-helper");
      const { mode } = statSync(helper);
      if (!(mode & 0o111)) chmodSync(helper, (mode & 0o7777) | 0o111);
    } catch {}
  }
  return pty.spawn(program, args, {
    cwd, cols, rows, name: "xterm-256color", env: terminalEnvironment(process.env),
  });
}

export function dimensions(value: unknown): { cols: number; rows: number } | null {
  if (!value || typeof value !== "object") return null;
  const { cols, rows } = value as { cols?: unknown; rows?: unknown };
  if (!Number.isInteger(cols) || !Number.isInteger(rows)) return null;
  if ((cols as number) < 2 || (cols as number) > 1000 || (rows as number) < 1 || (rows as number) > 1000) return null;
  return { cols: cols as number, rows: rows as number };
}
