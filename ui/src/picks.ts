import { defaultPick, effortLabel, modelAlias, modelAliases, modelFor, models, knownTarget, type ModelPick } from "../../src/models.ts";

export type Flow = { name: string; phases: { name: string }[] };

export type Pick = ModelPick | { alias: string; pick: ModelPick } | { workflow: string };

export function picks(workflows: Flow[]): Pick[] {
  const shown = [...models];
  return [
    ...modelAliases().map(([alias, pick]) => ({ alias, pick })),
    ...workflows.map((w) => ({ workflow: w.name })),
    ...shown.map((model) => defaultPick(model.id)),
  ];
}

export function opening(fallback: ModelPick, task?: string): Pick {
  if (!task || !knownTarget(task)) return fallback;
  const alias = modelAlias(task);
  return alias ? { alias: task, pick: alias } : defaultPick(task);
}

export function nameOf(pick: Pick): string {
  if ("alias" in pick) return pick.alias;
  return "model" in pick ? modelFor(pick.model).label : pick.workflow;
}

export function kindOf(pick: Pick): "alias" | "workflow" | "model" {
  if ("alias" in pick) return "alias";
  return "model" in pick ? "model" : "workflow";
}

export function matching(workflows: Flow[], all: Pick[], query: string): Pick[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((pick) => {
    const said = `${nameOf(pick)} ${detailOf(workflows, pick)} ${kindOf(pick)}`.toLowerCase();
    return words.every((word) => said.includes(word));
  });
}

export function keyOf(pick: Pick): string {
  if ("alias" in pick) return `alias:${pick.alias}`;
  return "model" in pick ? `model:${pick.model}` : `workflow:${pick.workflow}`;
}

export function same(a: Pick, b: Pick): boolean {
  return keyOf(a) === keyOf(b);
}

export function steppedEffort(pick: Pick, by: number): Pick {
  if (!("model" in pick)) return pick;
  const efforts: readonly string[] = modelFor(pick.model).efforts;
  const at = efforts.indexOf(pick.effort);
  return { ...pick, effort: modelFor(pick.model).efforts[(at + by + efforts.length) % efforts.length] };
}

export function settle(all: Pick[], want: Pick): Pick {
  return all.some((p) => same(p, want)) ? want : (all[0] ?? want);
}

export function detailOf(workflows: Flow[], pick: Pick): string {
  if ("alias" in pick) return `${modelFor(pick.pick.model).label} / ${effortLabel[pick.pick.effort]}`;
  if ("model" in pick) return effortLabel[pick.effort];
  const found = workflows.find((w) => w.name === pick.workflow);
  return found ? found.phases.map((p) => p.name).join(" → ") : "";
}
