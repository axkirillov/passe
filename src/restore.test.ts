import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-catalog.ts";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-restore-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
const sessions = join(home, "sessions");
mkdirSync(sessions, { recursive: true });
mkdirSync(process.env.RELAY_QUEUE_DIR, { recursive: true });

const { isItsProcess, plainText, scan } = await import("./line.ts");
const { blocking, forget, reopen, restore } = await import("./restore.ts");
const { changeState, createRecord } = await import("./session-record.ts");

const children: number[] = [];

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function record(pid: number, sessionId: string, cwd: string, extra: Record<string, unknown> = {}) {
  writeFileSync(
    join(sessions, `${pid}.json`),
    JSON.stringify({ pid, sessionId, cwd, kind: "interactive", name: `w-${pid}`, ...extra }),
  );
}

function claudeish(sessionId: string): number {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)", sessionId], { stdio: "ignore" });
  if (child.pid === undefined) throw new Error("no pid");
  children.push(child.pid);
  return child.pid;
}

function stranger(): number {
  const child = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
  if (child.pid === undefined) throw new Error("no pid");
  children.push(child.pid);
  return child.pid;
}

function lost(harnessId: string, worktree: string, at: number) {
  const entry = { cause: "fixture", by: "window" as const };
  const made = createRecord({ origin: "launched", agent: "claude", harnessId, run: { worktree, startedAt: at } }, entry, at);
  changeState(made.id, "lost", entry, { reason: "process-gone" }, at);
}

