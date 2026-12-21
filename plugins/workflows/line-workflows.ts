import type { Line, ParkedRow } from "passe/plugin-api";
import { matches, movingTo, progress, runs as workflowRuns, type Owner, type Run } from "./workflow-run.ts";

export function withWorkflows<L extends Line>(line: L, runs: readonly Run[] = workflowRuns()): L {
  const runFor = (row: Owner) => runs.find(run => matches(row, run.owner) || matches(row, run.pending?.source));
  const withPhase = (row: ParkedRow): ParkedRow => {
    const run = runFor(row);
    if (!run) return row;
    const workflow = progress(run);
    return { ...row, workflow, workflowPhase: `${workflow.name} · ${workflow.phase}` };
  };
  return {
    ...line,
    sessions: line.sessions.map(session => {
      const run = runFor(session);
      if (!run) return session;
      const next = session.bucket === "idle" ? movingTo(run, session) : undefined;
      return {
        ...session,
        workflow: progress(run),
        ...(next ? { bucket: "working" as const, detail: `moving to phase ${next}` } : {}),
      };
    }),
    gone: line.gone.filter(row => !(row.hostNotice && row.pane && runs.some(run => run.status === "blocked" && run.pending?.target === row.pane))),
    scheduled: line.scheduled.map(withPhase),
    parked: line.parked.map(withPhase),
  };
}
