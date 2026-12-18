import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { type AskKind, awaitResult, reportAnswer, takeDeclined, takeReply, writeAsk } from "./ask.ts";
import { archiveCaller } from "./archive.ts";
import { saveMessage } from "./continuation.ts";
import { moveTo } from "./move.ts";
import { parkCaller } from "./parking.ts";
import { parkOther, parkOtherUsage, scheduleOthers, scheduleOthersUsage, unparkNamed, unparkUsage, type Asked } from "./park-cli.ts";
import { harnessOf, modelOf, pickOf, taskAgentOf } from "./agent.ts";
import { readProcesses, scan, stale, type Session } from "./line.ts";
import { sourcesIn } from "./inbox-sources.ts";
import { inboxFromCli } from "./inbox-cli.ts";
import { endPhase, handoffSession, openSession, retryFirstLaunch, retryWorkflow, startSession, transcriptOf } from "./lifecycle.ts";
import { pickFlags } from "./models.ts";
import { open as logFor } from "./log.ts";
import { expoEndAsk, expoFeedbackGuide, expoIdentity, recordExpoFeedback, saveExpoReason, readExpo, type Expo } from "./expo.ts";
import { passEnv } from "./pass-env.ts";
import { roundDir, roundIdOf, taskHome } from "./paths.ts";
import { runPluginCli } from "./plugin-install.ts";
import { cliCommandIn, loadPlugins } from "./plugins.ts";
import { byFile, harnesses } from "./harness-plugins.ts";
import { requireProfile } from "./harness-models.ts";
import { defaultHarness } from "./models.ts";
import { conversationFile } from "./conversation.ts";
import { relayBin, relayPath } from "./relay-bin.ts";
import { scheduleCaller } from "./scheduling.ts";
import { everyFormats, parseEvery, parseWhen } from "./wake-times.ts";
import { sessionsFromCli } from "./sessions-cli.ts";
import { framed, liveTransport, parseSend, sendTo } from "./send-cli.ts";
import { createRoutedWorktree, requireWorktree } from "./worktree.ts";
import { taskOf } from "./about.ts";
import { onMachine } from "./machine.ts";
import { ensureRecord } from "./record-steps.ts";
import { harnessOfRecord } from "./session-record.ts";
import { hostAddress, isHost } from "./session-host.ts";

export type Arguments = { action: "handoff" | "move" | "open" | "start"; target?: string; repo?: string; create?: string; agent?: string; resume?: string; message?: string };

export function parse(args: string[]): Arguments {
  const [action, ...rest] = args;
  if (action !== "handoff" && action !== "move" && action !== "open" && action !== "start") throw new Error("expected passe handoff, move, open, or start.");
  const result: Arguments = { action };
  const keys: Record<string, keyof Arguments> = { "--repo": "repo", "--create-work-tree": "create", "--agent": "agent", "--resume": "resume", "--message": "message" };
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith("-")) {
      if (result.target) throw new Error("only one worktree may be named.");
      result.target = token;
      continue;
    }
    const at = token.indexOf("=");
    const key = keys[at < 0 ? token : token.slice(0, at)];
    if (!key) throw new Error(`unknown option: ${token}`);
    const value = at < 0 ? rest[++i] : token.slice(at + 1);
    if (!value || value.startsWith("--") || result[key] !== undefined) throw new Error(`missing or duplicate value for ${token}`);
    Object.assign(result, { [key]: value });
  }
  if (result.agent && !taskAgentOf(result.agent)) throw new Error("--agent must name a harness or a catalog model.");
  if (result.create && (!result.repo || result.target)) throw new Error("--create-work-tree needs --repo and no existing worktree argument.");
  if (result.repo && !result.create) throw new Error("--repo requires --create-work-tree.");
  if (action === "open" && !result.target && !result.create) throw new Error("passe open needs a worktree or --repo with --create-work-tree.");
  if (result.resume && result.create) throw new Error("new worktrees start fresh; --resume needs an existing worktree.");
  if (action !== "open" && result.resume) throw new Error("Passe builds handoff context; --resume is only for open.");
  if (action === "handoff" && !result.message) throw new Error("passe handoff needs --message <file.md>: where you stopped and what comes next.");
  if ((action === "move" || action === "start") && result.message) throw new Error(`passe ${action} takes no --message.`);
  if (action === "move" && !result.target && !result.create) throw new Error("passe move needs a destination worktree.");
  if (action === "start" && (!result.create || result.agent)) throw new Error("passe start needs --repo and --create-work-tree, and takes its agent from the task.");
  return result;
}

