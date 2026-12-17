import type { DoneItem } from "./done-item.ts";
import type { Session } from "./line.ts";

export type Completion = { session: Session; task?: string; doneAt: number };
export type DoneHistory = {
  list(taskHome: string): DoneItem[];
  record(event: Completion, taskHome: string): void;
  directory?(taskHome: string): string;
};

export function doneHistoryOf(value: unknown): DoneHistory | string | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") return "doneHistory must be an object.";
  const { list, record, directory } = value as Record<string, unknown>;
  if (typeof list !== "function" || typeof record !== "function") return "doneHistory needs list and record functions.";
  if (directory !== undefined && typeof directory !== "function") return "doneHistory.directory must be a function.";
  return value as DoneHistory;
}

export function doneItems(history: DoneHistory | undefined, home: string): DoneItem[] {
  if (!history) return [];
  try {
    const rows = history.list(home);
    if (!Array.isArray(rows)) throw Error("doneHistory.list must return an array.");
    return rows.filter(row => row && typeof row.id === "string" && typeof row.name === "string" && Number.isFinite(row.doneAt)).map(({ id, name, doneAt, task, link }) => ({
      id, name, doneAt,
      ...(typeof task === "string" && { task }),
      ...(typeof link?.label === "string" && typeof link.url === "string" && /^https?:\/\//i.test(link.url) && { link: { label: link.label, url: link.url } }),
    }));
  } catch (e) {
    process.stderr.write(`passe: could not read completion history: ${String(e)}\n`);
    return [];
  }
}
