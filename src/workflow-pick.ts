import type { Entry } from "./workflows-api.ts";

export type Pick = { name: string; says: string; fresh: boolean; why?: string };
export type Kind = "workflow" | "theme" | "plugin";
export type Listed = { name: string; says?: string; why?: string };

export const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const startsFrom: Record<Exclude<Kind, "plugin">, string> = { workflow: "starts from the workflow template", theme: "starts from Macchiato" };

export function listedWorkflows(entries: readonly Entry[]): Listed[] {
  return entries.map((e) => ({ name: e.name, says: phasesOf(e), ...(e.why ? { why: e.why } : {}) }));
}

export function picks(entries: readonly Listed[], typed: string, kind: Kind): Pick[] {
  const want = typed.trim();
  const low = want.toLowerCase();
  const found: Pick[] = entries
    .filter((e) => e.name.toLowerCase().includes(low))
    .map((e) => (e.why ? { name: e.name, says: e.why, fresh: false, why: e.why } : { name: e.name, says: e.says ?? "", fresh: false }));
  if (kind === "plugin" || entries.some((e) => e.name.toLowerCase() === low)) return found;
  return [...found, fresh(entries, want, kind)];
}

export function freshName(entries: readonly { name: string }[], typed: string, kind: Kind = "workflow"): { name: string } | { why: string } {
  const want = typed.trim();
  if (!want) return { why: `Type the new ${kind}'s name first.` };
  if (!identifier.test(want)) return { why: `A ${kind} name is letters, digits, dashes or underscores.` };
  if (entries.some((e) => e.name.toLowerCase() === want.toLowerCase())) return { why: `There is already a ${kind} called ${want}.` };
  return { name: want };
}

function fresh(entries: readonly { name: string }[], want: string, kind: Exclude<Kind, "plugin">): Pick {
  const named = freshName([], want, kind);
  if ("why" in named) return { name: want, says: want ? named.why : "type its name above", fresh: true, why: named.why };
  return { name: want, says: startsFrom[kind], fresh: true };
}

function phasesOf(e: Entry): string {
  return (e.phases ?? []).map((p) => p.name).join(" → ");
}