try {

  const id = "9f1c0e2a-0000-4000-8000-000000000001";
  check("not running at all", isItsProcess(id, undefined), false);
  check("its own session id on the line", isItsProcess(id, `claude --effort max --session-id ${id} hello`), true);
  check("some other claude", isItsProcess(id, "claude --resume"), true);
  check("claude by full path", isItsProcess(id, "/Users/nobody/.local/bin/claude --effort max"), true);
  check("a stranger on a recycled pid", isItsProcess(id, "/usr/bin/python3 -m http.server"), false);
  check(
    "a shell that names ~/.claude",
    isItsProcess(id, "/opt/homebrew/bin/zsh -c source /Users/nobody/.claude/shell-snapshots/snap.sh"),
    false,
  );


  const worktree = join(home, "repos", "worktrees", "fixture", "w-live");
  mkdirSync(worktree, { recursive: true });
  writeFileSync(join(worktree, ".git"), `gitdir: ${join(home, "repos", "fixture", ".git", "worktrees", "w-live")}\n`);

  const liveId = "9f1c0e2a-0000-4000-8000-00000000000a";
  const livePid = claudeish(liveId);
  record(livePid, liveId, worktree, { status: "idle", statusUpdatedAt: Date.now() });
  const { launchedProcess } = await import("./fixture-records.ts");
  launchedProcess("claude", liveId, livePid, worktree);

  const goneTree = join(home, "repos", "worktrees", "fixture", "w-gone");
  mkdirSync(goneTree, { recursive: true });
  writeFileSync(join(goneTree, ".git"), `gitdir: ${join(home, "repos", "fixture", ".git", "worktrees", "w-gone")}\n`);

  const goneId = "9f1c0e2a-0000-4000-8000-00000000000b";
  lost(goneId, goneTree, 1_000);

  const recycledId = "9f1c0e2a-0000-4000-8000-00000000000c";
  lost(recycledId, goneTree, 2_000);

  const strayId = "9f1c0e2a-0000-4000-8000-00000000000e";
  record(stranger(), strayId, worktree, { status: "busy", statusUpdatedAt: 3_000 });

  const seen = scan();
  check("the live one is a session", seen.sessions.map((s) => s.sessionId), [liveId]);
  check("the lost records are on the gone list, newest first", seen.gone.map((g) => g.sessionId), [recycledId, goneId]);
  check("a Claude file whose process is gone is not offered", seen.gone.some((g) => g.sessionId === strayId), false);
  check("and none of them is in the line", seen.sessions.length, 1);
  check("the text twin names them", plainText(seen).includes("WAS OPEN — 2 to bring back"), true);
  check(
    "an unnamed session reads as its worktree",
    plainText(seen).split("\n").find((l) => l.includes("w-live"))?.trim().startsWith("w-live (fixture)"),
    true,
  );

  const { rename } = await import("./rename.ts");
  const { taskOf } = await import("./about.ts");
  rename(taskOf(worktree), "the flaky test hunt");
  const named = plainText(scan()).split("\n").find((l) => l.includes("w-live"))?.trim();
  check(
    "a named session leads with the name and keeps the worktree beside the repo",
    named?.startsWith("the flaky test hunt (fixture)  w-live"),
    true,
  );
  rename(taskOf(worktree), "");
  check(
    "clearing the name puts the worktree back at the front",
    plainText(scan()).split("\n").find((l) => l.includes("w-live"))?.trim().startsWith("w-live (fixture)"),
    true,
  );


  const calls: { cwd: string; resume?: string; flags?: string[] }[] = [];
  const launch: typeof import("./lifecycle.ts").openSession = async (request) => {
    calls.push(request);
    return { ok: true, reused: false, session: { pid: 1 } as import("./line.ts").Session };
  };

  const one = seen.gone.find((g) => g.sessionId === goneId)!;
  check("it goes", await restore(one, launch), { ok: true });
  check("with the worktree and the conversation", calls[0], { ...calls[0], cwd: goneTree, resume: goneId });
  check("and it leaves the gone list", scan().gone.map((g) => g.sessionId), [recycledId]);

  const other = seen.gone.find((g) => g.sessionId === recycledId)!;
  const refused = await restore({ ...other, cwd: join(home, "no", "such", "tree") }, launch);
  check("a worktree that went with it is refused", "ok" in refused && refused.ok, false);
  check("and the session stays on the list with the reason", scan().gone.find((g) => g.sessionId === recycledId)?.why?.includes("not there any more"), true);


  check("a linked worktree is nothing to say", blocking(worktree), undefined);
  const main = join(home, "repos", "fixture");
  mkdirSync(join(main, ".git"), { recursive: true });
  check("a main checkout is not a worktree", blocking(main), "notAWorktree");
  const inside = join(worktree, "src");
  mkdirSync(inside, { recursive: true });
  check("nor is a directory inside one", blocking(inside), "notAWorktree");
  check("a path that is gone says so instead", blocking(join(home, "no", "such", "tree")), "gone");
  check("and a transcript with no cwd at all", blocking(""), "nowhere");

  const notATree = await restore({ ...other, cwd: main });
  check("a tree that is not a worktree is refused too", "ok" in notATree && notATree.ok, false);
  check("and it says which", !notATree.ok && notATree.why.includes("still there, but it is not a worktree"), true);


  const back = await reopen({ cwd: worktree, sessionId: "9f1c0e2a-0000-4000-8000-00000000000d" }, launch);
  check("an old conversation re-opens", back, { ok: true });
  check("with the same lifecycle as bring it back", calls.at(-1)!.resume, "9f1c0e2a-0000-4000-8000-00000000000d");
  check("and a gone tree is refused there as well", (await reopen({ cwd: join(home, "no", "such", "tree"), sessionId: goneId }, launch)).ok, false);
  const failed = await restore(other, async () => ({ ok: false, why: "launch failed" }));
  check("a failed launch is reported", failed, { ok: false, why: "launch failed" });
  check("failure keeps it on the list", scan().gone.some((g) => g.sessionId === recycledId), true);

  const before = calls.length;
  const settled = await restore({ ...one, model: "claude-opus-5-5", effort: "xhigh" }, launch);
  check("a session comes back on its saved model and effort", [settled.ok, calls[before]?.flags], [true, ["--model", "claude-opus-5-5", "--effort", "xhigh"]]);
  const unlisted = await restore({ ...one, model: "claude-retired-1" }, launch);
  check("a model no longer listed is refused rather than swapped", unlisted, { ok: false, why: "claude-retired-1 is no longer in the model list, so it was not reopened." });
  check("and nothing was launched for it", calls.length, before + 1);

  forget(other);
  check("forget takes it off the list", scan().gone.length, 0);

  console.log(fails === 0 ? "all ok" : `${fails} failed`);
} finally {
  for (const pid of children) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  rmSync(home, { recursive: true, force: true });
}

process.exit(fails === 0 ? 0 : 1);
