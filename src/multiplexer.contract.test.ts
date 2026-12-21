import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function which(name: string): string {
  try { return execFileSync("which", [name], { encoding: "utf8" }).trim(); } catch { return ""; }
}

const realTmux = which("tmux");
const realZellij = which("zellij");
if (!realTmux || !realZellij) {
  if (process.env.CI) assert.fail("tmux and zellij are required for the pane adapter contract");
  console.log("SKIP multiplexer contract: tmux and zellij are required");
  process.exit(0);
}

const home = realpathSync(mkdtempSync("/tmp/passe-mux-"));
const socket = `passe-mux-${process.pid}`;
const zellijSockets = join(home, "z");
mkdirSync(zellijSockets);
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
process.env.PASSE_TMUX = join(home, "tmux");
process.env.PASSE_ZELLIJ = realZellij;
process.env.PASSE_ZELLIJ_SOCKET_DIR = zellijSockets;
writeFileSync(process.env.PASSE_TMUX, `#!/bin/sh\nexec ${JSON.stringify(realTmux)} -f /dev/null -L ${socket} "$@"\n`, { mode: 0o755 });
const work = join(home, "work");
mkdirSync(work);

const { installPlugins } = await import("./plugin-install.ts");
installPlugins("./plugins", ["tmux", "zellij"]);
const { backendOf, multiplexer, respawn, sessionOf } = await import("./multiplexer.ts");
const { paste } = await import("./send.ts");
const { forgetPanes, paneDetails, readPaneSnapshot } = await import("./panes.ts");
const { tmux } = await import("./fixture-tmux.ts");

