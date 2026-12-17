import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import type { ActivityUpdate } from "../../src/activity.ts";

const exec = promisify(execFile);
export type RunPi = (args: string[]) => Promise<string>;
export type PiUpdate = { ok: true; detail: string } | { ok: false; why: string };
export type LatestPi = () => Promise<string | undefined>;
export type PiBehind = { installed: string; latest: string };

export const piCheckMs = 24 * 60 * 60 * 1000;

export function piRunner(env: NodeJS.ProcessEnv): RunPi {
  return async (args) => {
    const { stdout } = await exec("pi", args, { cwd: homedir(), env, encoding: "utf8", timeout: 600_000 });
    return stdout;
  };
}

export const piDevLatest: LatestPi = async () => {
  const response = await fetch("https://pi.dev/api/latest-version", { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) return undefined;
  const { version } = (await response.json()) as { version?: unknown };
  return typeof version === "string" && version.trim() ? version.trim() : undefined;
};

export async function piBehind(run: RunPi, latest: LatestPi, env: NodeJS.ProcessEnv): Promise<PiBehind | undefined> {
  if (env.PI_OFFLINE || env.PI_SKIP_VERSION_CHECK) return undefined;
  try {
    const [installed, newest] = await Promise.all([run(["--version"]).then((out) => out.trim()), latest()]);
    return newest && isNewer(newest, installed) ? { installed, latest: newest } : undefined;
  } catch {
    return undefined;
  }
}

export function isNewer(candidate: string, current: string): boolean {
  const a = semver(candidate);
  const b = semver(current);
  if (!a || !b) return candidate !== current;
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i];
  if (a.pre === b.pre) return false;
  if (!a.pre) return true;
  if (!b.pre) return false;
  return a.pre.localeCompare(b.pre, undefined, { numeric: true }) > 0;
}

function semver(version: string): { core: number[]; pre: string } | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version.trim());
  return match ? { core: match.slice(1, 4).map(Number), pre: match[4] ?? "" } : undefined;
}

export function offerOf({ installed, latest }: PiBehind): ActivityUpdate {
  return { id: `pi-${latest}`, state: "offer", title: `pi ${latest} is available`, detail: `You have ${installed}.`, action: "Update" };
}

export async function updatePi(run: RunPi): Promise<PiUpdate> {
  try {
    const before = (await run(["--version"])).trim();
    await run(["update", "--all", "--no-approve"]);
    const after = (await run(["--version"])).trim();
    return { ok: true, detail: updatedDetail(before, after) };
  } catch (e) {
    return { ok: false, why: failure(e) };
  }
}

export function updatedDetail(before: string, after: string): string {
  const pi = before === after ? `pi ${after} was already the latest. Extensions are updated.` : `pi ${before} → ${after}, extensions updated.`;
  return `${pi} Running pi sessions keep the old version until you restart them.`;
}

function failure(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const { stdout, stderr } = e as Error & { stdout?: string; stderr?: string };
  const output = [stderr, stdout].map((text) => text?.trim()).filter(Boolean).join("\n");
  return output ? `${e.message}\n\n${output}` : e.message;
}
