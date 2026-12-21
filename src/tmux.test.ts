import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-tmux-"));
const calls = join(home, "calls");
const tmux = join(home, "tmux");
writeFileSync(tmux, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(calls)}\n`, { mode: 0o755 });
process.env.PASSE_TMUX = tmux;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");

const { paneDetails } = await import("./panes.ts");

let fails = 0;

function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

writeFileSync(tmux, `#!/bin/sh\nprintf '%s\\n' 'router:@1.%1\t100\t/work\t10\t/tmp/router transcript.jsonl' 'legacy:@2.%2\t200\t/work\t20\t'\n`, { mode: 0o755 });
check("pane scans retain the exact router transcript and support unbound panes", paneDetails(), [
  { target: "router:@1.%1", pid: 100, cwd: "/work", startedAt: 10_000, journalTranscript: "/tmp/router transcript.jsonl" },
  { target: "legacy:@2.%2", pid: 200, cwd: "/work", startedAt: 20_000 },
]);

writeFileSync(tmux, `#!/bin/sh\nrow='vm:@3.%3\t300\t/Users/me/OrbStack/linux/home/me/work\t30\t'\n[ "$1" = -u ] || row=$(printf '%s' "$row" | tr '\t' _)\nprintf '%s\\n' "$row"\n`, { mode: 0o755 });
check("pane scans ask tmux for tabs that a C locale outside tmux would turn into underscores", paneDetails(), [
  { target: "vm:@3.%3", pid: 300, cwd: "/Users/me/OrbStack/linux/home/me/work", startedAt: 30_000 },
]);

const { attachCommand, longestInlineCommand, pasteSteps, tmuxMultiplexer } = await import("./fixture-tmux.ts");

check("a new terminal attaches to exactly the clicked session",
  attachCommand("/opt/homebrew/bin/tmux", "passe-tmux-session-attach"),
  "'/opt/homebrew/bin/tmux' 'attach-session' '-t' '=passe-tmux-session-attach'");

const realNow = Date.now;
Date.now = () => 1_795_525_530_429;
try {
  const first = pasteSteps("a:@1.%1", "/tmp/first");
  const second = pasteSteps("b:@2.%2", "/tmp/second");
  check("concurrent pastes in the same millisecond use distinct tmux buffer names", first[0][2] !== second[0][2], true);
  check("each paste loads and pastes its own buffer name", first[0][2] === first[1][5] && second[0][2] === second[1][5], true);
} finally {
  Date.now = realNow;
}

function timingOut(panes: string[], made: string) {
  return (args: string[]) => {
    if (args[0] === "list-panes") return panes.join("\n");
    if (args[0] === "new-session" || args[0] === "new-window") {
      panes.push(made);
      throw Object.assign(new Error("spawnSync /usr/sbin/taskpolicy ETIMEDOUT"), { code: "ETIMEDOUT" });
    }
    return "";
  };
}

const launching = { session: "repo-tree", window: "repo-tree", cwd: "/work", env: {}, command: "pi", alongside: false, sized: false };

check("a new session tmux made before its call timed out is still the launch's pane",
  tmuxMultiplexer(timingOut([], "repo-tree\trepo-tree:@7.%70")).launch(launching), "repo-tree:@7.%70");

check("a handoff window tmux made before its call timed out is the new pane, not the earlier one",
  tmuxMultiplexer(timingOut(["handoff\trepo-tree:@3.%30"], "handoff\trepo-tree:@8.%80")).launch({ ...launching, window: "handoff", alongside: true }),
  "repo-tree:@8.%80");

function thrown(act: () => unknown): string {
  try { act(); return "no error"; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

check("a timed-out launch that made nothing still fails with tmux's error", thrown(() => tmuxMultiplexer((args) => {
  if (args[0] === "list-panes") throw new Error("can't find session: repo-tree");
  if (args[0] === "new-session") throw new Error("spawnSync /usr/sbin/taskpolicy ETIMEDOUT");
  return "";
}).launch(launching)), "spawnSync /usr/sbin/taskpolicy ETIMEDOUT");

check("a timed-out handoff whose earlier panes could not be read adopts nothing", thrown(() => {
  let listed = 0;
  return tmuxMultiplexer((args) => {
    if (args[0] === "list-panes") {
      if (listed++ === 0) throw new Error("timed out");
      return "handoff\trepo-tree:@3.%30";
    }
    if (args[0] === "new-window") throw new Error("spawnSync tmux ETIMEDOUT");
    return "";
  }).launch({ ...launching, window: "handoff", alongside: true });
}), "spawnSync tmux ETIMEDOUT");

function handedCommand(command: string): string {
  let handed = "";
  tmuxMultiplexer((args) => {
    if (args[0] === "new-session") { handed = args[args.length - 1]; return "repo-tree:@9.%90"; }
    return "";
  }).launch({ ...launching, command });
  return handed;
}

check("a short pane command reaches tmux as it is", handedCommand("exec pi 'hello'"), "exec pi 'hello'");

const prompt = "routing and sessions 'quoted' ".repeat(2_000);
const longCommand = `exec printf '%s' '${prompt.replaceAll("'", "'\\''")}'`;
const handed = handedCommand(longCommand);
const script = /^exec \/bin\/sh '([^']+)'$/.exec(handed)?.[1];
check("a pane command longer than tmux accepts reaches tmux as a short script call", handed.length < longestInlineCommand && !!script, true);
check("the script runs the whole command", execFileSync("/bin/sh", ["-c", handed], { encoding: "utf8", maxBuffer: 1 << 20 }), prompt);
check("the script removes itself once it runs", script ? existsSync(script) : true, false);

const failed = { script: "" };
thrown(() => tmuxMultiplexer((args) => {
  if (args[0] === "new-session") { failed.script = /'([^']+)'$/.exec(args[args.length - 1])?.[1] ?? ""; throw new Error("command too long"); }
  return "";
}).launch({ ...launching, command: longCommand }));
check("a long launch that made no pane leaves no script behind", failed.script !== "" && !existsSync(failed.script), true);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
