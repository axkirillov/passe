import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { conversationFile, conversationTail } from "./conversation.ts";
import type { Agent } from "./agent.ts";
import { defaultModelId, legacyExpo, modelFor, pinnedOf, type ExpoPick as ModelsExpoPick, type Pinned } from "./models.ts";
import type { ExpoPick, ExpoPlan, ExpoPlugin, ExpoTask } from "./expo-api.ts";
import { loadExpo } from "./expo-plugins.ts";
import { expoPrompt as bundledExpoPrompt, routingFile as bundledRoutingFile } from "../plugins/expo/expo.ts";
import { backendOf, chosen, multiplexer, sessionOf } from "./multiplexer.ts";
import { roundDir, roundIdOf, roundIds, searchPath, taskHome } from "./paths.ts";
import { briefSessions } from "./sessions-cli.ts";
import { journalLastWords } from "./journal.ts";
import { dropScratchTree, isScratchExpoTree, scratchExpoName } from "./worktree.ts";
import type { Identity } from "./workflow-run.ts";
import { unsettingSessionMarkers } from "./session-markers.ts";
import { adapterFor } from "./multiplexer-plugins.ts";
import { inspectHost, isHost, launchHost, newHostAddress, stopHost, type HostState } from "./session-host.ts";
import { recordFailed, recordLaunch, recordProcess } from "./launch-record.ts";
import { recordDir, type SessionRecord } from "./session-record.ts";
import { readStateText } from "./state-file.ts";
import { byFile, harnessFor, harnesses, launchHarness, legacyAgent } from "./harness-plugins.ts";

export const expoLimit = 5 * 60_000;
export const failedStartGrace = 2 * 60_000;

export type Expo = { pid: number; sessionId: string; started: number; cwd: string; agent: Agent; address?: string };
export type ExpoCandidate = Expo & { dir: string };
export type ObservedExpo = ExpoCandidate & { hostPhase: HostState["phase"] | null };
export type Spawned = { pid: number };
export type Spawn = (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; log: string }) => Spawned;
export type OpenedPane = Spawned & { address: string };
export type OpenPane = (name: string, command: string[], options: { cwd: string; env: Record<string, string> }) => OpenedPane;
export type MakeTree = (round: string, folder: string) => string;

export function sharedExpoFolder(_round: string, folder: string): string {
  mkdirSync(folder, { recursive: true });
  return folder;
}

function expoFoldersFile(): string {
  return join(taskHome(), "expo-folders");
}

let folders: { stamp: number | undefined; list: string[] } | undefined;

export function expoFolders(): string[] {
  const file = expoFoldersFile();
  const stamp = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  if (!folders || folders.stamp !== stamp) folders = { stamp, list: (readText(file) ?? "").split("\n").filter(Boolean) };
  return folders.list;
}

function rememberExpoFolder(folder: string): void {
  if (expoFolders().includes(folder)) return;
  appendFileSync(expoFoldersFile(), folder + "\n");
}

export function isExpoCwd(cwd: string): boolean {
  return isScratchExpoTree(cwd) || cwd === oldExpoCwd() || expoFolders().includes(cwd);
}

export function oldExpoCwd(): string {
  return join(homedir(), "development", "repos");
}

export function withoutTmux(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { TMUX: _tmux, TMUX_PANE: _pane, ...rest } = env;
  return rest;
}

export function routingFile(): string {
  return bundledRoutingFile(taskHome());
}

function readText(file: string): string | undefined {
  try { return readFileSync(file, "utf8").trim() || undefined; } catch { return undefined; }
}

function isWorkflowOnly(dir: string): boolean {
  const meta = readText(join(dir, "meta.json"));
  return !!meta && JSON.parse(meta)?.workflowOnly === true;
}

export const expoFeedbackGuide = [
  'If the user replies "not yet", route the task with passe start. Also route any request for work or changes. Never perform the work yourself.',
  'If they ask a question and no work is needed, answer in a new card by calling passe expo done --reason "<answer and reason>" again.',
  "A terminal answer cannot finish routing.",
].join(" ");