export function ancestorSession(pid: number, parents: Map<number, number>, sessions: Session[]): Session | undefined {
  const byPid = new Map(sessions.filter(s => !(s.machine && isHost(s.address))).map((s) => [s.pid, s]));
  const seen = new Set<number>();
  while (pid > 1 && !seen.has(pid)) {
    const session = byPid.get(pid);
    if (session) return session;
    seen.add(pid);
    pid = parents.get(pid) ?? 0;
  }
  return undefined;
}

function currentDir(): string | undefined {
  try { return process.cwd(); } catch { return undefined; }
}

export function caller(): Session {
  stale();
  const table = readProcesses(execFileSync("/bin/ps", ["-Ao", "pid=,ppid=,stat=,etime=,args="], { encoding: "utf8", maxBuffer: 8 << 20 }));
  const sessions = scan().sessions;
  const run = process.env.SESSION_HOST_RUN;
  if (run) {
    const marker = process.env.PASSE_HOST_ADDRESS;
    const tagged = process.env.PASSE_SESSION;
    const source = sessions.find(session => session.address === hostAddress(run, session.machine) && (marker ? session.address === marker : tagged ? session.recordId === tagged : !session.machine));
    if (!source) throw new Error("This host run is not reachable; no other session was selected.");
    return source;
  }
  const dir = currentDir();
  const session = taggedSession(process.env.PASSE_SESSION, sessions) ?? ancestorSession(process.ppid, table.parents, sessions) ?? (dir ? machineSessionAt(dir, sessions) : undefined);
  if (!session?.address) throw new Error("this command needs a calling agent in a tmux pane; no source session could be identified.");
  return session;
}

export function taggedSession(record: string | undefined, sessions: Session[], harnessOf = harnessOfRecord): Session | undefined {
  const exact = record && sessions.find(session => session.recordId === record);
  if (exact) return exact;
  const harness = record ? harnessOf(record) : undefined;
  return harness === undefined ? undefined : sessions.find((session) => session.sessionId === harness);
}

export function machineSessionAt(cwd: string, sessions: Session[]): Session | undefined {
  if (!onMachine(cwd)) return undefined;
  const task = taskOf(cwd);
  const here = sessions.filter((session) => session.machine && taskOf(session.cwd) === task);
  if (here.length > 1) throw new Error(`${here.length} sessions run in ${task}, so passe cannot tell which one called; try again once only one is left.`);
  return here[0];
}

export function expoRound(pid = process.pid, command = "passe start"): { round: string; expo: Expo } {
  const named = passEnv("TASK_ROUND");
  if (!named) throw new Error(`${command} is for the expo of a task; this process has no task round.`);
  const round = realpathSync(named);
  if (round !== realpathSync(roundDir(roundIdOf(round))) || !existsSync(join(round, "accepted.md"))) throw new Error("the calling task round is invalid.");
  const expo = readExpo(round);
  if (!expo) throw new Error("the task round has no expo.");
  const table = readProcesses(execFileSync("/bin/ps", ["-Ao", "pid=,ppid=,stat=,args="], { encoding: "utf8", maxBuffer: 8 << 20 }));
  if (!descendsFrom(pid, expo.pid, table.parents)) throw new Error(`${command} was not called by this task's expo.`);
  return { round, expo };
}

export const expoDoneUsage = 'usage: passe expo done --reason "<why no session should take this task>"';

export function expoReasonOf(args: string[]): string {
  if (args[0] !== "done") throw new Error(expoDoneUsage);
  const rest = args.slice(1);
  const reason = rest.length === 2 && rest[0] === "--reason" ? rest[1]
    : rest.length === 1 && rest[0].startsWith("--reason=") ? rest[0].slice("--reason=".length)
    : undefined;
  if (!reason?.trim()) throw new Error(expoDoneUsage);
  return reason.trim();
}

