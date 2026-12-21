import { diffArrays } from "diff";

export type Change = { from: number; to: number; savedFrom: number; savedTo: number };
export type Edit = { from: number; to: number; insert: string };

export function changes(saved: string, now: string): Change[] {
  const found: Change[] = [];
  let a = 0;
  let b = 0;
  for (const part of diffArrays(saved.split("\n"), now.split("\n"))) {
    const count = part.count ?? part.value.length;
    if (!part.added && !part.removed) {
      a += count;
      b += count;
      continue;
    }
    const last = found.at(-1);
    const change = last && last.to === b && last.savedTo === a ? last : { from: b, to: b, savedFrom: a, savedTo: a };
    if (change !== last) found.push(change);
    if (part.added) change.to = b += count;
    else change.savedTo = a += count;
  }
  return found;
}

export function touches(change: Change, first: number, last: number): boolean {
  if (change.from === change.to) return change.from >= first && change.from <= last + 1;
  return change.from <= last && change.to - 1 >= first;
}

export function restored(saved: string, now: string, first: number, last: number): { text: string; count: number } {
  const lines = now.split("\n");
  const old = saved.split("\n");
  const undone = changes(saved, now).filter((change) => touches(change, first, last));
  for (const change of [...undone].reverse()) lines.splice(change.from, change.to - change.from, ...old.slice(change.savedFrom, change.savedTo));
  return { text: lines.join("\n"), count: undone.length };
}

export function edit(before: string, after: string): Edit | undefined {
  if (before === after) return undefined;
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  let end = 0;
  while (end < before.length - from && end < after.length - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

const keyed = /^(\s*)(?:-\s+)?["']?([A-Za-z_][\w-]*)["']?\s*:/;

export function keyAt(lines: readonly string[], at: number): string | undefined {
  const here = lines[at] ?? "";
  const own = keyed.exec(here);
  if (own) return own[2];
  const limit = here.trim() ? indent(here) : Infinity;
  for (let i = at - 1; i >= 0; i--) {
    const found = keyed.exec(lines[i]);
    if (found && indent(lines[i]) < limit) return found[2];
  }
  return undefined;
}

function indent(line: string): number {
  return line.length - line.trimStart().length;
}
