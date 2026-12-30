export const idleDetail = "turn ended, nothing running";
export const midTurnDetail = "mid-turn";
export const backgroundJobDetail = "waiting on background job";
export const shellDetail = "in a shell call";
export const startingDetail = "starting up";

export function requestDetail(document?: string): string {
  return document ? `request · ${document}` : "request window waiting";
}
