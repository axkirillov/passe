import { execFile } from "node:child_process";

import { parse } from "yaml";

import { bodyOf, frontMatterOf } from "./front-matter.ts";
import { searchPath } from "./paths.ts";

export type Condition = { match: string; command?: string; output?: string };
export type Fit = { at: number; checks: number };
export type RunCommand = (command: string) => Promise<string | undefined>;
export type Candidate = { name: string; suggestWhen?: Condition };

const conditionKeys = ["match", "command", "output"] as const;

export function conditionProblem(value: unknown): { why: string; key?: string } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { why: "must be a mapping with match, and optionally command and output." };
  const condition = value as Record<string, unknown>;
  const stray = Object.keys(condition).find((key) => !conditionKeys.includes(key as typeof conditionKeys[number]));
  if (stray) return { why: `unknown condition key: ${stray}. A condition has match, and may have command and output.`, key: stray };
  for (const key of conditionKeys) {
    if (key !== "match" && condition[key] === undefined) continue;
    if (typeof condition[key] !== "string" || !condition[key].trim()) return { why: `${key} must be a nonempty string.`, key };
  }
  if (condition.output !== undefined && condition.command === undefined) return { why: "output needs a command.", key: "output" };
  for (const key of ["match", "output"] as const) {
    if (condition[key] === undefined) continue;
    try { new RegExp(condition[key] as string); }
    catch (e) { return { why: `${key} is not a regular expression: ${e instanceof Error ? e.message : String(e)}`, key }; }
  }
  return undefined;
}

export async function fit(condition: Condition, text: string, run: RunCommand = runCommand): Promise<Fit | undefined> {
  const found = new RegExp(condition.match).exec(bodyOf(text));
  if (!found) return undefined;
  if (!condition.command) return { at: found.index, checks: 1 };
  const said = await run(condition.command.replaceAll("{match}", quoted(found[1] ?? found[0])));
  if (said === undefined) return undefined;
  if (condition.output && !new RegExp(condition.output).test(said)) return undefined;
  return { at: found.index, checks: 2 };
}

export function markedType(text: string): string | undefined {
  const fields = frontMatterOf(text);
  if (fields === undefined) return undefined;
  let said: unknown;
  try { said = parse(fields); } catch { return undefined; }
  const type = typeof said === "object" && said !== null ? (said as { type?: unknown }).type : undefined;
  return typeof type === "string" && type.trim() ? type.trim() : undefined;
}

export function markedWorkflow(candidates: readonly Pick<Candidate, "name">[], text: string): string | undefined {
  const type = markedType(text)?.toLowerCase();
  return type === undefined ? undefined : candidates.find((candidate) => candidate.name.toLowerCase() === type)?.name;
}

export async function suggestion(candidates: readonly Candidate[], text: string, run: RunCommand = runCommand): Promise<string | undefined> {
  const marked = markedWorkflow(candidates, text);
  if (marked) return marked;
  const fits = await Promise.all(candidates.map(async (candidate) => {
    const found = candidate.suggestWhen ? await fit(candidate.suggestWhen, text, run) : undefined;
    return found ? { name: candidate.name, ...found } : undefined;
  }));
  const ranked = fits.filter((found) => found !== undefined)
    .sort((a, b) => b.checks - a.checks || a.at - b.at || a.name.localeCompare(b.name));
  return ranked[0]?.name;
}

export async function instantSuggestion(candidates: readonly Candidate[], text: string): Promise<string | undefined> {
  return markedWorkflow(candidates, text) ?? suggestion(candidates.filter((candidate) => !candidate.suggestWhen?.command), text);
}

const answers = new Map<string, Promise<string | undefined>>();

export const runCommand: RunCommand = (command) => {
  const known = answers.get(command);
  if (known) return known;
  const asking = new Promise<string | undefined>((resolve) => {
    execFile("/bin/sh", ["-c", command], { encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PATH: searchPath() } },
      (error, stdout) => {
        if (error) answers.delete(command);
        resolve(error ? undefined : stdout);
      });
  });
  answers.set(command, asking);
  return asking;
};

function quoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}
