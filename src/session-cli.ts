import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { type AskKind, awaitResult, reportAnswer, takeDeclined, takeReply, writeAsk } from "./ask.ts";
import { showWhileQueueing } from "./card-queue.ts";
import { archiveCaller } from "./archive.ts";
import { saveMessage } from "./continuation.ts";
import { moveTo } from "./move.ts";
import { parkCaller } from "./parking.ts";
import { parkOther, parkOtherUsage, unparkNamed, unparkUsage } from "./park-cli.ts";
import { harnessOf, modelOf, pickOf, taskAgentOf } from "./agent.ts";
import { readProcesses, scan, stale, type Session } from "./line.ts";
import { sourcesIn } from "./inbox-sources.ts";
import { beginTask, inboxFromCli } from "./inbox-cli.ts";
import { endPhase, handoffSession, openSession, retryFirstLaunch, retryWorkflow, startSession, transcriptOf } from "./lifecycle.ts";
import { pickFlags } from "./models.ts";
import { open as logFor, taskAt } from "./log.ts";
import { requestRestart } from "./restart-request.ts";
import { expoEndAsk, expoFeedbackGuide, expoIdentity, recordExpoFeedback, saveExpoReason, readExpo, type Expo } from "./expo.ts";
import { passEnv } from "./pass-env.ts";
import { roundDir, roundIdOf, taskHome } from "./paths.ts";
import { runPluginCli } from "./plugin-install.ts";
import { cliCommandIn, workflowsIn, type PluginAskOptions, type Plugins } from "./plugins.ts";
import { waitingCliIn } from "./waiting-load.ts";
import { usePlugins } from "./process-plugins.ts";
import { byFile, harnesses } from "./harness-plugins.ts";
import { requireProfile } from "./harness-models.ts";
import { defaultHarness } from "./models.ts";
import { conversationFile } from "./conversation.ts";
import { requestCard } from "./card-server.ts";
import { cardLine, cardsOf } from "./card-wake.ts";
import { openCard } from "./card-document.ts";
import { errorsFromCli } from "./errors-cli.ts";
import { sessionsFromCli } from "./sessions-cli.ts";
import { framed, liveTransport, parseSend, parseTarget, senderName, sendTo } from "./send-cli.ts";
import { recordingCheckout } from "./retry-routing.ts";
import { createRoutedWorktree, requireWorktree } from "./worktree.ts";
import { taskOf } from "./about.ts";
import { onMachine, runWords } from "./machine.ts";
import { ensureRecord } from "./record-steps.ts";
import { harnessOfRecord } from "./session-record.ts";
import { hostAddress, isHost } from "./session-host.ts";
import type { RestartAsk, WorkflowCommands } from "./plugin-api.ts";
import { workflowsApi } from "./workflow-services.ts";
import { workflowChoices, workflowsInUse } from "./workflows-use.ts";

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