export function passeCommands(workflowOnly = false): string[] {
  return ["passe sessions", "passe start", ...(workflowOnly ? [] : ["passe expo done"])];
}

function expoTask(dir: string, sessions: readonly string[]): ExpoTask {
  return { dir, request: readText(join(dir, "accepted.md")) ?? "", workflowOnly: isWorkflowOnly(dir), workflowFile: join(dir, "workflow.yaml"), sessions };
}

export function expoPrompt(dir: string, sessions: readonly string[] = []): string {
  return bundledExpoPrompt(expoTask(dir, sessions), { taskHome: taskHome(), doneCardGuide: expoFeedbackGuide });
}

function fallbackPick(): ExpoPick {
  const legacy = legacyExpo();
  if (legacy) return legacy;
  const { agent, spec, efforts } = modelFor(defaultModelId());
  return { agent, spec, effort: efforts[0]!, interactive: true };
}

export function checkedPlan(plan: ExpoPlan): ExpoPlan & ModelsExpoPick {
  if (!plan || typeof plan !== "object") throw new Error("The expo plugin returned no plan.");
  const pinned = pinnedOf({ agent: plan.agent, spec: plan.spec, effort: plan.effort }, "expo");
  if (typeof plan.interactive !== "boolean") throw new Error("The expo plugin's interactive must be true or false.");
  if (typeof plan.folder !== "string" || !isAbsolute(plan.folder)) throw new Error("The expo plugin's folder must be an absolute path.");
  if (typeof plan.prompt !== "string" || !plan.prompt.trim()) throw new Error("The expo plugin returned no prompt.");
  if (!Array.isArray(plan.commands) || plan.commands.some((one) => typeof one !== "string" || !one.trim() || /[\n\r]/.test(one))) throw new Error("The expo plugin's commands must be one-line strings.");
  return { ...plan, ...pinned };
}

export type ListSessions = () => string[];

function knownSessions(): string[] {
  try { return briefSessions(); } catch { return []; }
}

export function startExpo(dir: string, launch: Spawn = detached, open: OpenPane = inMultiplexer, makeTree: MakeTree = sharedExpoFolder, listSessions: ListSessions = knownSessions, plugin: () => ExpoPlugin = () => loadExpo().plugin): Expo {
  const task = expoTask(dir, listSessions());
  const plan = checkedPlan(plugin().plan(task, { taskHome: taskHome(), fallback: fallbackPick(), passeCommands: passeCommands(task.workflowOnly), doneCardGuide: expoFeedbackGuide }));
  const tree = makeTree(roundIdOf(dir), plan.folder);
  rememberExpoFolder(tree);
  const started = launchExpo(plan, [...passeCommands(task.workflowOnly), ...plan.commands], plan.prompt, {
    name: scratchExpoName(roundIdOf(dir)), tree, env: { PASSE_TASK_ROUND: dir }, log: join(dir, "expo.log"), launch, open,
  });
  writeFileSync(join(dir, "expo.json"), JSON.stringify(started) + "\n");
  return started;
}

function launchExpo(pick: ModelsExpoPick, commands: readonly string[], prompt: string, o: {
  name: string; tree: string; env: Record<string, string>; log: string; launch: Spawn; open: OpenPane;
}): Expo {
  const sessionId = randomUUID();
  const plugin = harnessFor(pick.agent);
  const flags = ["--model", pick.spec, plugin.model.effortFlag, pick.effort];
  const backend = pick.interactive && o.open === inMultiplexer ? chosen() : undefined;
  const address = backend && adapterFor(backend).kind === "run" ? newHostAddress(o.tree, backend) : undefined;
  const record = recordLaunch({ agent: pick.agent, cwd: o.tree, harnessId: sessionId, flags, address });
  if (address && !record) throw new Error("Could not save the expo run UUID before launch.");
  const env = { ...o.env, ...(record ? { PASSE_SESSION: record.id, PASSE_SESSION_DIR: recordDir(record.id), RELAY_SESSION: record.id } : {}) };
  return launchAgent({
    agent: pick.agent, pick, prompt,
    commands, sessionId, interactive: pick.interactive, name: o.name, tree: o.tree, record, env,
    log: o.log, launch: o.launch, open: address ? (_name, argv, { cwd, env }) => ({ address, pid: launchHost(address, cwd, argv, env).pid! }) : o.open,
  });
}

