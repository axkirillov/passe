import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { NoRoom, requireRoom } from "./checkout-room.ts";
import { endExpo, expoIdentity, readExpo, running } from "./expo.ts";
import { lockLaunch } from "./lifecycle.ts";
import { runTask, type Running, type Started } from "./task.ts";
import { firstLaunchWorkflow } from "./workflow-services.ts";

const checkoutMade = "checkout";
const roomWanted = "no-room";
const attemptFiles = ["failed.md", "handoff-failed", roomWanted, "expo.json", "expo.log", "expo-closed", "expo-feedback"];

export async function recordingCheckout(round: string, create: () => Promise<string>): Promise<string> {
  rmSync(join(round, roomWanted), { force: true });
  try {
    const made = await create();
    writeFileSync(join(round, checkoutMade), made + "\n");
    return made;
  } catch (error) {
    if (error instanceof NoRoom) writeFileSync(join(round, roomWanted), JSON.stringify({ at: error.at, repo: error.repo }) + "\n");
    throw error;
  }
}

export function canRouteAgain(round: string): boolean {
  try {
    if (!existsSync(join(round, "failed.md"))) return false;
    if (["worktree", "ended.md", checkoutMade].some(name => existsSync(join(round, name)))) return false;
    const run = firstLaunchWorkflow(round);
    if (!run) return true;
    const expo = readExpo(round);
    return !!expo && run.admit(expoIdentity(expo)) === undefined;
  } catch { return false; }
}

export function retryRouting(round: string, start: (task: Running) => Started = runTask, room = requireRoom): Started {
  let task: Running;
  let release: (() => void) | undefined;
  try {
    release = lockLaunch(round);
    if (!canRouteAgain(round)) throw new Error("This task can no longer be routed again. Nothing was started.");
    const wanted = join(round, roomWanted);
    if (existsSync(wanted)) {
      const { at, repo } = JSON.parse(readFileSync(wanted, "utf8")) as { at: string; repo: string };
      room(at, repo);
    }
    const { agent, model, effort } = JSON.parse(readFileSync(join(round, "meta.json"), "utf8")) as Running;
    task = { dir: round, agent, model, effort };
    const expo = readExpo(round);
    if (expo) {
      endExpo(expo);
      if (!expo.address && running(expo.pid)) throw new Error("The previous expo is still running. Nothing was started.");
    }
    const archive = join(round, "retried");
    mkdirSync(archive, { recursive: true });
    for (const name of attemptFiles) if (existsSync(join(round, name))) renameSync(join(round, name), join(archive, name));
  } catch (error) {
    return { ok: false, why: error instanceof Error ? error.message : String(error), dir: round };
  } finally { release?.(); }
  return start(task);
}
