export const idleDetail = "turn ended, nothing running";

export function relayDetail(document?: string): string {
  return document ? `relay · ${document}` : "relay window waiting";
}
