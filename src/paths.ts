import { passeHome } from "./passe-home.ts";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";



export function agentDir(): string {
  const here = typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url));
  return join(here, "..", "agent");
}

export function pluginApiFile(): string {
  return join(agentDir(), "..", "src", "plugin-api.ts");
}

export function rehearsing(): boolean {
  return !!process.env.RELAY_QUEUE_DIR;
}

export function searchPath(path = process.env.PATH): string {
  return [...new Set([join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", ...(path ?? "").split(":")])].join(":");
}

export function taskHome(): string {
  const q = process.env.RELAY_QUEUE_DIR;
  return q ? join(dirname(q), "task") : passeHome(homedir());
}

export function taskRounds(): string {
  return join(taskHome(), "rounds");
}

export function tasksHome(): string {
  return join(taskHome(), "tasks");
}

export function taskDir(id: string): string {
  return join(tasksHome(), id);
}

export function roundDir(id: string): string {
  return join(taskDir(id), "round");
}

export function requestFile(id: string): string {
  return join(taskDir(id), "request.md");
}

export function requestOf(id: string): string {
  return existsSync(requestFile(id)) ? requestFile(id) : join(roundDir(id), "accepted.md");
}

export function logDir(id: string): string {
  return join(taskDir(id), "log");
}

export function artifactsDir(id: string): string {
  return join(taskDir(id), "artifacts");
}

export function conversationsDir(id: string): string {
  return join(taskDir(id), "conversations");
}

export function workflowDir(id: string): string {
  return join(taskDir(id), "workflow");
}

export function roundIds(strict = false): string[] {
  const missing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
  try {
    return readdirSync(tasksHome()).filter((id) => {
      try { return statSync(roundDir(id)).isDirectory(); }
      catch (error) {
        if (strict && !missing(error)) throw error;
        return false;
      }
    });
  } catch (error) {
    if (strict && !missing(error)) throw error;
    return [];
  }
}

export function roundIdOf(round: string): string {
  return basename(round) === "round" ? basename(dirname(round)) : basename(round);
}


export function tornDir(): string {
  return join(taskHome(), "torn");
}

export function inboxDir(): string {
  return join(taskHome(), "inbox");
}

export function parkedDir(): string {
  return join(taskHome(), "parked");
}

export function archivedDir(): string {
  return join(taskHome(), "archived");
}

export function logsDir(): string {
  return join(taskHome(), "logs");
}

export function logAtDir(): string {
  return join(taskHome(), "at");
}

export function workflowsDir(): string {
  return join(taskHome(), "workflows");
}

export function themesDir(): string {
  return join(taskHome(), "themes");
}
