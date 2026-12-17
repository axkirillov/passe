import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function piSessionsDir(): string {
  const q = process.env.RELAY_QUEUE_DIR;
  if (q) return join(dirname(q), "pi-sessions");
  const named = process.env.PI_CODING_AGENT_SESSION_DIR;
  if (named) return named === "~" ? homedir() : named.startsWith("~/") ? join(homedir(), named.slice(2)) : named;
  const agent = process.env.PI_CODING_AGENT_DIR;
  if (agent) return join(agent === "~" ? homedir() : agent.startsWith("~/") ? join(homedir(), agent.slice(2)) : agent, "sessions");
  return join(homedir(), ".pi", "agent", "sessions");
}

export function piStateDir(): string {
  const q = process.env.RELAY_QUEUE_DIR;
  if (q) return join(dirname(q), "pi-state");
  const agent = process.env.PI_CODING_AGENT_DIR;
  if (agent) return join(expand(agent), "passe-state");
  return join(homedir(), ".pi", "agent", "passe-state");
}

export function piSettingsFile(): string {
  const q = process.env.RELAY_QUEUE_DIR;
  if (q) return join(dirname(q), "pi-settings.json");
  const agent = process.env.PI_CODING_AGENT_DIR;
  if (agent) return join(expand(agent), "settings.json");
  return join(homedir(), ".pi", "agent", "settings.json");
}

function expand(path: string): string {
  if (path === "~") return homedir();
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

export function piTrustFile(): string {
  const q = process.env.RELAY_QUEUE_DIR;
  if (q) return join(dirname(q), "pi-trust.json");
  const agent = process.env.PI_CODING_AGENT_DIR;
  if (agent) return join(expand(agent), "trust.json");
  return join(homedir(), ".pi", "agent", "trust.json");
}

