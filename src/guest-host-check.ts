import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ActivityUpdate } from "./activity.ts";
import type { HostSupport } from "./plugin-api.ts";

export const guestHostPrefix = "guest-host:";
export const checkedFileName = "guest-host-check.json";

type Placed = { run?: { pane?: string; machine?: string } };

export function guestMachines(records: readonly Placed[]): string[] {
  const machines = records.flatMap(record => record.run?.pane?.startsWith("session-host/machine/") && record.run.machine ? [record.run.machine] : []);
  return [...new Set(machines)].sort();
}

export function hostSource(dist: string): string | undefined {
  const root = dirname(dist);
  return [join(root, "session-host"), join(root, "plugins", "session-host", "host")].find(dir => existsSync(join(dir, "bin", "session-host.js")));
}

export function readChecked(file: string, build: string): string[] {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as { build?: unknown; machines?: unknown };
    return saved.build === build && Array.isArray(saved.machines) ? saved.machines.filter((m): m is string => typeof m === "string") : [];
  } catch {
    return [];
  }
}

export function writeChecked(file: string, build: string, machines: readonly string[]): void {
  mkdirSync(dirname(file), { recursive: true });
  const next = `${file}.${process.pid}`;
  writeFileSync(next, JSON.stringify({ build, machines: [...machines].sort() }) + "\n");
  renameSync(next, file);
}

export function machineOfPane(pane: string): string | undefined {
  const [backend, place, machine] = pane.split("/");
  return backend === "session-host" && place === "machine" && machine ? decodeURIComponent(machine) : undefined;
}

export const guestHostId = (machine: string) => `${guestHostPrefix}${machine}`;

export function hostNotice(machine: string, why: string): ActivityUpdate {
  return {
    id: guestHostId(machine), state: "attention", title: `Update passe-session-host on ${machine}`,
    detail: `The session host on ${machine} ${why}. Launches and exits there are harder to confirm or diagnose until it is updated. Update installs this passe's host beside the old one. Running sessions keep the old copy.`,
    action: "Update",
  };
}

export type GuestCheck = {
  machines: readonly string[];
  checked: readonly string[];
  support(machine: string): Promise<HostSupport>;
  post(update: ActivityUpdate): void;
};

export async function checkGuestHosts({ machines, checked, support, post }: GuestCheck): Promise<string[]> {
  const done = new Set(checked);
  for (const machine of machines) {
    if (done.has(machine)) continue;
    const found = await support(machine);
    if (found.state === "unreachable") continue;
    if (found.state === "outdated") post(hostNotice(machine, found.why));
    done.add(machine);
  }
  return [...done].sort();
}
