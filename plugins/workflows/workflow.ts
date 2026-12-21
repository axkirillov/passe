import { host } from "./host.ts";
import type { Agent, TaskAgent, Condition } from "passe/plugin-api";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";


export type Phase = { name: string; agent: TaskAgent; model: string; effort: string; instruction: string };
export type Workflow = { name: string; file: string; phases: Phase[]; suggestWhen?: Condition };
export type Settings = { keepsHistory: boolean; suggestWhen?: Condition; requires?: Condition };
export type Snapshot = Workflow & { text: string; settings: Settings };
export type Entry = { name: string; file: string; phases?: Phase[]; suggestWhen?: Condition; why?: string };
export type Parsed = { phases: Phase[]; settings: Settings; usesAliases?: true } | { why: string };
export type Saved = { ok: true; workflow: Workflow } | { ok: false; why: string };
export type Renamed = { ok: true; file: string } | { ok: false; why: string };

const explicitKeys = ["agent", "model", "effort"] as const;
const keys = ["name", ...explicitKeys, "instruction", "alias"] as const;
const flagKeys = ["keepsHistory"] as const;
const conditionKeys = ["suggestWhen", "requires"] as const;
const settingKeys = [...flagKeys, ...conditionKeys] as const;
const retiredKeys = ["requiresTicket"];
export const noSettings: Settings = { keepsHistory: false };
const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export type Problem = { text: string; line?: number };
type Read = { problems: Problem[]; malformed?: true; phases: Phase[]; settings: Settings; usesAliases: boolean };

export function parse(text: string, stored = false): Parsed {
  const read = readWorkflow(text, stored);
  const [first] = read.problems;
  if (first) return { why: read.malformed || first.line === undefined ? first.text : `line ${first.line}: ${first.text}` };
  return read.usesAliases ? { phases: read.phases, settings: read.settings, usesAliases: true } : { phases: read.phases, settings: read.settings };
}

export function problems(text: string): Problem[] {
  return readWorkflow(text, false).problems;
}

function readWorkflow(text: string, stored: boolean): Read {
  const doc = host.yaml(text);
  const read: Read = { problems: [], phases: [], settings: { ...noSettings }, usesAliases: false };
  const problem = (why: string, path: (string | number)[] = []) => {
    read.problems.push({ text: why, line: doc.line(path) });
  };
  const malformed = [...doc.errors, ...doc.warnings];
  if (malformed.length) {
    read.malformed = true;
    read.problems = malformed.map((e) => e.line === undefined ? { text: e.message } : { text: e.message, line: e.line });
    return read;
  }
  let value: unknown;
  try { value = doc.value(); }
  catch (e) { problem(message(e)); return read; }
  if (!record(value)) { problem("a workflow is a mapping with a phases list."); return read; }
  for (const stray of Object.keys(value).filter((k) => k !== "phases" && !settingKeys.includes(k as typeof settingKeys[number]) && !(stored && retiredKeys.includes(k)))) {
    problem(`unknown workflow key: ${stray}. A workflow has phases, and may have ${settingKeys.join(", ")}.`, [stray]);
  }
  for (const key of flagKeys) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== "boolean") problem(`${key} must be true or false.`, [key]);
    else read.settings[key] = value[key];
  }
  for (const key of conditionKeys) {
    if (value[key] === undefined) continue;
    const wrong = host.conditionProblem(value[key]);
    if (wrong) problem(`${key} ${wrong.why}`, wrong.key ? [key, wrong.key] : [key]);
    else read.settings[key] = value[key] as Condition;
  }
  if (!Array.isArray(value.phases) || !value.phases.length) { problem("phases must be a nonempty list.", ["phases"]); return read; }
  const names = new Set<string>();
  for (const [i, phase] of value.phases.entries()) readPhase(phase, ["phases", i], i, names, stored, read, problem);
  return read;
}

function readPhase(phase: unknown, path: (string | number)[], i: number, names: Set<string>, stored: boolean, read: Read, problem: (why: string, path?: (string | number)[]) => void) {
  if (!record(phase)) return problem(`phase ${i + 1} must be a mapping.`, path);
  const before = read.problems.length;
  for (const unknown of Object.keys(phase).filter((k) => !keys.includes(k as typeof keys[number]))) problem(`unknown phase key: ${unknown}.`, [...path, unknown]);
  const { name, instruction } = phase;
  if (typeof name !== "string" || !name.trim()) problem(`phase ${i + 1} requires name.`, path);
  else if (!identifier.test(name) || names.has(name)) problem("phase names must be unique letters, digits, dashes or underscores.", [...path, "name"]);
  else names.add(name);
  if (typeof instruction !== "string" || !instruction.trim()) problem(`phase ${i + 1} requires instruction.`, path);
  const pick = phaseModel(phase, path, i, stored, problem);
  if (!pick || read.problems.length > before) return;
  read.phases.push({ name: name as string, instruction: instruction as string, ...pick });
  if ("alias" in phase) read.usesAliases = true;
}

