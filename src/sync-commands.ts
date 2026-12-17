import childProcess from "node:child_process";
import { readFile } from "node:fs/promises";
import { SourceMap, syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { getCallSites } from "node:util";

const tools = new Set(["git", "tmux", "zellij", "passe-session-host", "orb", "orbctl", "ps", "lsof", "gh", "node", "osascript", "sh", "bash", "zsh", "env"]);
const methods = ["execFileSync", "execSync", "spawnSync"] as const;
const maxGroups = 48;
const maxReported = 6;

type Position = [number, number];
type Group = { tool: string; sites: Position[]; calls: number; ms: number; longestMs: number };

export class CommandWindow {
  private calls = 0;
  private ms = 0;
  private groups = new Map<string, Group>();

  add(tool: string, sites: Position[], ms: number) {
    this.calls++;
    this.ms += ms;
    const key = `${tool}:${sites.join(";")}`;
    let group = this.groups.get(key);
    if (!group) {
      if (this.groups.size >= maxGroups) return;
      group = { tool, sites, calls: 0, ms: 0, longestMs: 0 };
      this.groups.set(key, group);
    }
    group.calls++;
    group.ms += ms;
    group.longestMs = Math.max(group.longestMs, ms);
  }

  report(map?: SourceMap) {
    const top = [...this.groups.values()].sort((a, b) => b.ms - a.ms).slice(0, maxReported);
    return { calls: this.calls, ms: Math.round(this.ms), top: top.map(g => ({
      tool: g.tool, calls: g.calls, ms: Math.round(g.ms), longestMs: Math.round(g.longestMs),
      sites: g.sites.map(site => location(site, map)),
    })) };
  }

  clear() {
    this.calls = this.ms = 0;
    this.groups.clear();
  }
}

function location([line, column]: Position, map?: SourceMap): string {
  const entry = map?.findEntry(line - 1, column - 1);
  if (entry && "originalSource" in entry) {
    const src = /^(?:\.\.\/)?(src\/[\w.-]+\.ts|plugins\/[\w-]+\/[\w.-]+\.ts)$/.exec(entry.originalSource);
    if (src) return `${src[1]}:${entry.originalLine + 1}`;
  }
  return `passe.cjs:${line}:${column}`;
}

export async function commandSourceMap(bundle: string): Promise<SourceMap | undefined> {
  try { return new SourceMap(JSON.parse(await readFile(`${bundle}.map`, "utf8"))); }
  catch { return undefined; }
}

export function observeSyncCommands(bundle: string, window: CommandWindow) {
  const url = pathToFileURL(bundle).href;
  let inside = false;
  const restore: (() => void)[] = [];
  for (const method of methods) {
    const original = childProcess[method];
    const observed = new Proxy(original, {
      apply(target, receiver, args) {
        if (inside) return Reflect.apply(target, receiver, args);
        inside = true;
        const start = performance.now();
        try { return Reflect.apply(target, receiver, args); }
        finally {
          const ms = performance.now() - start;
          try {
            const binary = method !== "execSync" && typeof args[0] === "string" ? basename(args[0]) : "";
            const tool = method === "execSync" ? "shell" : tools.has(binary) ? binary : "other";
            const sites = getCallSites(40, { sourceMap: false }).slice(1)
              .filter(frame => frame.scriptName === bundle || frame.scriptName === url).slice(0, 12)
              .map((frame): Position => [frame.lineNumber, frame.columnNumber]);
            window.add(tool, sites, ms);
          } catch {} finally { inside = false; }
        }
      },
    });
    Object.defineProperty(childProcess, method, { value: observed });
    restore.push(() => {
      if (childProcess[method] === observed) Object.defineProperty(childProcess, method, { value: original });
    });
  }
  syncBuiltinESMExports();
  return () => { for (const reset of restore) reset(); syncBuiltinESMExports(); };
}