async function expoDoneFromCli(args: string[]): Promise<number> {
  const reason = expoReasonOf(args);
  const { round, expo } = expoRound(process.pid, "passe expo done");
  saveExpoReason(round, reason);
  const code = await ask("done", expoEndAsk(readFileSync(join(round, "accepted.md"), "utf8"), reason), undefined, expo);
  if (code === 0 && recordExpoFeedback(round, expo.sessionId)) {
    console.log("\npasse: The Done card closed without confirmation. " + expoFeedbackGuide);
  }
  return code;
}

export function descendsFrom(pid: number, ancestor: number, parents: Map<number, number>): boolean {
  const seen = new Set<number>();
  for (let at = parents.get(pid); at !== undefined && at > 1 && !seen.has(at); at = parents.get(at)) {
    if (at === ancestor) return true;
    seen.add(at);
  }
  return false;
}

export function roundFlags(agent: string, model: unknown, effort: unknown, explicit: boolean): string[] | undefined {
  if (model !== undefined && (typeof model !== "string" || !/^[a-zA-Z0-9_./:-]+$/.test(model))) throw new Error("the task model is invalid.");
  const plugin = requireProfile(agent);
  const levels = plugin.efforts;
  if (effort !== undefined && (typeof effort !== "string" || !levels.includes(effort))) throw new Error("the task effort is invalid.");
  return explicit ? [...(model ? ["--model", model as string] : []), ...(effort ? [plugin.effortFlag, effort as string] : [])] : undefined;
}

