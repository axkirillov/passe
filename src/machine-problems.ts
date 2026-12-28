import type { ActivityUpdate } from "./activity.ts";
import type { MachineProblem, SlowHost } from "./session-host.ts";

export const recoveryGraceMs = 60_000;
const problemId = (machine: string) => `machine-problem:${machine}`;

function machineNotice({ machine, detail, addresses }: MachineProblem): ActivityUpdate {
  const affected = addresses.length === 1 ? "1 session" : `${addresses.length} sessions`;
  return {
    id: problemId(machine), state: "attention", title: `Passe cannot check sessions on ${machine}`,
    detail: `${detail}\nAdd the folder that contains node to the PATH set by the run command configured for ${machine}. A login shell's PATH does not apply. This affects ${affected}. Passe checks again on its own and does not report their workflows as missing until then.`,
    error: problemId(machine),
  };
}

export function machineProblemTracker(now: () => number = Date.now) {
  const known = new Map<string, MachineProblem>();
  const recovering = new Map<string, { addresses: string[]; until: number }>();
  return {
    read(problems: readonly MachineProblem[], slow: readonly SlowHost[]): ActivityUpdate[] {
      const updates: ActivityUpdate[] = [];
      for (const problem of problems) {
        const before = known.get(problem.machine);
        known.set(problem.machine, problem);
        recovering.delete(problem.machine);
        if (before?.detail !== problem.detail || before.addresses.length !== problem.addresses.length) updates.push(machineNotice(problem));
      }
      for (const [machine, { addresses }] of known) {
        if (problems.some(problem => problem.machine === machine) || slow.some(({ place }) => place === machine)) continue;
        known.delete(machine);
        recovering.set(machine, { addresses, until: now() + recoveryGraceMs });
        updates.push({ id: problemId(machine), state: "attention", title: "", gone: true });
      }
      return updates;
    },
    heldAddresses(): ReadonlySet<string> {
      for (const [machine, { until }] of recovering) if (until <= now()) recovering.delete(machine);
      return new Set([...known.values(), ...recovering.values()].flatMap(({ addresses }) => addresses));
    },
  };
}
