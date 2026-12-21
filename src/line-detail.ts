export const idleDetail = "turn ended, nothing running";

export function requestDetail(document?: string): string {
  return document ? `request · ${document}` : "request window waiting";
}
