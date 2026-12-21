import { execFile, execFileSync } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import type { AdapterContext, PaneLaunch as Launch, Multiplexer, MultiplexerPlugin, Pane, Reading, Respawned } from "passe/plugin-api";

const exec = promisify(execFile);

export function createTmux({ quote, forgetPanes, searchPath }: Pick<AdapterContext, "quote" | "forgetPanes" | "searchPath">) {
  function focus(target: string): void {
    const tmux = binary();
    const session = sessionName(target);
    if (!tmux || !session) return;
    if (!has(target)) {
      console.error(`focus: ${target} is not a live tmux pane`);
      return;
    }

    quietly(tmux, ["select-window", "-t", target]);
    quietly(tmux, ["select-pane", "-t", target]);

    const clientTtys = quietly(tmux, ["list-clients", "-F", "#{client_tty}"]).split("\n").filter(Boolean);
    const script = showInGhostty.flatMap((line) => ["-e", line]);
    execFile("/usr/bin/osascript", [...script, attachCommand(tmux, session), ...clientTtys], (error, stdout, stderr) => {
      if (error) {
        console.error(`focus: ${target} failed: ${String(stderr).trim() || error.message}`);
        return;
      }
      const shown = stdout.trim();
      const focusedTty = shown.match(/^focused (.+)$/)?.[1];
      if (focusedTty) quietly(tmux, ["switch-client", "-c", focusedTty, "-t", `=${session}`]);
      console.error(`focus: ${target} ${shown}`);
    });
  }

  const ghosttyBundle = "com.mitchellh.ghostty";

  const showInGhostty = [
    `on run argv`,
    `set attach to item 1 of argv`,
    `set clientTtys to {}`,
    `if (count of argv) > 1 then set clientTtys to items 2 thru -1 of argv`,
    `set launching to not (application id "${ghosttyBundle}" is running)`,
    `tell application id "${ghosttyBundle}"`,
    `if not launching then`,
    `repeat with candidate in terminals`,
    `set candidateTty to tty of candidate`,
    `if clientTtys contains candidateTty then`,
    `focus candidate`,
    `activate`,
    `return "focused " & candidateTty`,
    `end if`,
    `end repeat`,
    `end if`,
    `activate`,
    `if launching then`,
    `repeat 50 times`,
    `if (count of windows) > 0 then exit repeat`,
    `delay 0.1`,
    `end repeat`,
    `end if`,
    `if (count of windows) is 0 then`,
    `new window with configuration {command:attach}`,
    `return "new window"`,
    `end if`,
    `set shellTab to selected tab of front window`,
    `new tab in front window with configuration {command:attach}`,
    `if launching then close tab shellTab`,
    `return "new tab"`,
    `end tell`,
    `end run`,
  ];

  function attachCommand(tmux: string, session: string): string {
    return [tmux, "attach-session", "-t", `=${session}`].map(quote).join(" ");
  }

  const paneList = [
    "-u",
    "list-panes",
    "-a",
    "-F",
    "#{session_name}:#{window_id}.#{pane_id}\t#{pane_pid}\t#{pane_current_path}\t#{session_created}\t#{@passe_transcript}\t#{@passe_pi_transcript}",
  ];
  const spawnMs = 5_000;
  function readTmuxPanes(): Reading | undefined {
    const tmux = binary();
    if (!tmux) return undefined;
    const takenAt = Date.now();
    return readPanes(
      takenAt,
      execFileSync(tmux, paneList, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: spawnMs,
        killSignal: "SIGKILL",
      }),
    );
  }

  async function readTmuxPanesAsync(signal?: AbortSignal): Promise<Reading | undefined> {
    const tmux = binary();
    if (!tmux) return undefined;
    const takenAt = Date.now();
    try {
      const { stdout } = await exec(tmux, paneList, { encoding: "utf8", timeout: spawnMs, killSignal: "SIGKILL", signal });
      return readPanes(takenAt, stdout);
    } catch (error) {
      const failed = error as { code?: unknown; stderr?: unknown };
      if (failed.code !== 1 || !serverAbsent(failed.stderr)) throw error;
      return { live: undefined, panes: [] };
    }
  }

  function readPanes(takenAt: number, out: string): Reading {
    const details = out
      .split("\n")
      .map((row) => row.trim())
      .filter(Boolean)
      .map((row): Pane => {
        const [target, pid, cwd, started, journalTranscript, legacyTranscript] = row.split("\t");
        const panePid = Number(pid);
        const created = Number(started);
        return {
          target: target ?? row,
          pid: Number.isFinite(panePid) && panePid > 0 ? panePid : undefined,
          cwd: cwd || undefined,
          startedAt: Number.isFinite(created) && created > 0 ? created * 1000 : undefined,
          journalTranscript: journalTranscript || legacyTranscript || undefined,
        };
      });
    const live = new Set(details.map((pane) => pane.target));
    return { live: live.size > 0 ? live : undefined, panes: details, takenAt };
  }

  function binary(): string | undefined {
    const named = process.env.PASSE_TMUX;
    if (named) return named;
    return ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"].find((path) => {
      try {
        accessSync(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  }

  function invocation(args: string[], platform: NodeJS.Platform = process.platform): { file: string; args: string[] } {
    const file = binary() ?? "tmux";
    if (platform === "darwin" && (args[0] === "new-session" || args[0] === "start-server")) {
      return { file: "/usr/sbin/taskpolicy", args: ["-a", file, "-u", ...args] };
    }
    return { file, args: ["-u", ...args] };
  }

  function quietly(bin: string, args: string[]): string {
    try {
      return execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return "";
    }
  }

  function respawn(target: string, command: string, cwd: string, run: (args: string[]) => string = tmux): Respawned {
    if (!binary()) return { ok: false, why: "no tmux on this machine that passe can find." };
    try {
      run(["respawn-pane", "-k", "-t", target, "-c", cwd, command]);
    } catch (e) {
      return { ok: false, why: refusal(e) || `tmux would not restart ${target}.` };
    }
    return { ok: true, address: target };
  }

  let pasteBufferSerial = 0;

  function pasteSteps(target: string, file: string): string[][] {
    const buffer = `passe-send-${process.pid}-${Date.now()}-${++pasteBufferSerial}`;
    return [
      ["load-buffer", "-b", buffer, file],
      ["paste-buffer", "-p", "-r", "-d", "-b", buffer, "-t", target],
      ["send-keys", "-t", target, "Enter"],
    ];
  }

  function refusal(e: unknown): string {
    return String((e as { stderr?: Buffer | string }).stderr ?? "").trim().split("\n")[0] ?? "";
  }

  function killSession(target: string): boolean {
    const tmux = binary();
    const session = sessionName(target);
    if (!tmux || !session) return false;
    if (!has(target)) return false;
    try {
      execFileSync(tmux, ["kill-session", "-t", session], { stdio: ["ignore", "ignore", "ignore"] });
      return true;
    } catch {
      return false;
    }
  }

  function has(target: string): boolean {
    forgetPanes();
    let live: Set<string> | undefined;
    try {
      live = readTmuxPanes()?.live;
    } catch {
      return false;
    }
    return live?.has(target) === true;
  }

  function sessionName(address: string): string {
    return address.split(":")[0] ?? "";
  }

  function tmux(args: string[]): string {
    const command = invocation(args);
    return execFileSync(command.file, command.args, {
      encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PATH: searchPath() },
    }).trim();
  }

  async function tmuxLater(args: string[]): Promise<string> {
    const command = invocation(args);
    return (await exec(command.file, command.args, {
      encoding: "utf8", timeout: 5_000, env: { ...process.env, PATH: searchPath() },
    })).stdout.trim();
  }

  function serverAbsent(stderr: unknown): boolean {
    return /no server running on |error connecting to .* \((No such file or directory|Connection refused)\)|failed to connect to server: (No such file or directory|Connection refused)/.test(String(stderr ?? ""));
  }

  function paneField(run: (args: string[]) => string, target: string, field: string): string | undefined {
    const asked = /%\d+$/.exec(target)?.[0];
    if (!asked) return undefined;
    let answer: string;
    try { answer = run(["display-message", "-p", "-t", target, `#{pane_id} ${field}`]); }
    catch (error) {
      const stderr = (error as { stderr?: unknown }).stderr;
      if (serverAbsent(stderr) || /can't find (pane|window|session)/.test(String(stderr ?? ""))) return undefined;
      throw error;
    }
    const [pane, ...rest] = answer.split(" ");
    return pane === asked ? rest.join(" ") : undefined;
  }

  function bornSize(run: (args: string[]) => string): string[] {
    const sizes = [
      ["list-clients", "-F", "#{client_width}x#{client_height}"],
      ["list-windows", "-a", "-F", "#{window_width}x#{window_height}"],
    ];
    for (const ask of sizes) {
      let widest: [number, number] | undefined;
      try {
        for (const row of run(ask).split("\n")) {
          const [width, height] = row.trim().split("x").map(Number);
          if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) continue;
          if (!widest || width > widest[0]) widest = [width, height];
        }
      } catch {}
      if (widest) return ["-x", String(widest[0]), "-y", String(widest[1])];
    }
    return [];
  }

  const longestInlineCommand = 8_000;

  function paneCommand(command: string): { command: string; discard: () => void } {
    if (Buffer.byteLength(command) <= longestInlineCommand) return { command, discard: () => {} };
    const folder = mkdtempSync(join(tmpdir(), "passe-launch-"));
    const script = join(folder, "launch.sh");
    writeFileSync(script, `rm -rf ${quote(folder)}\n${command}\n`, { mode: 0o600 });
    return { command: `exec /bin/sh ${quote(script)}`, discard: () => rmSync(folder, { recursive: true, force: true }) };
  }

  function tmuxMultiplexer(run: (args: string[]) => string = tmux): Multiplexer {
    return {
      hasSession(name) {
        try { run(["has-session", "-t", `=${name}`]); return true; } catch { return false; }
      },
      launch(launch: Launch) {
        const env = Object.entries(launch.env).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
        const args = launch.alongside
          ? ["new-window", "-d", "-t", `${launch.session}:`, "-n", launch.window]
          : ["new-session", "-d", "-s", launch.session, "-n", launch.window, ...(launch.sized ? bornSize(run) : [])];
        const earlier = launch.alongside ? windowPanes(run, launch.session, launch.window) : [];
        const handed = paneCommand(launch.command);
        let address: string;
        try {
          address = run([...args, "-P", "-F", "#{session_name}:#{window_id}.#{pane_id}", "-c", launch.cwd, ...env, handed.command]);
        } catch (e) {
          const made = earlier && windowPanes(run, launch.session, launch.window)?.find((pane) => !earlier.includes(pane));
          if (!made) {
            handed.discard();
            throw e;
          }
          address = made;
        }
        if (!address || !address.startsWith(`${launch.session}:`)) throw new Error("tmux did not return the new pane's identity.");
        return address;
      },
      tag(address, name, value) {
        run(["set-option", "-p", "-t", address, `@${name}`, value]);
      },
      paneExists(address) {
        return paneField(run, address, "#{pane_id}") !== undefined;
      },
      panePid(address) {
        const pid = Number(paneField(run, address, "#{pane_pid}"));
        return pid > 0 ? pid : undefined;
      },
      screen(address) {
        return run(["capture-pane", "-p", "-t", address]);
      },
      bringForward(from, to) {
        const oldName = sessionName(from);
        const newName = sessionName(to);
        if (oldName !== newName) {
          for (const client of run(["list-clients", "-t", oldName, "-F", "#{client_name}"]).split("\n").filter(Boolean)) {
            run(["switch-client", "-c", client, "-t", `=${newName}`]);
          }
        }
        run(["select-window", "-t", to.split(".")[0]!]);
      },
      closePane(address) {
        run(["kill-pane", "-t", address]);
      },
      closeSession(name) {
        try { run(["kill-session", "-t", `=${name}`]); } catch {}
      },
      windowPane(session, window) {
        return windowPanes(run, session, window)?.[0] ?? "";
      },
    };
  }

  function windowPanes(run: (args: string[]) => string, session: string, window: string): string[] | undefined {
    let rows: string;
    try { rows = run(["list-panes", "-s", "-t", `=${session}`, "-F", "#{window_name}\t#{session_name}:#{window_id}.#{pane_id}"]); } catch { return undefined; }
    return rows.split("\n").filter((row) => row.startsWith(`${window}\t`)).map((row) => row.split("\t")[1]!);
  }

  return {
    kind: "pane" as const, run: tmux, guest: true, session: sessionName, panes: tmuxMultiplexer, focus, stop: killSession, respawn,
    read: readTmuxPanes, readAsync: readTmuxPanesAsync,
    paste: (address: string, file: string) => ({ steps: pasteSteps(address, file), run: tmux, runLater: tmuxLater }),
    tmux, attachCommand, longestInlineCommand, pasteSteps, tmuxMultiplexer, invocation, binary, bornSize, paneField,
  };
}

export const multiplexerPlugin = { id: "tmux", version: 1, create: createTmux } satisfies MultiplexerPlugin;
