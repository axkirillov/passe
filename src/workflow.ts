import { profile, requireProfile } from "./harness-models.ts";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { LineCounter, parseDocument, stringify } from "yaml";

import { harnessOf, type Agent, type TaskAgent } from "./agent.ts";
import { conditionProblem, type Condition } from "./condition.ts";
import { catalog, defaultModelId, modelAlias, modelFor } from "./models.ts";
import { workflowsDir } from "./paths.ts";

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
export function parse(text: string, stored = false): Parsed {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, uniqueKeys: true });
  const problem = (why: string, path: (string | number)[] = []): Parsed => {
    const node = doc.getIn(path, true) as { range?: number[] } | undefined;
    const at = lines.linePos(node?.range?.[0] ?? 0);
    return { why: `line ${at.line}: ${why}` };
  };
  if (doc.errors.length) return { why: doc.errors[0].message };
  if (doc.warnings.length) return { why: doc.warnings[0].message };
  let value: unknown;
  try { value = doc.toJS({ maxAliasCount: 0 }); }
  catch (e) { return problem(message(e)); }
  if (!record(value)) return problem("a workflow is a mapping with a phases list.");
  const stray = Object.keys(value).find((k) => k !== "phases" && !settingKeys.includes(k as typeof settingKeys[number]) && !(stored && retiredKeys.includes(k)));
  if (stray) return problem(`unknown workflow key: ${stray}. A workflow has phases, and may have ${settingKeys.join(", ")}.`, [stray]);
  const settings: Settings = { ...noSettings };
  for (const key of flagKeys) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== "boolean") return problem(`${key} must be true or false.`, [key]);
    settings[key] = value[key];
  }
  for (const key of conditionKeys) {
    if (value[key] === undefined) continue;
    const wrong = conditionProblem(value[key]);
    if (wrong) return problem(`${key} ${wrong.why}`, wrong.key ? [key, wrong.key] : [key]);
    settings[key] = value[key] as Condition;
  }
  if (!Array.isArray(value.phases) || !value.phases.length) return problem("phases must be a nonempty list.", ["phases"]);
  const phases: Phase[] = [];
  const names = new Set<string>();
  let usesAliases = false;
  for (const [i, phase] of value.phases.entries()) {
    const path = ["phases", i];
    if (!record(phase)) return problem(`phase ${i + 1} must be a mapping.`, path);
    const unknown = Object.keys(phase).find((k) => !keys.includes(k as typeof keys[number]));
    if (unknown) return problem(`unknown phase key: ${unknown}.`, [...path, unknown]);
    const { name, instruction } = phase;
    if (typeof name !== "string" || !name.trim()) return problem(`phase ${i + 1} requires name.`, path);
    if (typeof instruction !== "string" || !instruction.trim()) return problem(`phase ${i + 1} requires instruction.`, path);
    if (!identifier.test(name) || names.has(name)) return problem("phase names must be unique letters, digits, dashes or underscores.", [...path, "name"]);
    names.add(name);
    if ("alias" in phase) {
      if (explicitKeys.some((key) => key in phase)) return problem("use alias or agent, model and effort, not both.", [...path, "alias"]);
      if (typeof phase.alias !== "string" || !phase.alias.trim()) return problem("alias must be a model alias name.", [...path, "alias"]);
      const pick = modelAlias(phase.alias);
      if (!pick) return problem(`unknown model alias ${JSON.stringify(phase.alias)}. Name it in the aliases plugin (or another plugin that provides namedPicks), or use agent, model and effort.`, [...path, "alias"]);
      const model = modelFor(pick.model);
      phases.push({ name, agent: model.agent, model: model.spec, effort: pick.effort, instruction });
      usesAliases = true;
      continue;
    }
    for (const key of explicitKeys) {
      if (typeof phase[key] !== "string" || !phase[key].trim()) return problem(`phase ${i + 1} requires ${key}.`, path);
    }
    const p = phase as Phase;
    const harness = harnessOf(p.agent);
    if (stored) {
      if (!/^[a-z][a-z0-9_-]*$/.test(p.agent)) return problem("invalid saved agent.", [...path, "agent"]);
      phases.push(p);
      continue;
    }
    const plugin = profile(harness);
    if (!plugin) return problem("agent must name an installed harness or a catalog model.", [...path, "agent"]);
    if (!new RegExp(plugin.pattern).test(p.model)) return problem(`model must be explicit for ${harness}.`, [...path, "model"]);
    if (!plugin.efforts.includes(p.effort)) return problem(`effort for ${harness} must be ${plugin.efforts.join(", ")}.`, [...path, "effort"]);
    phases.push(p);
  }
  return usesAliases ? { phases, settings, usesAliases: true } : { phases, settings };
}

