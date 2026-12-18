import { execFile } from "node:child_process";
import { tmpdir } from "node:os";

import { harnessOf } from "./agent.ts";
import type { Problem } from "./config-page.ts";
import { parseCatalog, type Catalog } from "./models.ts";
import { parse as parseWorkflow } from "./workflow.ts";
import { harnessFor, harnesses } from "./harness-plugins.ts";
import { catalog as current } from "./models.ts";

export type Probe = {
  list(agent: string, command: string[]): Promise<Set<string> | { why: string }>;
  ask(agent: string, spec: string, command: string[]): Promise<string | null>;
};

export type Ran = { ok: true; out: string } | { ok: false; why: string };

export function run(command: string, args: string[], env: NodeJS.ProcessEnv, timeout: number, input?: string): Promise<Ran> {
  return new Promise((resolve) => {
    const child = execFile(command, args, { env, cwd: tmpdir(), timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve({ ok: true, out: stdout });
      const said = lastLine(stdout) || lastLine(stderr);
      resolve({ ok: false, why: said || (error.killed ? `\`${command}\` took longer than ${timeout / 1000} seconds.` : error.message) });
    });
    if (input !== undefined) child.stdin?.end(input);
    else child.stdin?.end();
  });
}

export function probeWith(env: NodeJS.ProcessEnv): Probe {
  return {
    async list(agent, [bin, ...args]) {
      const result = await run(bin, args, env, 60_000);
      return result.ok ? listed(result.out) : { why: result.why };
    },
    async ask(agent, spec, [bin, ...args]) {
      const result = await run(bin, args, harnessFor(agent).env?.(env) ?? env, 90_000);
      return result.ok ? null : result.why;
    },
  };
}

export async function modelListings(env: NodeJS.ProcessEnv) {
  const catalog = current();
  const used = new Set(catalog ? [...catalog.models, ...(catalog.expo ? [catalog.expo] : []), catalog.editor].map(m => m.agent) : []);
  const results: string[] = [];
  for (const { model, probe } of harnesses().values()) {
    if (!used.has(model.id) || !probe || !("list" in probe)) continue;
    const [bin, ...args] = probe.list;
    const result = await run(bin, args, env, 60_000);
    results.push(result.ok ? result.out : result.why);
  }
  return results.join("\n");
}

export function listed(out: string): Set<string> {
  const found = new Set<string>();
  for (const line of out.split("\n")) {
    const [provider, model] = line.trim().split(/\s+/);
    if (!provider || !model || provider === "provider") continue;
    found.add(`${provider}/${model}`);
  }
  return found;
}

export async function checkModels(text: string, saved: string | null, probe: Probe): Promise<Problem[]> {
  let catalog: Catalog;
  try {
    catalog = parseCatalog(JSON.parse(text));
  } catch (e) {
    return [{ text: `The file is not a valid catalog: ${message(e)}` }];
  }
  const old = savedCatalog(saved);
  const uses = [...catalog.models.map(m => ({ who: `Model ${m.id}`, agent: m.agent, spec: m.spec })), ...(catalog.expo ? [{ who: "The expo", ...catalog.expo }] : []), { who: "The editor", ...catalog.editor }];
  return problems(uses, old ? [...old.models, ...(old.expo ? [old.expo] : []), old.editor] : [], probe);
}

export async function checkWorkflow(text: string, saved: string | null, probe: Probe): Promise<Problem[]> {
  const parsed = parseWorkflow(text);
  if ("why" in parsed) return [{ text: `The file is not a valid workflow: ${parsed.why}` }];
  const old = saved === null ? null : parseWorkflow(saved);
  const use = (p: { agent: string; model: string; name: string }) => ({ who: `Phase ${p.name}`, agent: harnessOf(p.agent), spec: p.model });
  return problems(parsed.phases.map(use), old && "phases" in old ? old.phases.map(use) : [], probe);
}

type Use = { agent: string; spec: string; who: string };

async function problems(uses: Use[], saved: Omit<Use, "who">[], probe: Probe) {
  const errors: Problem[] = [];
  for (const agent of new Set(uses.map(u => u.agent))) {
    const check = harnessFor(agent).probe;
    if (!check) continue;
    const targets = uses.filter(u => u.agent === agent);
    if ("list" in check) {
      const known = await probe.list(agent, check.list);
      if (!(known instanceof Set)) errors.push({ text: `\`${check.list.join(" ")}\` failed, so ${agent} models were not checked: ${known.why}` });
      else for (const u of targets) if (!known.has(u.spec)) errors.push({ text: `${u.who}: ${agent} does not list \`${u.spec}\`.` });
    } else {
      const specs = [...new Set(targets.map(u => u.spec))].filter(spec => !saved.some(u => u.agent === agent && u.spec === spec));
      const answers = new Map(await Promise.all(specs.map(async spec => [spec, await probe.ask(agent, spec, check.args(spec))] as const)));
      for (const u of targets) {
        const why = answers.get(u.spec);
        if (why) errors.push({ text: `${u.who}: ${check.label} did not answer as \`${u.spec}\`: ${why}` });
      }
    }
  }
  return errors;
}

function savedCatalog(saved: string | null): Catalog | null {
  if (saved === null) return null;
  try {
    return parseCatalog(JSON.parse(saved));
  } catch {
    return null;
  }
}

function lastLine(text: string): string {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).at(-1) ?? "";
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