function phaseModel(phase: Record<string, unknown>, path: (string | number)[], i: number, stored: boolean, problem: (why: string, path?: (string | number)[]) => void): Pick<Phase, "agent" | "model" | "effort"> | undefined {
  if ("alias" in phase) {
    if (explicitKeys.some((key) => key in phase)) return void problem("use alias or agent, model and effort, not both.", [...path, "alias"]);
    if (typeof phase.alias !== "string" || !phase.alias.trim()) return void problem("alias must be a model alias name.", [...path, "alias"]);
    const pick = host.modelAlias(phase.alias);
    if (!pick) return void problem(`unknown model alias ${JSON.stringify(phase.alias)}. ${knownAliases()}Name it in the aliases plugin (or another plugin that provides namedPicks), or use agent, model and effort.`, [...path, "alias"]);
    const model = host.modelFor(pick.model);
    return { agent: model.agent, model: model.spec, effort: pick.effort };
  }
  const missing = explicitKeys.find((key) => typeof phase[key] !== "string" || !(phase[key] as string).trim());
  if (missing) return void problem(`phase ${i + 1} requires ${missing}.`, path);
  const p = phase as Pick<Phase, "agent" | "model" | "effort">;
  if (stored) {
    if (!/^[a-z][a-z0-9_-]*$/.test(p.agent)) return void problem("invalid saved agent.", [...path, "agent"]);
    return { agent: p.agent, model: p.model, effort: p.effort };
  }
  const harness = host.harnessOf(p.agent);
  const plugin = host.profile(harness);
  if (!plugin) return void problem("agent must name an installed harness or a catalog model.", [...path, "agent"]);
  if (!new RegExp(plugin.pattern).test(p.model)) return void problem(`model must be explicit for ${harness}.`, [...path, "model"]);
  if (!plugin.efforts.includes(p.effort)) return void problem(`effort for ${harness} must be ${plugin.efforts.join(", ")}.`, [...path, "effort"]);
  return { agent: p.agent, model: p.model, effort: p.effort };
}

function knownAliases(): string {
  const names = host.modelAliases();
  return names.length ? `Aliases: ${names.join(", ")}. ` : "";
}

export function blank(): string {
  const entry = host.catalog() ? host.modelFor(host.defaultModelId()) : undefined;
  const agent = entry?.agent ?? "harness";
  const model = entry && (host.profile(agent)?.aliases?.[entry.spec] ?? entry.spec);
  return `phases:
  - name: work
    agent: ${agent}
    model: ${model ?? "model"}
    effort: ${entry?.efforts[0] ?? "medium"}
    instruction: >-
      Say what this phase does and when it is complete.
`;
}

export function entries(dir = host.workflowsDir()): Entry[] {
  const files = yamls(dir);
  return files.map((f) => {
    const file = join(dir, f);
    const name = nameOf(f);
    if (!identifier.test(name)) return { name, file, why: "workflow names must be letters, digits, dashes or underscores." };
    if (files.filter((other) => nameOf(other) === name).length > 1) return { name, file, why: `duplicate workflow name: ${name}.` };
    try {
      const parsed = parse(readFileSync(file, "utf8"));
      if ("why" in parsed) return { name, file, why: parsed.why };
      return parsed.settings.suggestWhen ? { name, file, phases: parsed.phases, suggestWhen: parsed.settings.suggestWhen } : { name, file, phases: parsed.phases };
    } catch (e) { return { name, file, why: message(e) }; }
  });
}

export function list(dir = host.workflowsDir()): Workflow[] {
  return entries(dir).flatMap(({ why, phases, ...rest }) => phases && !why ? [{ ...rest, phases }] : []);
}

export function snapshot(name: unknown, dir = host.workflowsDir()): Snapshot {
  if (typeof name !== "string") throw new Error("no workflow was named.");
  const file = pathOf(name, dir);
  const text = readFileSync(file, "utf8");
  const parsed = parse(text);
  if ("why" in parsed) throw new Error(parsed.why);
  return { name, file, text: parsed.usesAliases ? host.stringify({ ...parsed.settings, phases: parsed.phases }) : text, phases: parsed.phases, settings: parsed.settings };
}

export function find(name: unknown, dir = host.workflowsDir()): Workflow | undefined {
  try { return snapshot(name, dir); } catch { return undefined; }
}

export function settingsOf(name: unknown, dir = host.workflowsDir()): Settings {
  try { return snapshot(name, dir).settings; } catch { return noSettings; }
}