function launchAgent(o: {
  pick: Pinned; prompt: string;
  agent: Agent; commands: readonly string[]; sessionId: string; interactive: boolean; name: string; tree: string; env: Record<string, string>; log: string; launch: Spawn; open: OpenPane;
  record: SessionRecord | undefined;
}): Expo {
  const plugin = harnessFor(o.agent);
  try { plugin.trust?.(o.tree, true); } catch {}
  const { record } = o;
  let launched = false;
  try {
    const spec = launchHarness(o.agent, {
      role: "expo", model: o.pick.spec, effort: o.pick.effort, flags: [], commands: o.commands, record: record?.id,
      sessionId: o.sessionId, interactive: o.interactive, message: o.prompt,
    });
    const [command, ...args] = spec.argv;
    const env = { ...o.env, ...spec.env };
    launched = true;
    if (o.interactive) {
      const { pid, address } = o.open(o.name, [command!, ...args], { cwd: o.tree, env: { PATH: searchPath(), ...env } });
      recordProcess(record, pid, address);
      return { pid, sessionId: o.sessionId, started: Date.now(), cwd: o.tree, agent: o.agent, address };
    }
    const base = withoutTmux(plugin.env?.(process.env) ?? process.env);
    const { pid } = o.launch(command!, args, { cwd: o.tree, env: { ...base, PATH: searchPath(), ...env }, log: o.log });
    recordProcess(record, pid);
    return { pid, sessionId: o.sessionId, started: Date.now(), cwd: o.tree, agent: o.agent };
  } catch (e) {
    if (!launched || !isHost(record?.run.pane)) {
      recordFailed(record, e instanceof Error ? e.message : String(e));
      try { dropScratchTree(o.tree); } catch {}
    }
    throw e;
  }
}

export function expoTranscript(found: Pick<Expo, "agent" | "sessionId" | "cwd">): string | undefined {
  return conversationFile(found.agent, found.sessionId, found.cwd);
}

function expoLastWords(found: Pick<Expo, "agent" | "sessionId" | "cwd">): string | undefined {
  const file = expoTranscript(found);
  if (!file) return undefined;
  try { return byFile(found.agent) ? journalLastWords(file) : conversationTail(found.agent, found.sessionId, found.cwd, file).lastWords; }
  catch { return undefined; }
}

export function endExpo(found: Pick<Expo, "cwd" | "address">): void {
  if (found.address) closeExpoPane(found.address);
  try { dropScratchTree(found.cwd); }
  catch (e) { process.stderr.write(`passe: the expo's worktree ${found.cwd} could not be removed: ${String(e)}\n`); }
}

const closedMark = "expo-closed";

export type Ending = Pick<Expo, "cwd" | "address"> & { dir?: string };

export function finishExpo(found: Ending): void {
  endExpo(found);
  if (found.dir) writeFileSync(join(found.dir, closedMark), "");
}

function inMultiplexer(name: string, command: string[], options: { cwd: string; env: Record<string, string> }): OpenedPane {
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error("the expo's session name is not safe.");
  const backend = chosen();
  const mux = multiplexer(backend);
  const kept = (["PASSE_SESSION", "PASSE_SESSION_DIR", "RELAY_SESSION"] as const).flatMap((name) => options.env[name] ? [`${name}=${options.env[name]}`] : []);
  const line = ["exec", ...unsettingSessionMarkers([...kept, ...command])].map(quote).join(" ");
  const address = mux.launch({ session: name, window: name, cwd: options.cwd, env: options.env, command: line, alongside: false, sized: false });
  const pid = mux.panePid(address);
  if (!pid) throw new Error(`${backend} did not say which process the expo is.`);
  return { pid, address };
}

