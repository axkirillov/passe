import type { LineBucket } from "./plugin-api.ts";

export const idleDetail = "turn ended, nothing running";
export const workingDetail = "mid-turn";

export function requestDetail(document?: string): string {
  return document ? `request · ${document}` : "request window waiting";
}

const implied: Partial<Record<LineBucket, string>> = { idle: idleDetail, working: workingDetail, needsYou: "request" };

export function briefDetail(bucket: LineBucket, detail: string): string {
  const known = implied[bucket];
  if (!known) return detail;
  if (detail === known) return "";
  return detail.startsWith(`${known} · `) ? detail.slice(known.length + 3) : detail;
}