export async function runSessionCli(args: string[]): Promise<number> {
  let round: string | undefined;
  try {
    if (args[0] === "schedule") return await scheduleFromCli(args.slice(1));
    if (args[0] === "park") return await parkFromCli(args.slice(1));
    if (args[0] === "unpark") {
      if (args.length !== 2 || args[1]!.startsWith("-")) throw new Error(unparkUsage);
      return report(await unparkNamed(args[1]!));
    }
    if (args[0] === "send") return await sendFromCli(args.slice(1));
    if (args[0] === "archive") return report(archiveCaller(caller(), messageOnly("archive", args.slice(1))));
    if (args[0] === "phase") {
      const usage = "usage: passe phase done --message <file.md> [--next <phase>] — --next reopens an earlier phase or skips to a later one.";
      if (args[1] !== "done") throw new Error(usage);
      const { rest, message } = splitMessage(args.slice(2), usage);
      const next = nextPhase(rest, usage);
      const ownPaneMayClose = outliveOwnPane();
      const ended = await endPhase(caller(), message, next).finally(ownPaneMayClose);
      return ended.ok && ended.final ? await ask("done", message) : report(ended);
    }
    if (args[0] === "workflow") {
      if (args[1] !== "retry" || args.length !== 3 || args[2]!.startsWith("-")) throw new Error("usage: passe workflow retry <task id> — retry a blocked phase handoff that did not start or become ready.");
      const round = roundDir(args[2]!);
      if (!existsSync(join(round, "worktree")) && existsSync(join(round, "workflow-state.json"))) return report(await retryFirstLaunch(args[2]!));
      return report(retryWorkflow(round));
    }
    if (args[0] === "done") throw new Error("done is no longer a command; use passe task done --message <file.md>.");
    if (args[0] === "task" && args[1] === "retry") {
      if (args.length !== 3) throw new Error("usage: passe task retry <task id> — retry an interrupted first launch.");
      return report(await retryFirstLaunch(args[2]!));
    }
    if (args[0] === "task") return await taskDoneFromCli(args.slice(1));
    if (args[0] === "plugin") return await runPluginCli(args.slice(1));
    if (args[0] === "inbox") {
      const sources = args[1] === "start" ? sourcesIn(await loadPlugins()) : [];
      return inboxFromCli(args.slice(1), undefined, undefined, undefined, sources);
    }
    if (args[0] === "sessions") return sessionsFromCli(args.slice(1));
    if (args[0] === "expo") return await expoDoneFromCli(args.slice(1));
    if (args[0] && !["handoff", "move", "open", "start"].includes(args[0])) {
      const found = cliCommandIn(await loadPlugins(), args[0]);
      if (!found.ok) throw new Error(found.why);
      return await found.cli.run(args.slice(1), {
        taskHome: taskHome(),
        caller,
        ask: (options) => ask(options.kind, options.message, options.data, undefined, options.declinedText ?? "not done"),
      });
    }
    const options = parse(args);
    if (options.action === "open") {
      const chosen = taskAgentOf(options.agent) ?? defaultHarness();
      const agent = harnessOf(chosen);
      const cwd = options.create ? await createRoutedWorktree(options.repo!, options.create, agent) : requireWorktree(resolve(options.target!));
      const model = modelOf(chosen);
      let resume = options.resume;
      let resumeId = resume;
      if (byFile(agent) && resume) {
        resume = resume.endsWith(".jsonl") ? resolve(resume) : conversationFile(agent, resume, cwd);
        if (!resume) throw new Error("the session transcript was not found.");
        resumeId = JSON.parse(readFileSync(resume, "utf8").split("\n")[0]).id;
      }
      const result = await openSession({ cwd, agent, resume, resumeId, log: logFor(cwd), message: options.message, flags: requireProfile(agent).explicitDefault && chosen === agent && !resume ? pickFlags(pickOf(agent)) : model ? ["--model", model] : [] });
      if (!result.ok) throw new Error(result.why);
      if (result.reused && options.message) throw new Error(`${result.session.address} is already open, so the message was not sent. Use passe send ${options.target} --message <file.md | text> to deliver it.`);
      console.log(`passe: ${result.reused ? "already open" : "opened"} ${result.session.address}`);
      return 0;
    }
    if (options.action === "start") {
      outliveOwnPane();
      const { round: dir, expo } = expoRound();
      round = dir;
      rmSync(join(round, "expo-feedback"), { force: true });
      rmSync(join(round, "handoff-failed"), { force: true });
      const meta = JSON.parse(readFileSync(join(round, "meta.json"), "utf8"));
      if (!harnesses().has(meta.agent)) throw new Error("the task round has an invalid agent.");
      const flags = roundFlags(meta.agent, meta.model, meta.effort, true);
      const cwd = (agent: string) => createRoutedWorktree(options.repo!, options.create!, agent);
      const result = await startSession(round, expoIdentity(expo), { cwd, agent: meta.agent, flags });
      if (!result.ok) throw new Error(result.why);
      console.log(`passe: ${result.note}`);
      return 0;
    }
    const source = caller();
    outliveOwnPane();
    transcriptOf(source);
    if (options.action === "handoff") saveMessage(source, readMessage(options.message!));
    const saved = options.action === "handoff" && !options.agent && !options.target && !options.create ? source.moving : undefined;
    if (saved) {
      const moved = await moveTo(source, saved);
      if (!moved.ok) throw new Error(moved.why);
      console.log(`passe: ${moved.note}`);
      return 0;
    }
    const chosen = options.agent ? taskAgentOf(options.agent)! : undefined;
    const cwd = options.create ? (agent: string) => createRoutedWorktree(options.repo!, options.create!, agent) : requireWorktree(resolve(options.target ?? source.cwd));
    const agent = chosen ? harnessOf(chosen) : source.agent;
    const model = chosen ? modelOf(chosen) : undefined;
    const flags = chosen ? roundFlags(agent, model, undefined, true) : undefined;
    const result = await handoffSession(source, { cwd, agent, resume: options.action === "move", flags });
    if (!result.ok) throw new Error(result.why);
    console.log(`passe: ${result.note}`);
    return 0;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (round) {
      try { writeFileSync(join(round, "handoff-failed"), why + "\n"); }
      catch {}
    }
    console.error(`passe: ${why}`);
    return 1;
  }
}

function outliveOwnPane(): () => void {
  const ignore = () => {};
  const signals = ["SIGHUP", "SIGTERM"] as const;
  for (const signal of signals) process.on(signal, ignore);
  for (const stream of [process.stdout, process.stderr]) stream.on("error", ignore);
  return () => { for (const signal of signals) process.off(signal, ignore); };
}

