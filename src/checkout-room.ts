import { execFileSync } from "node:child_process";
import { basename } from "node:path";

import { insidePath, onMachine, runWords } from "./machine.ts";

const spareBytes = 512 * 1024 ** 2;
const maxReferenced = 1;
const maxExclusive = 2;
const outOfSpace = /No space left on device|Disk quota exceeded/i;

const probe = [
  'p=$1; while [ ! -e "$p" ] && [ "$p" != / ]; do p=$(dirname "$p"); done',
  'echo "path $(cd "$p" && pwd -P)"',
  'echo "df $(df -Pk "$p" | tail -n 1)"',
  `echo "checkout $(git -C "$2" ls-files --debug 2>/dev/null | awk '$1 == "size:" { s += $2 } END { printf "%.0f", s }')"`,
  "[ -r /proc/self/mountinfo ] && sed 's/^/mount /' /proc/self/mountinfo",
  'for f in /sys/fs/btrfs/*/devices/*; do [ -e "$f" ] && echo "device $f"; done',
  'for f in /sys/fs/btrfs/*/qgroups/0_*/*; do [ -r "$f" ] && echo "qgroup $f $(cat "$f")"; done',
  ":",
].join("; ");

export type Quota = { left: number; limit: number };
export type Room = { diskFree: number; checkout: number; quota?: Quota };

export class NoRoom extends Error {
  readonly at: string;
  readonly repo: string;
  constructor(message: string, at: string, repo: string) {
    super(message);
    this.at = at;
    this.repo = repo;
  }
}

export function readRoom(output: string): Room | undefined {
  const lines = output.split("\n");
  const of = (kind: string) => lines.filter(line => line.startsWith(`${kind} `)).map(line => line.slice(kind.length + 1));
  const disk = /\s(\d+)\s+\d+\s+(-?\d+)\s+(?:\d+%|-)\s/.exec(of("df")[0] ?? "");
  if (!disk || Number(disk[1]) === 0) return undefined;
  const quota = quotaOf(of("path")[0] ?? "/", of("mount"), of("device"), of("qgroup"));
  return { diskFree: Math.max(0, Number(disk[2]) * 1024), checkout: Number(of("checkout")[0]) || 0, ...(quota && { quota }) };
}

function quotaOf(path: string, mounts: string[], devices: string[], groups: string[]): Quota | undefined {
  let found: { point: string; type: string; source: string; options: string } | undefined;
  for (const line of mounts) {
    const [before, after] = line.split(" - ");
    const point = before?.split(" ")[4]?.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(parseInt(code, 8)));
    const [type, source, options] = after?.split(" ") ?? [];
    if (!point || !type || !source || !options) continue;
    const holds = point === "/" || path === point || path.startsWith(`${point}/`);
    if (holds && point.length >= (found?.point.length ?? 0)) found = { point, type, source, options };
  }
  const subvolume = found?.type === "btrfs" ? /(?:^|,)subvolid=(\d+)(?:,|$)/.exec(found.options)?.[1] : undefined;
  if (!found || !subvolume) return undefined;
  const device = devices.find(file => basename(file) === basename(found.source));
  const filesystems = new Set(groups.map(line => line.split("/")[4]));
  const filesystem = device?.split("/")[4] ?? (filesystems.size === 1 ? [...filesystems][0] : undefined);
  const prefix = `/sys/fs/btrfs/${filesystem}/qgroups/0_${subvolume}/`;
  const values = new Map(groups.filter(line => line.startsWith(prefix)).map(line => {
    const [name, value] = line.slice(prefix.length).split(" ");
    return [name, Number(value)];
  }));
  const flags = values.get("limit_flags") ?? 0;
  const limits = ([[maxReferenced, "referenced"], [maxExclusive, "exclusive"]] as const).flatMap(([flag, name]) => {
    const limit = values.get(`max_${name}`);
    const used = values.get(name);
    return flags & flag && limit !== undefined && used !== undefined ? [{ limit, left: Math.max(0, limit - used) }] : [];
  });
  return limits.sort((a, b) => a.left - b.left)[0];
}

export function roomFor(at: string, repo: string): Room | undefined {
  const argv = ["sh", "-c", probe, "sh", insidePath(at), insidePath(repo)];
  try {
    const machine = onMachine(at)?.machine;
    const [bin, ...args] = machine ? runWords(machine, argv) : argv;
    return readRoom(execFileSync(bin!, args, { encoding: "utf8", timeout: 30_000, maxBuffer: 2 ** 24, stdio: ["ignore", "pipe", "ignore"] }));
  } catch { return undefined; }
}

export function shortage({ diskFree, checkout, quota }: Room): string | undefined {
  const needed = checkout + spareBytes;
  return Math.min(diskFree, quota?.left ?? Infinity) < needed ? `This checkout needs about ${size(needed)}.` : undefined;
}

export function describeRoom({ diskFree, quota }: Room): string {
  if (!quota) return `The disk has ${size(diskFree)} free.`;
  return `The Btrfs quota has ${size(quota.left)} left of ${size(quota.limit)}. The disk has ${size(diskFree)} free, but the quota applies as well.`;
}

function size(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let at = 0;
  while (bytes >= 1024 && at < units.length - 1) { bytes /= 1024; at++; }
  return `${at === 0 ? bytes : bytes.toFixed(1)} ${units[at]}`;
}

function noRoom(at: string, repo: string, parts: (string | undefined)[]): NoRoom {
  const machine = onMachine(at)?.machine;
  return new NoRoom([`Not enough space for a new worktree${machine ? ` on ${machine}` : ""}.`, ...parts, "Free some space, then try again."].filter(Boolean).join(" "), at, repo);
}

export function requireRoom(at: string, repo: string, read = roomFor): void {
  const room = read(at, repo);
  const short = room && shortage(room);
  if (short) throw noRoom(at, repo, [describeRoom(room), short, "No worktree or branch was created."]);
}

export function checkoutFailure(error: unknown, at: string, repo: string, left: string | undefined, read = roomFor): unknown {
  const said = String((error as { stderr?: string }).stderr ?? "").trim() || String(error);
  if (!outOfSpace.test(said)) return error;
  const room = read(at, repo);
  return noRoom(at, repo, [room && describeRoom(room), `Git stopped: ${said.split("\n").find(line => outOfSpace.test(line))!.trim()}.`, left]);
}
