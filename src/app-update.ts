import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ActivityUpdate } from "./activity.ts";
import { run } from "./git.ts";
import { moveEnv, windowLog } from "./guard.ts";
import { binary } from "./prs.ts";

export type Gh = (args: string[]) => Promise<{ ok: boolean; out: string; err: string }>;
export type Build = { tag: string; commit: string };
export type Newer = Build & { subjects: string[] };

export const buildRepository = "axkirillov/passe";
export const updateCheckMs = 5 * 60_000;
export const builtFile = "build.json";
const subjectsShown = 3;

export const ghRunner: Gh = async (args) => {
  const gh = binary();
  if (!gh) return { ok: false, out: "", err: "GitHub CLI (gh) is not installed." };
  return run(gh, args);
};

export function installerBin(dist = __dirname): string {
  return join(dirname(dist), "bin", "install-build");
}

export function takeoverBin(dist = __dirname): string {
  return join(dirname(dist), "bin", "takeover");
}

function startDetached(bin: string, args: string[]): void {
  const log = openSync(windowLog(process.env), "a");
  try {
    spawn(bin, args, { detached: true, stdio: ["ignore", log, log], env: moveEnv(process.env) }).unref();
  } finally {
    closeSync(log);
  }
}

export function startInstall(tag: string): void {
  startDetached(installerBin(), [tag]);
}

export function startRestart(): void {
  startDetached(takeoverBin(), []);
}

export function builtCommit(dist: string): string | undefined {
  try {
    const { commit } = JSON.parse(readFileSync(join(dist, builtFile), "utf8")) as { commit?: unknown };
    return typeof commit === "string" && commit ? commit : undefined;
  } catch {
    return undefined;
  }
}

export async function latestBuild(gh: Gh): Promise<Build | undefined> {
  const ran = await gh(["api", `repos/${buildRepository}/releases/latest`, "--jq", "{tag: .tag_name, commit: .target_commitish}"]);
  if (!ran.ok) return undefined;
  try {
    const { tag, commit } = JSON.parse(ran.out) as { tag?: unknown; commit?: unknown };
    return typeof tag === "string" && typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit) ? { tag, commit } : undefined;
  } catch {
    return undefined;
  }
}

export async function newerBuild(gh: Gh, built: string | undefined): Promise<Newer | undefined> {
  if (!built) return undefined;
  const latest = await latestBuild(gh);
  if (!latest || latest.commit === built) return undefined;
  const ran = await gh(["api", `repos/${buildRepository}/compare/${built}...${latest.commit}`, "--jq", "{status, messages: [.commits[] | select(.parents | length == 1) | .commit.message]}"]);
  if (!ran.ok) return undefined;
  try {
    const { status, messages } = JSON.parse(ran.out) as { status?: unknown; messages?: unknown };
    if (status !== "ahead" || !Array.isArray(messages)) return undefined;
    const subjects = messages.filter((m): m is string => typeof m === "string").map((m) => m.split("\n")[0].trim()).reverse();
    return { ...latest, subjects };
  } catch {
    return undefined;
  }
}

export function updateOffer(newer: Newer): ActivityUpdate {
  const count = newer.subjects.length;
  const shown = newer.subjects.slice(0, subjectsShown);
  const more = count - shown.length;
  const detail = [...shown, ...(more > 0 ? [`and ${more} more`] : [])].join("\n");
  const title = count ? `A new passe build has ${count} new ${count === 1 ? "commit" : "commits"}` : "A new passe build is out";
  return { id: `build-${newer.commit}`, state: "offer", title, ...(detail ? { detail } : {}), action: "Install" };
}
