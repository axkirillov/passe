import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function sessionsDir(): string {
  const q = process.env.RELAY_QUEUE_DIR;
  return q ? join(dirname(q), "sessions") : join(homedir(), ".claude", "sessions");
}

export function projectsDir(): string {
  const q = process.env.RELAY_QUEUE_DIR;
  return q ? join(dirname(q), "projects") : join(homedir(), ".claude", "projects");
}

export function claudeConfigFile(): string {
  const q = process.env.RELAY_QUEUE_DIR;
  return q ? join(dirname(q), "claude.json") : join(homedir(), ".claude.json");
}