export function atomic(file: string, text: string, durable = false): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, { flag: "wx", mode: 0o600, flush: durable });
    renameSync(temporary, file);
    if (durable) {
      const fd = openSync(dirname(file), "r");
      try { fsyncSync(fd); } finally { closeSync(fd); }
    }
  } finally { rmSync(temporary, { force: true }); }
}

export function blank(): string {
  const entry = catalog() ? modelFor(defaultModelId()) : undefined;
  const agent = entry?.agent ?? "harness";
  const model = entry && (profile(agent)?.aliases?.[entry.spec] ?? entry.spec);
  return `phases:
  - name: work
    agent: ${agent}
    model: ${model ?? "model"}
    effort: ${entry?.efforts[0] ?? "medium"}
    instruction: >-
      Say what this phase does and when it is complete.
`;
}

export function entries(dir = workflowsDir()): Entry[] {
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

export function list(dir = workflowsDir()): Workflow[] {
  return entries(dir).flatMap(({ why, phases, ...rest }) => phases && !why ? [{ ...rest, phases }] : []);
}

export function snapshot(name: unknown, dir = workflowsDir()): Snapshot {
  if (typeof name !== "string") throw new Error("no workflow was named.");
  const file = pathOf(name, dir);
  const text = readFileSync(file, "utf8");
  const parsed = parse(text);
  if ("why" in parsed) throw new Error(parsed.why);
  return { name, file, text: parsed.usesAliases ? stringify({ ...parsed.settings, phases: parsed.phases }) : text, phases: parsed.phases, settings: parsed.settings };
}

export function find(name: unknown, dir = workflowsDir()): Workflow | undefined {
  try { return snapshot(name, dir); } catch { return undefined; }
}

export function settingsOf(name: unknown, dir = workflowsDir()): Settings {
  try { return snapshot(name, dir).settings; } catch { return noSettings; }
}

export function text(name: string, dir = workflowsDir()): { text: string } | { why: string } {
  try { return { text: readFileSync(pathOf(name, dir), "utf8") }; }
  catch (e) { return { why: message(e) }; }
}

function historyDir(name: string, dir: string): string {
  if (!identifier.test(name)) throw new Error("Invalid workflow name.");
  return join(dir, ".history", name);
}

export function revisions(name: string, dir = workflowsDir()): number[] {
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

export async function revision(name: string, at: unknown, dir = workflowsDir()): Promise<string> {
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
    atomic(file, next);
  } catch (e) {
    for (const path of added) rmSync(path, { force: true });
    throw e;
  }
}

export function save(name: string, body: string, dir = workflowsDir()): Saved {
  try {
    const file = pathOf(name, dir);
    const parsed = parse(body);
    if ("why" in parsed) return { ok: false, why: parsed.why };
    saveRevision(name, dir, file, body.endsWith("\n") ? body : body + "\n");
    return { ok: true, workflow: { name, file, phases: parsed.phases } };
  } catch (e) { return { ok: false, why: message(e) }; }
}

export function rename(from: string, to: string, dir = workflowsDir()): Renamed {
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

export function fileOf(name: string, dir = workflowsDir()): string | undefined {
  try { return pathOf(name, dir); } catch { return undefined; }
}

export function harness(phase: Phase): Agent { return harnessOf(phase.agent); }
export function model(phase: Phase): string { return phase.model; }
export function flags(phase: Phase): string[] {
  return ["--model", phase.model, requireProfile(harness(phase)).effortFlag, phase.effort];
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