async function scheduleFromCli(args: string[]): Promise<number> {
  if (!args.some((arg) => arg === "--message" || arg.startsWith("--message="))) return scheduleOthersFromCli(args);
  const usage = "usage: passe schedule '<command>' --waiting-on '<plain words>' [--every <span>] --message <file.md> — one shell command, quoted, that exits 0 once the work can go on; what it waits for, in plain words, for the line; how often to check it, 30m, 2h or 1d (every minute when left out; the first check runs at once); and the note for the next session.";
  const { rest: unflagged, message } = splitMessage(args, usage);
  const { rest: unwaited, value: waitingOn } = splitFlag(unflagged, "waiting-on", usage);
  const { rest, value: every } = splitFlag(unwaited, "every", usage);
  if (waitingOn === undefined || rest.length !== 1 || !rest[0].trim()) throw new Error(usage);
  return report(scheduleCaller(caller(), rest[0], waitingOn, message, every === undefined ? undefined : everyOf(every)));
}

async function scheduleOthersFromCli(args: string[]): Promise<number> {
  const flags = new Map<string, string>();
  const targets: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    const flag = /^--(at|until|waiting-on|every|when)(?:=(.*))?$/s.exec(token);
    if (!flag) {
      if (token.startsWith("-")) throw new Error(scheduleOthersUsage);
      targets.push(token);
      continue;
    }
    const value = flag[2] ?? args[++i];
    if (!value?.trim() || flags.has(flag[1]!)) throw new Error(scheduleOthersUsage);
    flags.set(flag[1]!, value.trim());
  }
  const at = flags.get("at"), until = flags.get("until"), waitingOn = flags.get("waiting-on"), every = flags.get("every"), words = flags.get("when");
  if (!targets.length || [at, until, words].filter((one) => one !== undefined).length !== 1 || (until === undefined) !== (waitingOn === undefined)) throw new Error(scheduleOthersUsage);
  if (every !== undefined && until === undefined) throw new Error(`--every goes with --until only.\n${scheduleOthersUsage}`);
  let asked: Asked;
  if (at !== undefined) {
    const time = parseWhen(at, Date.now());
    if (time === undefined) throw new Error(`"${at}" is not a time to come. Write 30m, 2h, 1d, 14:30, thu 09:00 or 2026-11-26 09:00.`);
    asked = { at: time };
  } else asked = until !== undefined ? { command: until, waitingOn: waitingOn!, ...(every === undefined ? {} : { everyMs: everyOf(every) }) } : { words: words! };
  const results = await scheduleOthers(targets, asked);
  for (const one of results) one.ok ? console.log(`passe: ${one.note}`) : console.error(`passe: ${one.why}`);
  return results.every((one) => one.ok) ? 0 : 1;
}

function everyOf(text: string): number {
  const everyMs = parseEvery(text);
  if (everyMs === undefined) throw new Error(`"${text}" is not a check cadence. Write ${everyFormats}.`);
  return everyMs;
}

function splitFlag(args: string[], name: string, usage: string): { rest: string[]; value?: string } {
  const rest: string[] = [];
  let value: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token === `--${name}` || token.startsWith(`--${name}=`)) {
      const given = token === `--${name}` ? args[++i] : token.slice(`--${name}=`.length);
      if (!given?.trim() || value !== undefined) throw new Error(usage);
      value = given.trim();
    } else rest.push(token);
  }
  return value === undefined ? { rest } : { rest, value };
}

async function sendFromCli(args: string[]): Promise<number> {
  const { target, message } = parseSend(args);
  let from: Session | undefined;
  try { from = caller(); } catch {}
  return report(await sendTo(target, framed(message, from), scan(), liveTransport(() => scan(), transcriptOf)));
}

async function parkFromCli(args: string[]): Promise<number> {
  if (args.some((arg) => arg === "--message" || arg.startsWith("--message="))) return report(parkCaller(caller(), messageOnly("park", args)));
  if (args.length !== 1 || args[0]!.startsWith("-")) throw new Error(parkOtherUsage);
  return report(await parkOther(args[0]!));
}

function report(done: { ok: true; note: string } | { ok: false; why: string }): number {
  if (!done.ok) throw new Error(done.why);
  console.log(`passe: ${done.note}`);
  return 0;
}

