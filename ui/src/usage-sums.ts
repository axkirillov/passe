import type { TaskUsage } from "../../src/task-usage.ts";
import type { Tokens, UsagePart } from "../../src/token-count.ts";

export type Range = { kind: "30 days" } | { kind: "all" } | { kind: "custom"; from: number; to: number };
export type TaskRow = { id: string; title: string; at: number; rigs: string[]; tokens: number; cost?: number; unpriced: boolean };
export type RigRow = { rig: string; tasks: number; medianTokens: number; medianCost?: number; totalTokens: number; totalCost?: number };
export type Bucket = { start: number; tasks: number; medianTokens: number; medianCost?: number; totalTokens: number };
export type Summary = { tasks: TaskRow[]; rigs: RigRow[]; buckets: Bucket[]; step: "day" | "week"; medianTokens: number; medianCost?: number };

const day = 24 * 60 * 60 * 1000;

export function tokensIn(tokens: Tokens): number {
  return tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;
}

export function rigOf(part: Pick<UsagePart, "model" | "effort">): string {
  return part.effort ? `${part.model} ${part.effort}` : part.model;
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function startOfDay(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function startOfWeek(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - (date.getDay() + 6) % 7).getTime();
}

export function bounds(range: Range, now: number): { from: number; to: number } {
  if (range.kind === "all") return { from: -Infinity, to: Infinity };
  if (range.kind === "custom") return { from: startOfDay(range.from), to: startOfDay(range.to) + day };
  return { from: startOfDay(now) - 29 * day, to: Infinity };
}

export function placedAt(task: TaskUsage, doneOnly: boolean): number | undefined {
  if (doneOnly) return task.doneAt;
  return task.startedAt || undefined;
}

export function summarise(all: TaskUsage[], range: Range, doneOnly: boolean, now: number): Summary {
  const { from, to } = bounds(range, now);
  const kept = all.flatMap(task => {
    const at = placedAt(task, doneOnly);
    return at !== undefined && at >= from && at < to ? [{ task, at }] : [];
  });

  const tasks: TaskRow[] = kept.map(({ task, at }) => {
    const unpriced = task.parts.some(part => part.cost === undefined);
    const cost = task.parts.reduce((sum, part) => sum + (part.cost ?? 0), 0);
    return {
      id: task.id, title: task.title, at,
      rigs: [...new Set(task.parts.map(rigOf))],
      tokens: task.parts.reduce((sum, part) => sum + tokensIn(part.tokens), 0),
      ...(unpriced && cost === 0 ? {} : { cost }),
      unpriced,
    };
  }).sort((a, b) => b.tokens - a.tokens);

  const byRig = new Map<string, { tokens: number[]; costs: number[]; unpriced: boolean }>();
  for (const { task } of kept) {
    const perTask = new Map<string, { tokens: number; cost: number; unpriced: boolean }>();
    for (const part of task.parts) {
      const one = perTask.get(rigOf(part)) ?? { tokens: 0, cost: 0, unpriced: false };
      one.tokens += tokensIn(part.tokens);
      if (part.cost === undefined) one.unpriced = true;
      else one.cost += part.cost;
      perTask.set(rigOf(part), one);
    }
    for (const [rig, one] of perTask) {
      const row = byRig.get(rig) ?? { tokens: [], costs: [], unpriced: false };
      row.tokens.push(one.tokens);
      if (one.unpriced) row.unpriced = true;
      else row.costs.push(one.cost);
      byRig.set(rig, row);
    }
  }
  const rigs: RigRow[] = [...byRig].map(([rig, row]) => ({
    rig,
    tasks: row.tokens.length,
    medianTokens: median(row.tokens),
    ...(row.costs.length ? { medianCost: median(row.costs) } : {}),
    totalTokens: row.tokens.reduce((a, b) => a + b, 0),
    ...(row.costs.length ? { totalCost: row.costs.reduce((a, b) => a + b, 0) } : {}),
  })).sort((a, b) => b.totalTokens - a.totalTokens);

  const first = kept.length ? Math.min(...kept.map(one => one.at)) : now;
  const last = kept.length ? Math.max(...kept.map(one => one.at)) : now;
  const spanFrom = Number.isFinite(from) ? from : first;
  const spanTo = Number.isFinite(to) ? to : Math.max(last, now);
  const step = spanTo - spanFrom <= 14 * day ? "day" : "week";
  const bucketOf = step === "day" ? startOfDay : startOfWeek;
  const buckets: Bucket[] = [];
  if (kept.length) {
    const byStart = new Map<number, TaskRow[]>();
    for (const row of tasks) {
      const start = bucketOf(row.at);
      byStart.set(start, [...(byStart.get(start) ?? []), row]);
    }
    for (let start = bucketOf(Math.max(spanFrom, first)); start <= bucketOf(Math.min(spanTo - 1, Math.max(last, now))); start = next(start, step)) {
      const rows = byStart.get(start) ?? [];
      buckets.push({ start, tasks: rows.length, ...medians(rows), totalTokens: rows.reduce((sum, row) => sum + row.tokens, 0) });
    }
  }
  return { tasks, rigs, buckets, step, ...medians(tasks) };
}

function medians(rows: TaskRow[]): { medianTokens: number; medianCost?: number } {
  const costs = rows.flatMap(row => row.cost === undefined ? [] : [row.cost]);
  return { medianTokens: median(rows.map(row => row.tokens)), ...(costs.length ? { medianCost: median(costs) } : {}) };
}

function next(start: number, step: "day" | "week"): number {
  const date = new Date(start);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + (step === "day" ? 1 : 7)).getTime();
}

export function tokenCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1e6) return `${trim(n / 1e3)}k`;
  if (n < 1e9) return `${trim(n / 1e6)}M`;
  return `${trim(n / 1e9)}B`;
}

function trim(n: number): string {
  return n >= 100 ? String(Math.round(n)) : n >= 10 ? n.toFixed(1).replace(/\.0$/, "") : n.toFixed(2).replace(/\.?0+$/, "");
}

export function dollars(n: number | undefined): string {
  if (n === undefined) return "no price";
  if (n > 0 && n < 0.01) return "<$0.01";
  return `$${n.toFixed(2)}`;
}

export function parseDay(text: string): number | undefined {
  const found = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(text);
  if (!found) return undefined;
  const [y, m, d] = [Number(found[1]), Number(found[2]), Number(found[3])];
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date.getTime() : undefined;
}

export function dayText(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