async function eventually(what: string, check: () => boolean, ms = 8_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) assert.fail(`timed out waiting until ${what}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

function processName(pid: number): string {
  return execFileSync("ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8" }).trim();
}

const waiting = 'printf "ready %s\\n" "$MARK"; exec sleep 120';
const zellijNames = ["zellij", "lingering", "from-tmux", "tainted"].map(label => `contract-${label}-${process.pid}`);

try {
  for (const backend of ["tmux", "zellij"] as const) {
    const mux = multiplexer(backend, { tmux });
    const name = `contract-${backend}-${process.pid}`;

    assert.equal(mux.hasSession(name), false);
    const first = mux.launch({ session: name, window: name, cwd: work, env: { MARK: "m1" }, command: waiting, alongside: false, sized: false });
    assert.equal(backendOf(first), backend);
    assert.equal(sessionOf(first), name);
    await eventually(`${backend}: the new session is listed`, () => mux.hasSession(name));
    await eventually(`${backend}: the new pane is listed`, () => mux.paneExists(first));
    const pid = mux.panePid(first);
    assert.ok(pid, `${backend} names the pane's process`);
    assert.equal(processName(pid!), "sleep", `${backend}: the pane's process is the command itself`);
    await eventually(`${backend} shows the command's output`, () => mux.screen(first).includes("ready m1"));
    console.log(`ok   ${backend}: a new session runs the command with its env, and passe reads its pid and screen`);

    mux.tag(first, "passe_transcript", "/t/one.jsonl");
    forgetPanes();
    const listed = paneDetails().find((pane) => pane.target === first);
    assert.ok(listed, `${backend}: the pane listing has the new pane`);
    assert.equal(listed!.pid, pid);
    assert.equal(listed!.cwd, work);
    assert.equal(listed!.journalTranscript, "/t/one.jsonl");
    assert.ok(listed!.startedAt && Math.abs(listed!.startedAt - Date.now()) < 60_000);
    const asynchronous = (await readPaneSnapshot()).reading;
    assert.ok(asynchronous.live?.has(first), `${backend}: the asynchronous listing has the new pane`);
    console.log(`ok   ${backend}: the pane listing gives pid, cwd, start time and the pi transcript tag`);

    const pastedInto = join(home, `pasted-${backend}`);
    const reader = `stty -icanon -echo -icrnl; printf '\\033[?2004h'; exec cat > ${pastedInto}`;
    const editor = mux.launch({ session: name, window: "handoff", cwd: work, env: {}, command: reader, alongside: true, sized: false });
    assert.notEqual(editor, first);
    assert.equal(sessionOf(editor), name);
    assert.equal(mux.windowPane(name, "handoff"), editor);
    assert.equal(mux.windowPane(name, "nothing"), "");
    await eventually(`${backend}: the reader is running`, () => existsSync(pastedInto));
    await new Promise((done) => setTimeout(done, 300));
    assert.deepEqual(paste(editor, "first 'line'\nsecond line"), { ok: true });
    await eventually(`${backend}: the paste arrives`, () => readFileSync(pastedInto, "utf8").endsWith("\r"));
    assert.equal(readFileSync(pastedInto, "utf8"), "\x1b[200~first 'line'\nsecond line\x1b[201~\r");
    console.log(`ok   ${backend}: a second pane joins the session under its window name and takes one bracketed paste, then Enter`);

    const restarted = respawn(first, 'printf "ready %s\\n" again; exec sleep 120', work);
    assert.ok(restarted.ok, `${backend}: ${restarted.ok ? "" : restarted.why}`);
    const replacement = restarted.ok ? restarted.address : "";
    await eventually(`${backend}: the restarted pane runs the new command`, () => mux.screen(replacement).includes("ready again"));
    assert.equal(processName(mux.panePid(replacement)!), "sleep");
    assert.notEqual(mux.panePid(replacement), pid);
    assert.equal(mux.windowPane(name, name), replacement);
    forgetPanes();
    assert.equal(paneDetails().find((pane) => pane.target === replacement)?.journalTranscript, "/t/one.jsonl");
    if (replacement !== first) await eventually(`${backend}: the replaced pane is gone`, () => !mux.paneExists(first));
    console.log(`ok   ${backend}: a restart replaces the pane's process, keeping its window name and tags`);

    mux.closePane(editor);
    await eventually(`${backend}: the closed pane is gone`, () => !mux.paneExists(editor));
    assert.equal(mux.paneExists(replacement), true);
    mux.closeSession(name);
    await eventually(`${backend}: the session is gone`, () => !mux.hasSession(name));
    console.log(`ok   ${backend}: closing a pane keeps the session, and closing the session ends it`);
  }

  const zellij = multiplexer("zellij");
  const lingering = `contract-lingering-${process.pid}`;
  const alone = zellij.launch({ session: lingering, window: lingering, cwd: work, env: { MARK: "x" }, command: waiting, alongside: false, sized: false });
  zellij.closePane(alone);
  await eventually("a zellij session without panes counts as gone", () => !zellij.hasSession(lingering));
  const again = zellij.launch({ session: lingering, window: lingering, cwd: work, env: { MARK: "y" }, command: waiting, alongside: false, sized: false });
  await eventually("the relaunched session runs", () => zellij.screen(again).includes("ready y"));
  zellij.closeSession(lingering);
  console.log("ok   zellij: a session left without panes is replaced, not reported as taken");

  const showsTmux = 'printf "tmux[%s|%s] claude[%s|%s|%s|%s]\\n" "$TMUX" "$TMUX_PANE" "$CLAUDECODE" "$CLAUDE_CODE_SESSION_ID" "$CLAUDE_CODE_CHILD_SESSION" "$CLAUDE_EFFORT"; exec sleep 120';
  const launchedFromTmux = { ...process.env, TMUX: "/tmp/tmux-x/default,1,0", TMUX_PANE: "%42", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "parent-session", CLAUDE_CODE_CHILD_SESSION: "1", CLAUDE_EFFORT: "high" };
  const fromTmux = `contract-from-tmux-${process.pid}`;
  const outer = process.env;
  process.env = launchedFromTmux;
  let fresh: string;
  try {
    fresh = zellij.launch({ session: fromTmux, window: fromTmux, cwd: work, env: {}, command: showsTmux, alongside: false, sized: false });
  } finally {
    process.env = outer;
  }
  await eventually("a pane started from tmux shows no tmux variables", () => zellij.screen(fresh).includes("tmux[|] claude[|||]"));
  zellij.closeSession(fromTmux);

  const tainted = `contract-tainted-${process.pid}`;
  execFileSync(realZellij, ["attach", "--create-background", tainted], { cwd: work, stdio: "ignore", env: { ...launchedFromTmux, ZELLIJ_SOCKET_DIR: zellijSockets } });
  const joined = zellij.launch({ session: tainted, window: "handoff", cwd: work, env: {}, command: showsTmux, alongside: true, sized: false });
  await eventually("a pane in a server started from tmux shows no tmux variables", () => zellij.screen(joined).includes("tmux[|] claude[|||]"));
  zellij.closeSession(tainted);
  console.log("ok   zellij: a pane never inherits TMUX, TMUX_PANE or its launcher's Claude session, so its agent starts as its own session");
} catch (error) {
  const env = { ...process.env, ZELLIJ_SOCKET_DIR: zellijSockets };
  for (const name of zellijNames) {
    try {
      const out = execFileSync(realZellij, ["--session", name, "action", "list-panes", "-a", "-j"], { encoding: "utf8", env, timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
      const panes = JSON.parse(out) as { id: number; is_plugin: boolean; exited: boolean }[];
      console.error(name, panes.map(({ id, is_plugin, exited }) => ({ id, is_plugin, exited })));
    } catch {}
  }
  throw error;
} finally {
  try { execFileSync(process.env.PASSE_TMUX!, ["kill-server"], { stdio: "ignore" }); } catch {}
  for (const name of zellijNames) {
    try { execFileSync(realZellij, ["delete-session", "--force", name], { stdio: "ignore", env: { ...process.env, ZELLIJ_SOCKET_DIR: zellijSockets } }); } catch {}
  }
  rmSync(home, { recursive: true, force: true });
}
