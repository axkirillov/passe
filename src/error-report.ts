import { stableError } from "./activity.ts";

export type ErrorReport = { title: string; detail: string; where: string; target?: string; error?: string; item?: string };

export function reportOf(value: unknown): ErrorReport | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { title, detail, where, target, error, item } = value as Record<string, unknown>;
  if (typeof title !== "string" || !title.trim() || typeof detail !== "string" || typeof where !== "string") return undefined;
  if ([target, error, item].some((one) => one !== undefined && typeof one !== "string")) return undefined;
  return {
    title, detail, where,
    ...(target ? { target: target as string } : {}),
    ...(error ? { error: error as string } : {}),
    ...(item ? { item: item as string } : {}),
  };
}

export function reportsOf(value: unknown): ErrorReport[] | undefined {
  const listed = Array.isArray(value) ? value : [value];
  if (!listed.length || listed.length > 50) return undefined;
  const reports = listed.map(reportOf);
  return reports.every((report) => report !== undefined) ? reports as ErrorReport[] : undefined;
}

export function errorOf(report: ErrorReport): string {
  return report.error ?? stableError(report.where, `${report.title} ${report.detail}`);
}