export function text(name: string, dir = host.workflowsDir()): { text: string } | { why: string } {
  try { return { text: readFileSync(pathOf(name, dir), "utf8") }; }
  catch (e) { return { why: message(e) }; }
}

function historyDir(name: string, dir: string): string {
  if (!identifier.test(name)) throw new Error("Invalid workflow name.");
  return join(dir, ".history", name);
}

export function revisions(name: string, dir = host.workflowsDir()): number[] {
  try {
    return readdirSync(historyDir(name, dir), { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^\d{1,15}\.yaml$/.test(entry.name))
      .map((entry) => Number(nameOf(entry.name)))
      .sort((a, b) => b - a);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

export async function revision(name: string, at: unknown, dir = host.workflowsDir()): Promise<string> {
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) throw new Error("Invalid workflow revision.");
  return readFile(join(historyDir(name, dir), `${at}.yaml`), "utf8");
}

function saveRevision(name: string, dir: string, file: string, next: string) {
  const previous = statSync(file, { throwIfNoEntry: false });
  const current = previous && readFileSync(file, "utf8");
  if (current === next) return;
  const folder = historyDir(name, dir);
  const [latest] = revisions(name, dir);
  const now = Date.now();
  const added: string[] = [];
  function record(at: number, body: string) {
    const path = join(folder, `${at}.yaml`);
    const fd = openSync(path, "wx", 0o600);
    added.push(path);
    try { writeFileSync(fd, body); } finally { closeSync(fd); }
  }
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    let last = latest ?? -1;
    if (previous && current !== undefined && (latest === undefined || readFileSync(join(folder, `${latest}.yaml`), "utf8") !== current)) {
      last = Math.max(last + 1, Math.min(now - 1, Math.floor(previous.mtimeMs)));
      record(last, current);
    }
    record(Math.max(last + 1, now), next);
    host.atomic(file, next);
  } catch (e) {
    for (const path of added) rmSync(path, { force: true });
    throw e;
  }
}

export function save(name: string, body: string, dir = host.workflowsDir()): Saved {
  try {
    const file = pathOf(name, dir);
    const parsed = parse(body);
    if ("why" in parsed) return { ok: false, why: parsed.why };
    saveRevision(name, dir, file, body.endsWith("\n") ? body : body + "\n");
    return { ok: true, workflow: { name, file, phases: parsed.phases } };
  } catch (e) { return { ok: false, why: message(e) }; }
}

export function rename(from: string, to: string, dir = host.workflowsDir()): Renamed {
  try {
    if (!identifier.test(to)) return { ok: false, why: "workflow names must be letters, digits, dashes or underscores." };
    const source = pathOf(from, dir);
    const taken = yamls(dir).map(nameOf).find((name) => name !== from && name.toLowerCase() === to.toLowerCase());
    if (taken) return { ok: false, why: `there is already a workflow called ${taken}.` };
    const file = join(dir, `${to}${extname(source)}`);
    if (existsSync(source) && source !== file) {
      const history = historyDir(from, dir);
      const destination = historyDir(to, dir);
      if (existsSync(destination) && readdirSync(dirname(history)).some((entry) => entry !== from && entry.toLowerCase() === to.toLowerCase())) {
        return { ok: false, why: `There is already a workflow history for ${to}.` };
      }
      const moveHistory = existsSync(history);
      if (moveHistory) renameSync(history, destination);
      try { renameSync(source, file); }
      catch (e) {
        if (moveHistory) renameSync(destination, history);
        throw e;
      }
    }
    return { ok: true, file };
  } catch (e) { return { ok: false, why: message(e) }; }
}

export function fileOf(name: string, dir = host.workflowsDir()): string | undefined {
  try { return pathOf(name, dir); } catch { return undefined; }
}

export function harness(phase: Phase): Agent { return host.harnessOf(phase.agent); }
export function model(phase: Phase): string { return phase.model; }
export function flags(phase: Phase): string[] {
  return ["--model", phase.model, host.requireProfile(harness(phase)).effortFlag, phase.effort];
}

function pathOf(name: string, dir: string): string {
  if (!identifier.test(name)) throw new Error("workflow names must be letters, digits, dashes or underscores.");
  const files = yamls(dir).filter((f) => nameOf(f) === name);
  if (files.length > 1) throw new Error(`duplicate workflow name: ${name}.`);
  return join(dir, files[0] ?? `${name}.yaml`);
}
function yamls(dir: string): string[] {
  try { return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort(); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw e; }
}
function nameOf(file: string): string { return basename(file).replace(/\.ya?ml$/, ""); }
function record(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
function message(e: unknown): string { return e instanceof Error ? e.message : String(e); }