export async function runSessionCli(args: string[], plugins?: Plugins): Promise<number> {
  let round: string | undefined;
  try {
    const starting = usePlugins(plugins);
    const loaded = starting instanceof Promise ? await starting : starting;
    const pluginApi = {
      taskHome: taskHome(),
      caller() {
        const session = caller();
        return { ...session, taskId: session.taskId ?? taskAt(session.cwd) };
      },
      commandIn(cwd: string, argv: string[]) {
        const guest = onMachine(cwd);
        return guest ? { cwd: "/", argv: runWords(guest.machine, argv, { cwd: guest.inside }) } : { cwd, argv };
      },
      ask: (options: PluginAskOptions) => ask(options.kind, options.message, options.data, undefined, options.declinedText ?? "not done",
        loaded.plugins.some(p => p.askCard?.kind === options.kind && p.askCard.wakeOnAnswer === true), options.showWhileQueueing),
      workflows: workflowCommands,
      restart: (asked: RestartAsk) => requestRestart(caller(), asked),
    };
    if (args[0] === "schedule") {
      const found = waitingCliIn(loaded, "schedule");
      if (!found.ok) throw new Error(found.why);
      return await found.cli.run(args.slice(1), pluginApi);
    }
    if (args[0] === "park") return await parkFromCli(args.slice(1));
    if (args[0] === "unpark") return await unparkFromCli(args.slice(1));
    if (args[0] === "card") {
      if (args.length !== 2 || args[1] !== "status") throw new Error("usage: passe card status — this session's cards and their state.");
      const mine = cardsOf(caller());
      console.log(mine.length ? mine.map(cardLine).join("\n") : "passe: this session has no cards that outlive it.");
      return 0;
    }
    if (args[0] === "send") return await sendFromCli(args.slice(1));
    if (args[0] === "archive") return report(archiveCaller(caller(), messageOnly("archive", args.slice(1))));
    if (args[0] === "done") throw new Error("done is no longer a command; use passe task done --message <file.md>.");
    if (args[0] === "task" && args[1] === "retry") {
      if (args.length !== 3) throw new Error("usage: passe task retry <task id> — retry an interrupted first launch.");
      return report(await retryFirstLaunch(args[2]!));
    }
    if (args[0] === "task") return await taskDoneFromCli(args.slice(1));
    if (args[0] === "plugin") return await runPluginCli(args.slice(1));
    if (args[0] === "inbox") {
      const sources = args[1] === "start" ? sourcesIn(loaded) : [];
      const workflows = args[1] === "start" ? workflowChoices(workflowsIn(loaded), workflowsApi()) : [];
      return inboxFromCli(args.slice(1), undefined, undefined, (text, take) => beginTask(text, take, workflows), sources);
    }
    if (args[0] === "errors") return errorsFromCli(args.slice(1), taskHome(), () => {
      const session = caller();
      return { sessionId: session.sessionId, worktree: session.named ?? session.worktree, taskId: session.taskId ?? taskAt(session.cwd) };
    });
    if (args[0] === "sessions") return sessionsFromCli(args.slice(1));
    if (args[0] === "expo") return await expoDoneFromCli(args.slice(1));
    if (args[0] && !["handoff", "move", "open", "start"].includes(args[0])) {
      const found = cliCommandIn(loaded, args[0]);
      if (!found.ok) throw new Error(found.why);
      return await found.cli.run(args.slice(1), pluginApi);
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
      const cwd = (agent: string) => recordingCheckout(dir, () => createRoutedWorktree(options.repo!, options.create!, agent));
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

const workflowCommands: WorkflowCommands = {
  async endPhase(message, next) {
    const source = caller();
    const ownPaneMayClose = outliveOwnPane();
    return endPhase(source, message, next).finally(ownPaneMayClose);
  },
  async retryTask(id) {
    const round = roundDir(id);
    if (!existsSync(join(round, "worktree")) && workflowsInUse()?.workflows.definition(round)) return retryFirstLaunch(id);
    return retryWorkflow(round);
  },
};

function outliveOwnPane(): () => void {
  const ignore = () => {};
  const signals = ["SIGHUP", "SIGTERM"] as const;
  for (const signal of signals) process.on(signal, ignore);
  for (const stream of [process.stdout, process.stderr]) stream.on("error", ignore);
  return () => { for (const signal of signals) process.off(signal, ignore); };
}

export function splitFlag(args: string[], name: string, usage: string): { rest: string[]; value?: string } {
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

function sender(): Session | undefined {
  try { return caller(); } catch { return undefined; }
}

async function unparkFromCli(args: string[]): Promise<number> {
  const { target, message } = parseTarget(args, unparkUsage);
  if (message === undefined) return report(await unparkNamed(target));
  const from = sender();
  return report(await unparkNamed(target, { text: message, ...(from ? { from: senderName(from) } : {}) }));
}

async function sendFromCli(args: string[]): Promise<number> {
  const { target, message } = parseSend(args);
  const from = sender();
  return report(await sendTo(target, framed(message, from), scan(), liveTransport(() => scan(), transcriptOf)));
}

async function parkFromCli(args: string[]): Promise<number> {
  if (args.some((arg) => arg === "--message" || arg.startsWith("--message="))) return report(parkCaller(caller(), messageOnly("park", args)));
  if (args.length !== 1 || args[0]!.startsWith("-")) throw new Error(parkOtherUsage);
  return report(await parkOther(args[0]!));
}

export function report(done: { ok: true; note: string } | { ok: false; why: string }): number {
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
  persistent = false,
  shownWhileQueueing = false,
): Promise<number> {
  const source = asker ?? askOwner(kind, caller());
  const file = writeAsk(kind, source, message, new Date(), data);
  if (shownWhileQueueing) showWhileQueueing(file);
  const cwd = askCwd(source.cwd, file);
  if (persistent) return requestCard({ file, cwd, declinedText });
  const card = await openCard(file, cwd, taskOf(cwd), process.env.PASSE_SESSION);
  const stop = () => {
    card.close();
    process.stdout.write("passe: the card was closed without an answer.\n");
    process.exit(1);
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  let answer: string;
  try {
    answer = await card.answer;
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    card.close();
  }
  const result = await awaitResult(file);
  const reply = takeReply(file);
  const declined = takeDeclined(file);
  if (result) {
    process.stdout.write(`passe: ${result.ok ? result.note : result.why}\n`);
    return result.ok ? 0 : 1;
  }
  process.stdout.write(reply ?? reportAnswer(answer, declined, declinedText));
  return 0;
}