function quote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function detached(command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; log: string }): Spawned {
  const log = openSync(options.log, "a");
  try {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, detached: true, stdio: ["ignore", log, log] });
    if (!child.pid) throw new Error(`${command} did not start.`);
    child.on("error", () => {});
    child.unref();
    return { pid: child.pid };
  } finally { closeSync(log); }
}

export function expoIdentity(found: Expo): Identity {
  return { pid: found.pid, sessionId: found.sessionId, cwd: found.cwd, agent: found.agent };
}

export function readExpo(dir: string): Expo | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(readStateText(join(dir, "expo.json"))); }
  catch { return undefined; }
  return expoOf(parsed);
}

export function expoOf(parsed: unknown): Expo | undefined {
  if (!parsed || typeof parsed !== "object") return undefined;
  const { pid, sessionId, started, cwd, agent, address = (parsed as Record<string, unknown>).tmux } = parsed as Record<string, unknown>;
  if (!(Number.isInteger(pid) && (pid as number) > 0 && typeof sessionId === "string" && sessionId && typeof started === "number")) return undefined;
  const found: Expo = { pid: pid as number, sessionId, started, cwd: typeof cwd === "string" && cwd ? cwd : oldExpoCwd(), agent: legacyAgent(agent) };
  return typeof address === "string" && address ? { ...found, address } : found;
}

export type ExpoRound = { dir: string; task: string; unrouted: boolean; routed: boolean; address?: string };

export function expoSessions(): Map<string, ExpoRound> {
  return new Map(roundIds().flatMap((name) => {
    const dir = roundDir(name);
    const found = readExpo(dir);
    return found ? [[found.sessionId, {
      dir,
      task: firstLine(saved(join(dir, "accepted.md"))) ?? name,
      unrouted: existsSync(join(dir, "failed.md")),
      routed: existsSync(join(dir, "worktree")),
      ...(found.address ? { address: found.address } : {}),
    }] as const] : [];
  }));
}