export function splitMessage(args: string[], usage: string): { rest: string[]; message: string } {
  const rest: string[] = [];
  let file: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === "--message" || token.startsWith("--message=")) {
      const value = token === "--message" ? args[++i] : token.slice("--message=".length);
      if (!value || file !== undefined) throw new Error(usage);
      file = value;
    } else rest.push(token);
  }
  if (file === undefined) throw new Error(usage);
  return { rest, message: readMessage(file) };
}

function nextPhase(args: string[], usage: string): string | undefined {
  if (!args.length) return undefined;
  const [token, value] = args;
  if (token.startsWith("--next=") && args.length === 1 && token.length > "--next=".length) return token.slice("--next=".length);
  if (token === "--next" && args.length === 2 && value && !value.startsWith("-")) return value;
  throw new Error(usage);
}

function messageOnly(command: string, args: string[]): string {
  const usage = `usage: passe ${command} --message <file.md> — the note for whoever opens this work next.`;
  const { rest, message } = splitMessage(args, usage);
  if (rest.length) throw new Error(usage);
  return message;
}

export function readMessage(file: string): string {
  const message = readFileSync(resolve(file), "utf8");
  if (!message.trim()) throw new Error(`${file} is empty; say where you stopped and what comes next.`);
  return message;
}

export const taskDoneUsage = "usage: passe task done --message <file.md> — a markdown file that says why the task is done.";

export function taskDoneMessage(args: string[]): string {
  if (args[0] !== "done") throw new Error(taskDoneUsage);
  const rest = args.slice(1);
  let file: string | undefined;
  if (rest.length === 1 && rest[0]!.startsWith("--message=")) {
    file = rest[0]!.slice("--message=".length);
  } else if (rest.length === 2 && rest[0] === "--message") {
    file = rest[1];
  } else if (rest.length === 1 && !rest[0]!.startsWith("-")) {
    file = rest[0];
  }
  if (!file?.trim() || file.startsWith("-")) throw new Error(taskDoneUsage);
  const message = readFileSync(resolve(file), "utf8");
  if (!message.trim()) throw new Error(`${file} is empty; say why the task is done.`);
  return message;
}

async function taskDoneFromCli(args: string[]): Promise<number> {
  return ask("done", taskDoneMessage(args));
}

export function askCwd(cwd: string, file: string): string {
  if (existsSync(cwd)) return cwd;
  const parent = dirname(file);
  if (existsSync(parent)) return parent;
  return homedir();
}

export function askOwner(kind: AskKind, session: Session): Session {
  if (kind !== "done") return session;
  return session.recordId ? session : { ...session, recordId: ensureRecord(session).id };
}

async function ask(
  kind: AskKind,
  message: string,
  data?: unknown,
  asker?: Pick<Session, "sessionId" | "cwd">,
  declinedText?: string,
): Promise<number> {
  const source = asker ?? askOwner(kind, caller());
  const bin = relayBin();
  if ("why" in bin) throw new Error(bin.why);
  const file = writeAsk(kind, source, message, new Date(), data);
  return new Promise((done, fail) => {
    const child = spawn(bin.path, [file], { cwd: askCwd(source.cwd, file), stdio: ["inherit", "pipe", "inherit"], env: { ...process.env, PATH: relayPath() } });
    let said = "";
    child.stdout!.setEncoding("utf8").on("data", (chunk: string) => { said += chunk; });
    child.once("error", (e) => fail(new Error(`\`${bin.path} ${file}\` would not start: ${e.message}`)));
    child.once("close", async (code, signal) => {
      const result = await awaitResult(file);
      if (result) {
        takeDeclined(file);
        takeReply(file);
        process.stdout.write(`passe: ${result.ok ? result.note : result.why}\n`);
        return done(result.ok ? 0 : 1);
      }
      const reply = takeReply(file);
      if (reply !== undefined) {
        takeDeclined(file);
        process.stdout.write(reply);
        return done(0);
      }
      process.stdout.write(reportAnswer(said, takeDeclined(file), declinedText));
      done(code ?? (signal ? 1 : 0));
    });
  });
}
