import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-catalog.ts";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-reopen-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
process.env.GIT_AUTHOR_NAME = "passe Test";
process.env.GIT_AUTHOR_EMAIL = "test@passe.invalid";
process.env.GIT_COMMITTER_NAME = "passe Test";
process.env.GIT_COMMITTER_EMAIL = "test@passe.invalid";

const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
const { placeTree, reopenConversation, reopenTask } = await import("./reopen.ts");
const { saveMessage } = await import("./continuation.ts");
const { binary } = await import("./git.ts");
const { taskDir } = await import("./paths.ts");
type TaskHistory = import("./task-history.ts").TaskHistory;
type Conversation = import("./task-history.ts").Conversation;
type OpenRequest = import("./lifecycle.ts").OpenRequest;

const git = binary();
if (!git) {
  console.log("skip  no git on this machine");
  process.exit(0);
}

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const at = (cwd: string, ...args: string[]) =>
  execFileSync(git, ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const repos = join(home, "repos");
const root = join(home, "trees");
const places = { root, repos };
const main = join(repos, "org", "demo");
const upstream = join(home, "upstream.git");

function tree(name: string): string {
  const cwd = join(root, "demo", name);
  at(main, "worktree", "add", "-b", `feat/${name}`, cwd, "main");
  writeFileSync(join(cwd, `${name}.txt`), "work\n");
  at(cwd, "add", "-A");
  at(cwd, "commit", "-qm", name);
  return cwd;
}

function removed(cwd: string): string {
  const head = at(cwd, "rev-parse", "HEAD");
  rmSync(cwd, { recursive: true, force: true });
  return head;
}

try {
  mkdirSync(main, { recursive: true });
  at(main, "init", "-q", "-b", "main");
  at(main, "config", "commit.gpgsign", "false");
  writeFileSync(join(main, "README.md"), "demo\n");
  at(main, "add", "-A");
  at(main, "commit", "-qm", "first");
  at(home, "init", "-q", "--bare", upstream);
  at(main, "remote", "add", "origin", upstream);
  at(main, "push", "-q", "origin", "main");
  at(main, "remote", "set-head", "origin", "main");

  {
    const cwd = tree("kept-branch");
    const head = removed(cwd);
    const placed = await placeTree(cwd, places);
    check("a kept branch is checked out again", placed, { ok: true, rebuilt: true, said: "It is on its old branch `feat/kept-branch`." });
    check("the tree is at the commit it was left at", at(cwd, "rev-parse", "HEAD"), head);
  }

  {
    const cwd = tree("on-origin");
    at(cwd, "push", "-q", "origin", "feat/on-origin");
    const head = removed(cwd);
    at(main, "worktree", "prune");
    at(main, "branch", "-q", "-D", "feat/on-origin");
    const placed = await placeTree(cwd, places);
    check("a branch only on origin comes back from origin", placed, { ok: true, rebuilt: true, said: "It is on `feat/on-origin`, taken back from origin." });
    check("the origin branch is at its pushed commit", at(cwd, "rev-parse", "HEAD"), head);
  }

  {
    const cwd = tree("merged-and-gone");
    removed(cwd);
    at(main, "worktree", "prune");
    at(main, "branch", "-q", "-D", "feat/merged-and-gone");
    const placed = await placeTree(cwd, places);
    check("a gone branch is made again from the base", placed, { ok: true, rebuilt: true, said: "Its branch was gone, so `feat/merged-and-gone` is new, from `origin/main`." });
    check("the new branch starts at the base", at(cwd, "rev-parse", "HEAD"), at(main, "rev-parse", "origin/main"));
    check("the new branch does not track the base", at(cwd, "config", "--default", "", "branch.feat/merged-and-gone.merge"), "");
  }

  {
    const cwd = tree("still-here");
    check("a tree that is still there is used as it is", await placeTree(cwd, places), { ok: true, rebuilt: false, said: "" });
  }

  {
    const cwd = join(root, "demo", "squatter");
    mkdirSync(cwd, { recursive: true });
    const placed = await placeTree(cwd, places);
    check("a plain directory in the way is refused", placed.ok, false);
  }

  {
    const placed = await placeTree(join(home, "elsewhere", "x"), places);
    check("a path outside the worktree root is refused", placed.ok ? "" : placed.why.includes("not a worktree path under"), true);
  }

  {
    const placed = await placeTree(join(root, "nothing", "x"), places);
    check("an unknown repository is refused", placed.ok ? "" : placed.why.startsWith("no repository named nothing"), true);
  }

  {
    const twin = join(repos, "other", "demo");
    mkdirSync(twin, { recursive: true });
    at(twin, "init", "-q", "-b", "main");
    const cwd = join(root, "demo", "ambiguous");
    const placed = await placeTree(cwd, places);
    check("two repositories with the same name are refused", placed.ok ? "" : placed.why.startsWith("more than one repository is named demo"), true);
    rmSync(join(repos, "other"), { recursive: true, force: true });
  }

  {
    const id = "20261026-000000-reopen";
    mkdirSync(join(taskDir(id), "log"), { recursive: true });
    writeFileSync(join(taskDir(id), "request.md"), "reopen me\n");
    const { rememberSession, memberships } = await import("./task-history.ts");
    const { createWorktree } = await import("./worktree.ts");
    const { passConfigFile } = await import("./passe-config.ts");
    const configure = (worktreeBranchPrefix: string) => writeFileSync(passConfigFile(), JSON.stringify({ worktreeBranchPrefix }));
    configure("team/");
    const custom = createWorktree(main, "remembered", root);
    check("new branches use the configured prefix", at(custom, "branch", "--show-current"), "team/remembered");
    at(custom, "branch", "-m", "chosen/topic");
    rememberSession(id, { agent: "claude", sessionId: "renamed", cwd: custom });
    const saved = memberships(id).sessions[0].branches?.[custom];
    check("membership records a renamed branch", saved, "chosen/topic");
    removed(custom);
    configure("elsewhere/");
    const restored = await placeTree(custom, places, saved);
    check("restore uses the recorded branch after reconfiguration", restored.ok && at(custom, "branch", "--show-current"), "chosen/topic");
    configure("feat/");
    const cwd = tree("whole-task");
    removed(cwd);
    const member = {
      version: 1 as const, taskId: id, agent: "claude" as const, startedAt: 2, recordedAt: 2,
      worktrees: [cwd], transcripts: [], state: "ended",
    };
    const history: TaskHistory = {
      id, artifacts: [], requests: [], warnings: [],
      sessions: [
        { ...member, sessionId: "older", startedAt: 1, recordedAt: 1, worktrees: [join(root, "demo", "older")] },
        { ...member, sessionId: "newest" },
      ],
    };

    const asked: OpenRequest[] = [];
    const launch = async (request: OpenRequest) => { asked.push(request); return { ok: true as const, note: "" }; };
    const done = await reopenTask(history, { model: "opus", effort: "medium" }, places, launch as never);
    check("reopening reports the rebuild", done, { ok: true, note: "whole-task is back. It is on its old branch `feat/whole-task`." });
    check("the newest conversation's tree is rebuilt", existsSync(join(cwd, "whole-task.txt")), true);
    const request = asked[0]!;
    check("the session opens in that tree", request.cwd, cwd);
    check("it continues the newest conversation", request.previous, { agent: "claude", sessionId: "newest" });
    check("it gets the task's log", request.log, join(taskDir(id), "log"));
    check("the message names the request", request.message?.includes(`Read ${join(taskDir(id), "request.md")} first`), true);
    check("the message says the tree was rebuilt", request.message?.includes(`it has just been rebuilt at ${cwd}. It is on its old branch \`feat/whole-task\`.`), true);
    const live = await reopenTask({ ...history, sessions: [{ ...member, sessionId: "live", address: "s:@1.%1" }] }, { model: "opus", effort: "medium" }, places, launch as never);
    check("a task with a live conversation is not reopened", live, { ok: false, why: "a conversation in this task is still live — go to it instead." });
    const scheduled = await reopenTask({ ...history, sessions: [{ ...member, sessionId: "scheduled", schedule: { key: "wake-key", label: "Waiting for CI" } }] }, { model: "opus", effort: "medium" }, places, launch as never);
    check("a task with a scheduled conversation is sent to wake", scheduled.ok, false);
    const archived = await reopenTask({ ...history, sessions: [{ ...member, sessionId: "kept", archived: "kept-key" }] }, { model: "opus", effort: "medium" }, places, launch as never);
    check("a task with an archived conversation is sent to its restore", archived.ok, false);
    const unbinned: { key: string; choice: unknown }[] = [];
    const unbin = async (key: string, choice: unknown) => { unbinned.push({ key, choice }); return { ok: true as const, note: "back from the bin" }; };
    const closed = { ...member, sessionId: "closed", archived: "closed-key", binned: true as const, state: "in the bin · 5 days left" };
    const fromBin = await reopenTask({ ...history, sessions: [...history.sessions, closed] }, { model: "opus", effort: "medium" }, places, launch as never, unbin as never);
    check("a task closed into the bin is reopened from the bin", fromBin, { ok: true, note: "back from the bin" });
    check("with the newest closed conversation in that tree and the chosen model", unbinned[0], { key: "closed-key", choice: { model: "opus", effort: "medium" } });
    const elsewhere = { ...closed, worktrees: [join(root, "demo", "older")] };
    await reopenTask({ ...history, sessions: [...history.sessions, elsewhere] }, { model: "opus", effort: "medium" }, places, launch as never, unbin as never);
    check("a closed conversation in another tree does not stand in for the newest tree", unbinned.length, 1);
    check("the request file is untouched", readFileSync(join(taskDir(id), "request.md"), "utf8"), "reopen me\n");
  }

  {
    const id = "20261026-000001-open-conversation";
    mkdirSync(join(taskDir(id), "log"), { recursive: true });
    writeFileSync(join(taskDir(id), "request.md"), "open me\n");
    const cwd = tree("one-conversation");
    removed(cwd);
    const transcript = join(home, "ended.jsonl");
    writeFileSync(transcript, "");
    const who = { agent: "claude" as const, sessionId: "ended-abcdef" };
    saveMessage(who, "Pick up at the second test.\n");
    const ended = {
      version: 1 as const, taskId: id, ...who, startedAt: 1, recordedAt: 1, endedAt: 2,
      worktrees: [cwd], transcripts: ["/gone.jsonl", transcript], model: "claude-opus-5-5", effort: "high", state: "earlier session",
    };
    const history: TaskHistory = { id, artifacts: [], requests: [], warnings: [], sessions: [ended] };
    const asked: OpenRequest[] = [];
    const launch = async (request: OpenRequest) => { asked.push(request); return { ok: true as const, note: "" }; };

    const done = await reopenConversation(history, who, places, launch as never);
    check("opening a conversation reports the rebuild", done, { ok: true, note: "claude ended-ab goes on in a new session in one-conversation. It is on its old branch `feat/one-conversation`." });
    check("its tree is rebuilt", existsSync(join(cwd, "one-conversation.txt")), true);
    const request = asked[0]!;
    check("the session opens in that tree", request.cwd, cwd);
    check("it is the same harness", request.agent, "claude");
    check("model and effort are inherited", request.flags, ["--model", "claude-opus-5-5", "--effort", "high"]);
    check("it continues that conversation", request.previous, who);
    check("it gets the task's log", request.log, join(taskDir(id), "log"));
    const message = request.message ?? "";
    const list = message.match(/Prior sessions transcript list \(oldest→newest\): ("(?:\\.|[^"\\])*")/)?.[1];
    check("the chain is that transcript", list && JSON.parse(readFileSync(JSON.parse(list), "utf8")), [transcript]);
    check("the message names the request", message.includes(`Read ${join(taskDir(id), "request.md")} first`), true);
    const rebuilt = `This task was finished and its worktree removed; it has just been rebuilt at ${cwd}. It is on its old branch \`feat/one-conversation\`.`;
    const prepared = "\n\nMessage from the previous session (for context):\nPick up at the second test.";
    check("the rebuild sentence sits before the prepared message", message.includes(`${rebuilt}${prepared}`), true);
    check("the log plugin's lines come last", /Your log is \S+\. Read it and keep it current\. Files you make .* go in \S+\.$/.test(message), true);

    const again = await reopenConversation(history, who, places, launch as never);
    check("a tree that is still there is used as it is", again, { ok: true, note: "claude ended-ab goes on in a new session in one-conversation." });
    check("no rebuild sentence then", asked[1]!.message?.includes("rebuilt"), false);

    const refused = async (sessions: TaskHistory["sessions"], named: Conversation = who) => {
      const before = asked.length;
      const result = await reopenConversation({ ...history, sessions }, named, places, launch as never);
      return result.ok ? "launched" : asked.length === before ? result.why : "launched anyway";
    };
    check("an unknown conversation is refused", await refused([ended], { agent: "pi", sessionId: "nobody" }), "that conversation is not in this task.");
    check("a live conversation is refused", await refused([{ ...ended, address: "s:@1.%1", state: "working" }]), "that conversation is still live — go to it instead.");
    check("an archived conversation is sent to restore", await refused([{ ...ended, archived: "key", state: "archived" }]), "that conversation is archived — restore it, so its saved work comes back with it.");
    {
      const unbinned: { key: string; choice: unknown }[] = [];
      const unbin = async (key: string, choice: unknown) => { unbinned.push({ key, choice }); return { ok: true as const, note: "back from the bin" }; };
      const closed = { ...ended, archived: "closed-key", binned: true as const, state: "in the bin · 5 days left" };
      const done = await reopenConversation({ ...history, sessions: [closed] }, who, places, launch as never, unbin as never);
      check("a conversation closed into the bin opens from the bin", done, { ok: true, note: "back from the bin" });
      check("on the model it ran on", unbinned[0], { key: "closed-key", choice: { model: "opus", effort: "high" } });
      const shared = await reopenConversation({ ...history, sessions: [closed, { ...ended, sessionId: "other-123456", address: "s:@2.%2", state: "idle" }] }, who, places, launch as never, unbin as never);
      check("a closed conversation whose tree has a live session is refused", shared.ok, false);
    }
    check("a parked conversation is sent to wake", await refused([{ ...ended, state: "parked" }]), "that conversation is parked — wake it instead.");
    check("no worktree is refused", await refused([{ ...ended, worktrees: [] }]), "that conversation recorded no worktree, so there is nowhere to open a new session from it.");
    check("a live session in the same tree is refused", await refused([ended, { ...ended, sessionId: "other-123456", address: "s:@2.%2", state: "idle" }]), "one-conversation already has a live session, claude other-12 — go to it instead.");
    check("a transcript that is gone is refused", await refused([{ ...ended, transcripts: ["/gone.jsonl"] }]), "that conversation's transcript is not on disk any more, so there is nothing to hand off from.");
    check("the request file is untouched", readFileSync(join(taskDir(id), "request.md"), "utf8"), "open me\n");
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
