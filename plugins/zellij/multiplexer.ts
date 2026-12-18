import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import type { AdapterContext, PaneLaunch as Launch, Multiplexer, MultiplexerPlugin, Pane, Reading, Respawned, Runner } from "passe/plugin-api";

const exec = promisify(execFile);
const spawnMs = 5_000;
const pidWaitMs = 3_000;

function createZellij({ searchPath, taskHome }: AdapterContext) {
  function binary(): string | undefined {
    const named = process.env.PASSE_ZELLIJ;
    if (named) return named;
    return ["/opt/homebrew/bin/zellij", "/usr/local/bin/zellij", "/usr/bin/zellij"].find((path) => {
      try {
        accessSync(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  }

  function socketDir(): string {
    return process.env.PASSE_ZELLIJ_SOCKET_DIR ?? "/tmp/zellij";
  }

  const launcherOnly = [
    "TMUX", "TMUX_PANE",
    "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_PID", "CLAUDE_EFFORT", "AI_AGENT", "TRACEPARENT",
  ];

  function zellijEnv(): NodeJS.ProcessEnv {
    const { ZELLIJ: _inside, ZELLIJ_SESSION_NAME: _session, ZELLIJ_PANE_ID: _pane, ...inherited } = process.env;
    const rest = Object.fromEntries(Object.entries(inherited).filter(([key]) => !launcherOnly.includes(key)));
    return { ...rest, PATH: searchPath(), ZELLIJ_SOCKET_DIR: socketDir() };
  }

  function zellij(args: string[], cwd?: string): string {
    return execFileSync(binary() ?? "zellij", args, {
      encoding: "utf8", timeout: spawnMs, stdio: ["ignore", "pipe", "pipe"], env: zellijEnv(), cwd,
    }).trim();
  }

  function address(session: string, pane: string): string {
    return `zellij/${session}/${pane}`;
  }

  function paneOf(target: string): string {
    return target.split("/")[2] ?? "";
  }

  function sessionName(target: string): string {
    return target.split("/")[1] ?? "";
  }

  function recordsDir(): string {
    return join(taskHome(), "zellij");
  }

  function sessionRecords(session: string): string {
    return join(recordsDir(), session);
  }

  function paneRecords(target: string): string {
    return join(sessionRecords(sessionName(target)), paneOf(target));
  }

  function recorded(target: string, name: string): string | undefined {
    try { return readFileSync(join(paneRecords(target), name), "utf8").trim() || undefined; } catch { return undefined; }
  }

  function record(target: string, name: string, value: string): void {
    mkdirSync(paneRecords(target), { recursive: true });
    writeFileSync(join(paneRecords(target), name), value + "\n");
  }

  const recordingShell = `unset ${launcherOnly.join(" ")}; pane="terminal_$ZELLIJ_PANE_ID"; d="$1/$pane"; launch="$2"; shift 2; mkdir -p "$d" && echo $$ > "$d/pid" && date +%s > "$d/started" && echo "$launch" > "$d/launch"; exec /usr/bin/env "$@"`;

  function launchTab(run: Runner, session: string, replace?: string): number {
    const until = Date.now() + pidWaitMs;
    do {
      let panes: ListedPane[] = [];
      try { panes = listPanes(run, session); } catch {}
      const anchor = replace ? panes.find(pane => `terminal_${pane.id}` === paneOf(replace)) : panes[0];
      if (anchor && Number.isSafeInteger(anchor.tab_id)) {
        if (!replace && panes.some(pane => pane.tab_id !== anchor.tab_id)) {
          try {
            const current = JSON.parse(run(["--session", session, "action", "current-tab-info", "--json"]));
            if (Number.isSafeInteger(current.tab_id)) return current.tab_id;
          } catch {}
        }
        return anchor.tab_id;
      }
      pause(25);
    } while (Date.now() < until);
    throw new Error(`Zellij did not report a live terminal tab for ${replace ?? session}.`);
  }

  function startPane(run: Runner, session: string, window: string, cwd: string, command: string, env: Record<string, string>, replace?: string): string {
    const records = sessionRecords(session);
    const launchId = randomUUID();
    const assignments = Object.entries(env).map(([key, value]) => `${key}=${value}`);
    const tab = launchTab(run, session, replace);
    const answer = run(["--session", session, "run", "--tab-id", String(tab), "--cwd", cwd, "--name", window, "--close-on-exit", "--",
      "/bin/sh", "-c", recordingShell, "passe-pane", records, launchId, ...assignments, "/bin/sh", "-c", command]);
    if (/^terminal_\d+$/.test(answer)) return answer;
    const until = Date.now() + pidWaitMs;
    do {
      let panes: string[] = [];
      try { panes = readdirSync(records); } catch {}
      const pane = panes.find(p => /^terminal_\d+$/.test(p) && recorded(address(session, p), "launch") === launchId);
      if (pane) return pane;
      pause(25);
    } while (Date.now() < until);
    throw new Error(`Zellij returned ${answer ? "an unrecognized response" : "no pane ID"} and the new pane did not report its identity.`);
  }

  type ListedPane = { id: number; tab_id: number; is_plugin: boolean; exited: boolean; pane_cwd?: string };

  function terminals(json: string): ListedPane[] {
    return (JSON.parse(json) as ListedPane[]).filter((pane) => !pane.is_plugin && !pane.exited);
  }

  function liveSessions(listing: string): string[] {
    return listing.split("\n").map((row) => row.trim()).filter((row) => row && !row.includes("EXITED")).map((row) => row.split(/\s/)[0]!);
  }

  function listSessions(run: Runner): string[] {
    try { return liveSessions(run(["list-sessions", "-n"])); } catch { return []; }
  }

  function listPanes(run: Runner, session: string): ListedPane[] {
    return terminals(run(["--session", session, "action", "list-panes", "-a", "-j"]));
  }

  function paneFrom(session: string, listed: ListedPane): Pane {
    const target = address(session, `terminal_${listed.id}`);
    const pid = Number(recorded(target, "pid"));
    const started = Number(recorded(target, "started"));
    return {
      target,
      pid: Number.isInteger(pid) && pid > 0 ? pid : undefined,
      cwd: listed.pane_cwd || undefined,
      startedAt: Number.isFinite(started) && started > 0 ? started * 1000 : undefined,
      journalTranscript: recorded(target, "tag-passe_transcript") ?? recorded(target, "tag-passe_pi_transcript"),
    };
  }

  function recordedSessions(): string[] {
    try { return readdirSync(recordsDir()); } catch { return []; }
  }

  function readPanes(run: Runner = zellij): Reading | undefined {
    const mine = recordedSessions();
    if (!mine.length || !binary()) return undefined;
    const takenAt = Date.now();
    const live = new Set(liveSessions(run(["list-sessions", "-n"])));
    const panes = mine.filter(session => live.has(session)).flatMap(session => listPanes(run, session).map(listed => paneFrom(session, listed)));
    return { live: new Set(panes.map(pane => pane.target)), panes, takenAt };
  }

  async function readPanesAsync(signal?: AbortSignal): Promise<Reading | undefined> {
    const mine = recordedSessions();
    const zellijBinary = binary();
    if (!mine.length || !zellijBinary) return undefined;
    const takenAt = Date.now();
    const ask = async (args: string[]) => (await exec(zellijBinary, args, { encoding: "utf8", timeout: spawnMs, killSignal: "SIGKILL", signal, env: zellijEnv() })).stdout;
    let listing = "";
    try { listing = await ask(["list-sessions", "-n"]); } catch { return undefined; }
    const live = new Set(liveSessions(listing));
    const perSession = await Promise.all(mine.filter((session) => live.has(session)).map(async (session) => {
      return terminals(await ask(["--session", session, "action", "list-panes", "-a", "-j"])).map(listed => paneFrom(session, listed));
    }));
    const panes = perSession.flat();
    return { live: new Set(panes.map(pane => pane.target)), panes, takenAt };
  }

  function pause(ms: number): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  }

  function waitForPid(target: string): void {
    const until = Date.now() + pidWaitMs;
    while (!recorded(target, "pid") && Date.now() < until) pause(25);
  }

  function forget(session: string): void {
    rmSync(sessionRecords(session), { recursive: true, force: true });
  }

  function focus(_target: string): void {
    try { execFileSync("/usr/bin/open", ["-b", "com.mitchellh.ghostty"], { stdio: "ignore" }); } catch {}
  }

  function respawn(target: string, command: string, cwd: string, run: Runner = zellij): Respawned {
    if (!binary()) return { ok: false, why: "no zellij on this machine that passe can find." };
    const session = sessionName(target);
    let pane: string;
    try {
      pane = startPane(run, session, recorded(target, "window") ?? "", cwd, command, {}, target);
      const replacement = address(session, pane);
      carryRecords(target, replacement);
      run(["--session", session, "action", "close-pane", "-p", paneOf(target)]);
      rmSync(paneRecords(target), { recursive: true, force: true });
      waitForPid(replacement);
      return { ok: true, address: replacement };
    } catch (e) {
      return { ok: false, why: refusal(e) || `zellij would not restart ${target}.` };
    }
  }

  function carryRecords(from: string, to: string): void {
    let names: string[];
    try { names = readdirSync(paneRecords(from)); } catch { return; }
    for (const name of names) {
      if (name === "pid" || name === "started" || name === "launch") continue;
      const value = recorded(from, name);
      if (value !== undefined) record(to, name, value);
    }
  }

  function pasteSteps(target: string, text: string): string[][] {
    const at = ["--session", sessionName(target), "action"];
    return [
      [...at, "paste", "-p", paneOf(target), text],
      [...at, "send-keys", "-p", paneOf(target), "Enter"],
    ];
  }

  async function zellijLater(args: string[]): Promise<string> {
    return (await exec(binary() ?? "zellij", args, { encoding: "utf8", timeout: spawnMs, env: zellijEnv() })).stdout.trim();
  }

  function refusal(e: unknown): string {
    return String((e as { stderr?: Buffer | string }).stderr ?? "").trim().split("\n")[0] ?? "";
  }

  function killSession(target: string, run: Runner = zellij): boolean {
    const session = sessionName(target);
    if (!binary() || !session || !listSessions(run).includes(session)) return false;
    return closeSession(run, session);
  }

  function closeSession(run: Runner, session: string): boolean {
    let closed = false;
    try { run(["kill-session", session]); closed = true; } catch {}
    try { run(["delete-session", "--force", session]); } catch {}
    forget(session);
    return closed;
  }

  function zellijMultiplexer(run: Runner = zellij): Multiplexer {
    const livePanes = (session: string): ListedPane[] => {
      if (!listSessions(run).includes(session)) return [];
      try { return listPanes(run, session); } catch { return []; }
    };
    const exists = (target: string): boolean => livePanes(sessionName(target)).some((pane) => `terminal_${pane.id}` === paneOf(target));
    return {
      hasSession(name) {
        return livePanes(name).length > 0;
      },
      launch(launch: Launch) {
        const { session } = launch;
        if (!launch.alongside) {
          if (listSessions(run).includes(session)) closeSession(run, session);
          forget(session);
          run(["attach", "--create-background", session], launch.cwd);
        }
        const pane = startPane(run, session, launch.window, launch.cwd, launch.command, launch.env);
        const target = address(session, pane);
        record(target, "window", launch.window);
        if (!launch.alongside) {
          for (const other of livePanes(session)) {
            if (`terminal_${other.id}` !== pane) run(["--session", session, "action", "close-pane", "-p", `terminal_${other.id}`]);
          }
        }
        waitForPid(target);
        return target;
      },
      tag(target, name, value) {
        record(target, `tag-${name}`, value);
      },
      paneExists(target) {
        return exists(target);
      },
      panePid(target) {
        if (!exists(target)) return undefined;
        const pid = Number(recorded(target, "pid"));
        return pid > 0 ? pid : undefined;
      },
      screen(target) {
        return run(["--session", sessionName(target), "action", "dump-screen", "-p", paneOf(target)]);
      },
      bringForward() {},
      closePane(target) {
        run(["--session", sessionName(target), "action", "close-pane", "-p", paneOf(target)]);
        rmSync(paneRecords(target), { recursive: true, force: true });
      },
      closeSession(name) {
        closeSession(run, name);
      },
      windowPane(session, window) {
        for (const pane of livePanes(session)) {
          const target = address(session, `terminal_${pane.id}`);
          if (recorded(target, "window") === window) return target;
        }
        return "";
      },
    };
  }

  return {
    kind: "pane" as const, guest: false, session: sessionName, panes: zellijMultiplexer, focus, stop: killSession, respawn,
    read: readPanes, readAsync: readPanesAsync,
    paste: (address: string, _file: string, text: string) => ({ steps: pasteSteps(address, text), run: zellij, runLater: zellijLater }),
  };
}

export const multiplexerPlugin = { id: "zellij", version: 1, create: createZellij } satisfies MultiplexerPlugin;