function firstLine(text: string | undefined): string | undefined {
  return text?.split("\n").map((line) => line.replace(/^#+\s*/, "").trim()).find(Boolean);
}

function pending(dir: string): ExpoCandidate | undefined {
  if (existsSync(join(dir, "worktree")) || existsSync(join(dir, "failed.md")) || existsSync(join(dir, "ended.md"))) return undefined;
  const found = readExpo(dir);
  return found ? { ...found, dir } : undefined;
}

export function expoEndAsk(accepted: string, reason: string): string {
  const quoted = accepted.trim().split("\n").map((line) => `> ${line}`.trimEnd());
  return ["# No session needed", "", "The expo read this task and thinks no session should take it.", "", "## Why", "", reason.trim(), "", "## The task", "", ...quoted, ""].join("\n");
}

export function saveExpoReason(dir: string, reason: string): void {
  if (isWorkflowOnly(dir)) throw new Error("The user requested a fresh workflow run. Route it with passe start.");
  rmSync(join(dir, "expo-feedback"), { force: true });
  writeFileSync(join(dir, "expo-reason"), reason.trim() + "\n");
}

export function recordExpoFeedback(dir: string, sessionId: string): boolean {
  if (pending(dir)?.sessionId !== sessionId) return false;
  writeFileSync(join(dir, "expo-feedback"), sessionId + "\n");
  return true;
}

export function awaitingExpoDecision(dir: string, sessionId: string): boolean {
  return saved(join(dir, "expo-feedback")) === sessionId && pending(dir)?.sessionId === sessionId &&
    !existsSync(join(dir, "handoff-failed"));
}

export function markEnded(dir: string): string {
  const reason = saved(join(dir, "expo-reason")) ?? "The expo gave no reason.";
  writeFileSync(join(dir, "ended.md"), ["# The expo ended the task", "", reason, "", "What you wrote is kept, in full, at:", "", `\`${join(dir, "accepted.md")}\``, ""].join("\n"));
  return reason;
}

export function routedExpos(names: readonly string[] = roundIds()): ExpoCandidate[] {
  return names.flatMap((name) => {
    const dir = roundDir(name);
    if (!existsSync(join(dir, "worktree")) || existsSync(join(dir, closedMark))) return [];
    const found = readExpo(dir);
    return found && (found.address || (isScratchExpoTree(found.cwd) && existsSync(found.cwd))) ? [{ ...found, dir }] : [];
  });
}

export function closeExpoPane(address: string): void {
  if (isHost(address)) {
    if (!stopHost(address)) throw new Error("The expo run has not confirmed exit.");
    return;
  }
  try { multiplexer(backendOf(address)).closeSession(sessionOf(address)); }
  catch {}
}

export function expoCandidates(names: readonly string[] = roundIds()): ObservedExpo[] {
  return names.flatMap((name) => {
    const found = pending(roundDir(name));
    if (!found) return [];
    const hostPhase = found.address && isHost(found.address) ? inspectHost(found.address).phase : null;
    return [{ ...found, hostPhase }];
  });
}

export type Verdict = "running" | "exited" | "overdue" | "failed";

export function verdict(
  candidate: ObservedExpo,
  alive: (pid: number) => boolean = running,
  now = Date.now(),
): Verdict {
  const current = pending(candidate.dir);
  if (!current || current.sessionId !== candidate.sessionId || current.address !== candidate.address || current.pid !== candidate.pid || current.started !== candidate.started) return "running";
  if (candidate.hostPhase === null) {
    if (!alive(candidate.pid)) return "exited";
  } else {
    if (candidate.hostPhase === "ended" || candidate.hostPhase === "launch-error") return "exited";
    if (candidate.hostPhase === "unknown-run" || candidate.hostPhase === "outcome-unknown") return "running";
  }
  if (candidate.address) return startFailedAt(candidate.dir) <= now - failedStartGrace ? "failed" : "running";
  return now - candidate.started >= expoLimit ? "overdue" : "running";
}

function startFailedAt(dir: string): number {
  try { return statSync(join(dir, "handoff-failed")).mtimeMs; }
  catch { return Infinity; }
}

export function running(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

export function stopExpo(candidate: Pick<Expo, "pid">): void {
  for (const target of [-candidate.pid, candidate.pid]) {
    try { process.kill(target, "SIGTERM"); return; } catch {}
  }
}

export function markUnrouted(dir: string, why: Exclude<Verdict, "running">): void {
  const error = saved(join(dir, "handoff-failed"));
  const log = tail(saved(join(dir, "expo.log"))) ?? lastSaid(dir);
  const apiError = lastApiError(dir);
  writeFileSync(join(dir, "failed.md"), [
    "# The task was never routed",
    "",
    ...(error
      ? ["The expo called `passe start`, and it failed:", "", "```", error, "```", "", "No session picked the work up."]
      : why === "overdue"
        ? [`The expo ran for ${expoLimit / 60_000} minutes without calling \`passe start\`, so passe`,
          "stopped it. No worktree was created and no session picked the work up."]
        : ["The expo read the task and then ended without calling `passe start`, so no",
          "worktree was created and no session picked the work up."]),
    ...(apiError ? ["", `Its last call to the ${apiError.label} API failed:`, "", "```", apiError.error, "```"] : []),
    ...(log ? ["", "Its last output:", "", "```", log, "```"] : []),
    "",
    "What you wrote is kept, in full, at:",
    "",
    `\`${join(dir, "accepted.md")}\``,
    "",
  ].join("\n"));
}

function lastSaid(dir: string): string | undefined {
  const found = readExpo(dir);
  return found?.address ? expoLastWords(found) : undefined;
}

function lastApiError(dir: string) {
  const found = readExpo(dir);
  if (!found) return;
  const plugin = harnesses().get(found.agent);
  if (!plugin?.apiError) return;
  const file = expoTranscript(found);
  const text = file && saved(file);
  const error = text && plugin.apiError(text);
  return error ? { label: plugin.model.label, error } : undefined;
}

function saved(file: string): string | undefined {
  try { return readStateText(file).trim() || undefined; }
  catch { return undefined; }
}

function tail(text: string | undefined, lines = 20): string | undefined {
  return text?.split("\n").slice(-lines).join("\n");
}
