import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { onMac, onMachine, runWords } from "./machine.ts";

const exec = promisify(execFile);
const refreshMs = 60_000;
type Checkout = { root: string; branch?: string; repo?: string };
type Cached = { at: number; checkout?: Checkout };
const cache = new Map<string, Cached>();

const inspect = `export LC_ALL=C
for dir do
  root=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) || root=
  branch= remotes= defaults=
  if [ -n "$root" ]; then
    branch=$(git -C "$dir" symbolic-ref --quiet HEAD 2>/dev/null) || branch=
    remotes=$(git -C "$dir" remote -v 2>/dev/null) || remotes=
    defaults=$(git -C "$dir" config --get-regexp '^remote\\..*\\.gh-resolved$' 2>/dev/null) || defaults=
  fi
  printf '%s\\0' "$root" "$branch" "$remotes" "$defaults"
done`;

function repository(remote: string): { host: string; name: string } | undefined {
  const scp = /^(?:[^/@:]+@)?([\w.-]+):([^/].*)$/.exec(remote);
  try {
    const url = new URL(scp && !remote.includes("://") ? `ssh://${scp[1]}/${scp[2]}` : remote);
    if (!["https:", "http:", "ssh:", "git:"].includes(url.protocol)) return;
    const host = url.hostname.toLowerCase();
    if (host !== "github.com" && host !== process.env.GH_HOST?.toLowerCase()) return;
    const name = url.pathname.replace(/^\//, "").replace(/\/$/, "").replace(/\.git$/, "");
    if (/^[\w.-]+\/[\w.-]+$/.test(name)) return { host, name };
  } catch {}
  return undefined;
}

export function badgeRepository(remotes: string, defaults: string): string | undefined {
  const preferred = new Map(defaults.split("\n").flatMap(line => {
    const match = /^remote\.(.+)\.gh-resolved\s+(\S+)$/.exec(line);
    return match ? [[match[1], match[2]] as const] : [];
  }));
  const rank = (name: string) => ["origin", "github", "upstream"].indexOf(name) + 1;
  const candidates = remotes.split("\n").flatMap(line => {
    const match = /^(\S+)\s+(\S+) \(fetch\)$/.exec(line);
    const repo = match && repository(match[2]);
    if (!match || !repo) return [];
    const resolved = preferred.get(match[1]);
    const name = resolved && resolved !== "base" ? resolved : repo.name;
    if (!/^[\w.-]+\/[\w.-]+$/.test(name)) return [];
    return [{ name: `${repo.host}/${name}`, rank: rank(match[1]) + (resolved ? 4 : 0) }];
  });
  return candidates.sort((a, b) => b.rank - a.rank)[0]?.name;
}

export function forgetMachinePrs(): void {
  cache.clear();
}

export async function machineCheckouts(cwds: Set<string>, now: number): Promise<Map<string, Checkout | undefined>> {
  const result = new Map<string, Checkout | undefined>();
  const due = new Map<string, { cwd: string; inside: string }[]>();
  for (const cwd of cache.keys()) if (!cwds.has(cwd)) cache.delete(cwd);
  for (const cwd of cwds) {
    const machine = onMachine(cwd);
    if (!machine) continue;
    const cached = cache.get(cwd);
    result.set(cwd, cached?.checkout);
    if (cached && now - cached.at < refreshMs) continue;
    const batch = due.get(machine.machine);
    const row = { cwd, inside: machine.inside };
    if (batch) batch.push(row);
    else due.set(machine.machine, [row]);
  }
  await Promise.all([...due].map(async ([machine, batch]) => {
    try {
      const [bin, ...args] = runWords(machine, ["sh", "-c", inspect, "sh", ...batch.map(row => row.inside)]);
      const { stdout } = await exec(bin, args, { cwd: "/", encoding: "utf8", timeout: 20_000, maxBuffer: 4 << 20 });
      const fields = stdout.split("\0");
      if (fields.length !== 4 * batch.length + 1 || fields.at(-1) !== "") return;
      for (const [i, { cwd }] of batch.entries()) {
        const [root, head, remotes, defaults] = fields.slice(i * 4, i * 4 + 4);
        result.set(cwd, root.startsWith("/") ? {
          root: onMac(machine, root), branch: /^refs\/heads\/(.+)$/.exec(head)?.[1], repo: badgeRepository(remotes, defaults),
        } : undefined);
      }
    } catch {} finally {
      for (const { cwd } of batch) cache.set(cwd, { at: now, checkout: result.get(cwd) });
    }
  }));
  return result;
}
