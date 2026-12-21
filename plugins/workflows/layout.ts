import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { host } from "./host.ts";

export function definition(round: string): string | undefined {
  return existsSync(join(round, "workflow-state.json")) ? join(round, "workflow.yaml") : undefined;
}

export function migrate(): void {
  for (const id of host.roundIds()) {
    try {
      host.moveIn(join(host.logDir(id), ".workflow"), host.workflowDir(id));
      repoint(id);
    } catch (error) {
      process.stderr.write(`passe: could not move workflow ${id}: ${String(error)}\n`);
    }
  }
}

function repoint(id: string): void {
  const file = join(host.roundDir(id), "workflow-state.json");
  if (!existsSync(file) || !lstatSync(file).isFile()) return;
  const run = JSON.parse(readFileSync(file, "utf8")) as { round?: string; log?: string };
  const round = host.roundDir(id);
  if (run.round !== round && run.round !== join(host.taskRounds(), id)) return;
  const log = run.log === join(host.logsDir(), id) && existsSync(host.logDir(id)) ? host.logDir(id) : run.log;
  if (run.round === round && run.log === log) return;
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ ...run, round, log }, null, 2) + "\n");
  renameSync(temporary, file);
}
