import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ActivityUpdate } from "./activity.ts";
import { run } from "./git.ts";
import { moveEnv, windowLog } from "./guard.ts";
import { binary } from "./prs.ts";
import { buildRepository, latestBuildArgs, parsePublishedBuild, type Build } from "./published-build.ts";

export { buildRepository, type Build } from "./published-build.ts";
export type Gh = (args: string[]) => Promise<{ ok: boolean; out: string; err: string }>;
export type Newer = Build & { subjects: string[] };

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

export function startDetached(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const log = openSync(windowLog(process.env), "a");
    try {
      const child = spawn(bin, args, { detached: true, stdio: ["ignore", log, log], env: moveEnv(process.env) });
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`${bin} stopped with ${signal ?? `exit code ${code}`}. See ${windowLog(process.env)} for details.`));
      });
      child.unref();
    } finally { closeSync(log); }
  });
}

export function startInstall(tag: string): Promise<void> {
  return startDetached(installerBin(), [tag]);
}

export function startRestart(): void {
  void startDetached(takeoverBin(), []).catch(error => process.stderr.write(`passe: restart failed: ${error}\n`));
}

export function builtCommit(dist: string): string | undefined {
  try {
    const { commit } = JSON.parse(readFileSync(join(dist, builtFile), "utf8")) as { commit?: unknown };
    return typeof commit === "string" && commit ? commit : undefined;
  } catch {
    return undefined;
  }
}

export type BuildCheck = { state: "current" } | { state: "available"; build: Newer } | { state: "failed"; why: string };

export async function newerBuild(gh: Gh, built: string | undefined): Promise<BuildCheck> {
  if (!built) return { state: "failed", why: "This passe has no build commit." };
  try {
    const release = await gh(latestBuildArgs);
    if (!release.ok) return { state: "failed", why: "GitHub CLI could not fetch the latest release." };
    const latest = parsePublishedBuild(release.out);
    if (!latest) return { state: "failed", why: "The latest release has no valid build tag and commit." };
    if (latest.commit === built) return { state: "current" };
    const ran = await gh(["api", `repos/${buildRepository}/compare/${built}...${latest.commit}`, "--jq", "{status, messages: [.commits[] | select(.parents | length == 1) | .commit.message]}"]);
    if (!ran.ok) return { state: "failed", why: "GitHub CLI could not compare the two builds." };
    const { status, messages } = JSON.parse(ran.out) as { status?: unknown; messages?: unknown };
    if (status === "behind" || status === "identical") return { state: "current" };
    if (status === "diverged") return { state: "failed", why: "The installed and published builds have diverged." };
    if (status !== "ahead" || !Array.isArray(messages) || !messages.every(m => typeof m === "string")) {
      return { state: "failed", why: "GitHub returned an invalid build comparison." };
    }
    const subjects = messages.map(m => m.split("\n")[0].trim()).reverse();
    return { state: "available", build: { ...latest, subjects } };
  } catch {
    return { state: "failed", why: "The GitHub release check could not be completed." };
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
