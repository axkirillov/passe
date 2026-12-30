import type { Worker } from "node:worker_threads";
import type { Log, Owner } from "./logs.ts";
import type { LogMatches } from "./task-index.ts";
import type { LogText } from "./log-browser.ts";
import type { Session } from "./line.ts";
import type { TaskHistory } from "./task-history.ts";
import type { Usage } from "./task-usage.ts";
import { workerRequests } from "./worker-requests.ts";

export type TaskRead =
  | { kind: "list"; owners: Owner[]; only?: string; refresh?: boolean }
  | { kind: "cancelSearch" }
  | { kind: "matches"; ids: string[]; terms: string[] }
  | { kind: "texts"; ids: string[] }
  | { kind: "detail"; task: string; sessions: Session[] }
  | { kind: "requests"; ids: string[] }
  | { kind: "usage" }
  | { kind: "warm" };
export type TaskReads = {
  list: { books: Log[]; warnings: string[] };
  texts: LogText[];
  matches: LogMatches;
  cancelSearch: null;
  requests: Record<string, string>;
  detail: TaskHistory;
  usage: Usage;
  warm: null;
};

export function taskReader(file: string, create?: (file: string) => Worker) {
  const worker = workerRequests<TaskReads, TaskRead>(file, "Task browser closed.", code => `Task reader exited (${code}). Refresh Tasks to try again.`, create);
  return { read: worker.request, renew: worker.renew, stop: worker.stop };
}
