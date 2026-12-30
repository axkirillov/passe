import type { FirstLaunch } from "./first-launch.ts";
import type { Retirement } from "./retire-launch.ts";
import type { Opened, OpenRequest, Result, WorkflowTransitions } from "./lifecycle.ts";
import type { HostedRestart, Restarted } from "./hosted-restart.ts";
import type { Restored } from "./restore.ts";
import type { Gone, Session } from "./line.ts";
import { catalog, type Catalog } from "./models.ts";
import type { Running, Started } from "./task.ts";
import { taskStartOf, type Started as TaskStarted, type TaskStart } from "./start-task.ts";
import type { Identity } from "./session-identity.ts";
import type { Parked } from "./parked.ts";
import type { Closed } from "./teardown.ts";
import { workerRequests } from "./worker-requests.ts";

type Job =
  | { kind: "start"; task: Running }
  | { kind: "startTask"; start: TaskStart }
  | { kind: "retryRouting"; round: string }
  | { kind: "retireFirst"; first: FirstLaunch; replacement: string }
  | { kind: "retryFirst" | "endFirst" | "routeLate"; task: string; record: string }
  | { kind: "retryWake"; record: string; pane: string }
  | { kind: "recover"; gone: Gone; automatic: boolean }
  | { kind: "resume"; round: string; record: string }
  | { kind: "restart"; restart: HostedRestart }
  | { kind: "open"; session: Omit<OpenRequest, "targeted"> }
  | { kind: "close"; session: Session; request: Parked }
  | { kind: "retire"; round: string; source: Identity; target: Session; forward: boolean }
  | { kind: "advance"; round: string; index: number; source: Session };
export type LifecycleJob = Job & { models: Catalog | null };
type Results = { recover: Restored; resume: Restored; restart: Restarted; start: Started; startTask: TaskStarted; retryRouting: Started; retryWake: Result; retryFirst: Result; retireFirst: Retirement; endFirst: Result; routeLate: Result; open: Opened; close: Closed; retire: Result; advance: Result };

export type LifecycleTiming = { action: Job["kind"]; ms: number; outcome: "ok" | "refused" | "unknown"; why?: string };

const whyLength = 300;

export function windowLifecycle(file: string, invalidate: () => void = () => {}, report: (reading: LifecycleTiming) => void = () => {}) {
  const worker = workerRequests<Results, LifecycleJob>(file, "The lifecycle worker stopped.", code => `The lifecycle worker exited (${code}).`);
  function dispatch<K extends keyof Results>(job: Job & { kind: K }): Promise<Results[K]> {
    invalidate();
    const started = performance.now();
    let outcome: LifecycleTiming["outcome"] = "unknown";
    let why: string | undefined;
    return worker.request<K>({ ...job, models: catalog() }).then(result => {
      outcome = result.ok ? "ok" : "refused";
      if (!result.ok) why = result.why;
      return result;
    }, error => {
      why = String(error);
      throw error;
    }).finally(() => {
      invalidate();
      report({ action: job.kind, ms: Math.round(performance.now() - started), outcome, ...(why ? { why: why.slice(0, whyLength) } : {}) });
    });
  }
  function failed(error: unknown) {
    return { ok: false as const, why: `${String(error)} The outcome could not be confirmed; the operation was not repeated.` };
  }
  const transitions: WorkflowTransitions = {
    retire: (round, source, target, forward) => dispatch({ kind: "retire", round, source, target, forward }).catch(failed),
    advance: (round, index, source) => dispatch({ kind: "advance", round, index, source }).catch(failed),
  };
  return {
    transitions,
    recover: (gone: Gone, automatic: boolean) => dispatch({ kind: "recover", gone, automatic }).catch(failed),
    resume: (round: string, record: string) => dispatch({ kind: "resume", round, record }).catch(failed),
    restart: (restart: HostedRestart) => dispatch({ kind: "restart", restart }).catch(failed),
    open: (session: OpenRequest): Promise<Opened> => {
      if (session.targeted) throw new Error("A targeted workflow launch must run with its handoff.");
      return dispatch({ kind: "open", session }).catch(failed);
    },
    close: (session: Session, request: Parked): Promise<Closed> => dispatch({ kind: "close", session, request }).catch(failed),
    start: (task: Running) => dispatch({ kind: "start", task }),
    startTask: async (value: unknown): Promise<TaskStarted> => {
      const start = taskStartOf(value);
      if (typeof start === "string") return { ok: false, why: start };
      return dispatch({ kind: "startTask", start }).catch(failed);
    },
    retryRouting: (round: string): Promise<Started> => dispatch({ kind: "retryRouting", round }).catch(failed),
    retryWake: (record: string, pane: string) => dispatch({ kind: "retryWake", record, pane }).catch(failed),
    retireFirst: (first: FirstLaunch, replacement: string) => dispatch({ kind: "retireFirst", first, replacement }).catch(failed),
    retryFirst: (task: string, record: string) => dispatch({ kind: "retryFirst", task, record }).catch(failed),
    endFirst: (task: string, record: string) => dispatch({ kind: "endFirst", task, record }).catch(failed),
    routeLate: (task: string, record: string) => dispatch({ kind: "routeLate", task, record }).catch(failed),
    renew: worker.renew,
    stop: worker.stop,
  };
}
