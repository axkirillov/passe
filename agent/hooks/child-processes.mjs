import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function parseStatPpid(stat) {
  const close = stat.lastIndexOf(")");
  if (close === -1) return undefined;
  const fields = stat.slice(close + 1).trim().split(/\s+/);
  const ppid = Number(fields[1]);
  return Number.isInteger(ppid) ? ppid : undefined;
}

export function hasProcChild(pid, procRoot = "/proc") {
  const tasksDir = join(procRoot, String(pid), "task");
  let checkedChildrenFiles = false;
  try {
    for (const tid of readdirSync(tasksDir)) {
      try {
        const text = readFileSync(join(tasksDir, tid, "children"), "utf8");
        checkedChildrenFiles = true;
        if (text.trim().length > 0) return true;
      } catch {}
    }
  } catch {}
  if (checkedChildrenFiles) return false;

  let entries;
  try {
    entries = readdirSync(procRoot);
  } catch {
    return false;
  }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(join(procRoot, name, "stat"), "utf8");
      if (parseStatPpid(stat) === pid) return true;
    } catch {}
  }
  return false;
}

export function hasPsChild(output, pid, ignorePid) {
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (!match) continue;
    const childPid = Number(match[1]);
    const ppid = Number(match[2]);
    if (childPid !== ignorePid && ppid === pid) return true;
  }
  return false;
}

export function hasChildProcesses(pid = process.pid, platform = process.platform) {
  if (platform === "linux") return hasProcChild(pid);
  try {
    const output = execFileSync("sh", ["-c", "echo $$; exec ps -Ao pid=,ppid="], {
      encoding: "utf8",
      timeout: 2_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const newline = output.indexOf("\n");
    if (newline === -1) return false;
    const selfPid = Number(output.slice(0, newline).trim());
    if (!Number.isInteger(selfPid)) return false;
    return hasPsChild(output.slice(newline + 1), pid, selfPid);
  } catch {
    return false;
  }
}

export function watchChildExit(onCleared, { intervalMs = 2_000, hasChildren = hasChildProcesses } = {}) {
  const timer = setInterval(() => {
    if (hasChildren()) return;
    clearInterval(timer);
    onCleared();
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
