import { homedir } from "node:os";

export type Step = {
  label: string;
  at?: number;
  running: boolean;
};

export type Tail = {
  lastWords?: string;
  spokeAt?: number;
  steps: Step[];
  context?: number;
  model?: string;
  provider?: string;
  effort?: string;
  cacheLifeMs?: number;
};

export function condense(text: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const tail = lines.slice(-4).join("\n").replaceAll("**", "");
  return tail.length > 500 ? tail.slice(0, 500) + "…" : tail;
}

export function labelOf(name: string, input: Record<string, unknown>, cwd: string): string {
  const described = input.description;
  if (typeof described === "string" && described.trim()) return clip(described);

  for (const key of ["file_path", "notebook_path", "path", "pattern", "query", "sql", "skill", "url", "command"]) {
    const value = input[key];
    if (typeof value !== "string" || !value.trim()) continue;
    const shown = key.endsWith("path") ? place(value.trim(), cwd) : value;
    return clip(`${verb(name)} ${shown}`);
  }
  return verb(name);
}

function verb(name: string): string {
  const parts = name.split("__");
  return parts[parts.length - 1] || name;
}

function place(path: string, cwd: string): string {
  if (path === cwd) return ".";
  if (cwd && path.startsWith(cwd + "/")) return path.slice(cwd.length + 1);
  const home = homedir();
  const said = home && path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
  if (said.length <= 44) return said;
  const parts = said.split("/").filter((p) => p.length > 0);
  return parts.length > 2 ? "…/" + parts.slice(-2).join("/") : said;
}

function clip(text: string): string {
  const one = text.trim().split("\n")[0].replace(/\s+/g, " ").trim();
  return one.length > 140 ? one.slice(0, 140) + "…" : one;
}

export function when(stamp: string | undefined): number | undefined {
  if (typeof stamp !== "string") return undefined;
  const at = Date.parse(stamp);
  return Number.isNaN(at) ? undefined : at;
}
