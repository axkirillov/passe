import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { taskOf } from "./about.ts";
import { lockFolder } from "./folder-lock.ts";
import { insidePath, onMac, onMachine } from "./machine.ts";
import { taskHome } from "./paths.ts";

export function reserveDestination(cwd: string) {
  const root = join(taskHome(), "launches");
  mkdirSync(root, { recursive: true });
  const key = createHash("sha256").update(JSON.stringify([onMachine(cwd)?.machine, taskOf(cwd)])).digest("hex");
  return lockFolder(root, key + ".lock", "A launch in this worktree");
}

export function checkedOutBranch(cwd: string) {
  try {
    const link = /^gitdir: (.+)$/m.exec(readFileSync(join(cwd, ".git"), "utf8"));
    if (!link) return;
    const machine = onMachine(cwd);
    const dir = resolve(insidePath(cwd), link[1]);
    const head = readFileSync(join(machine ? onMac(machine.machine, dir) : dir, "HEAD"), "utf8");
    return /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1];
  } catch { return; }
}
