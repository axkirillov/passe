import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { prLookup, type Pr } from "./prs.ts";

type Rows = Record<"sessions" | "parked" | "scheduled", readonly { cwd: string; pr?: Pr; prs?: Pr[] }[]>;

export function prLinkReporter(file: string) {
  const temporary = `${file}.${process.pid}`;
  let published: string | undefined;
  let writing = false;
  let warned = false;
  return async (line: Rows): Promise<void> => {
    if (writing) return;
    const rows = (["sessions", "parked", "scheduled"] as const).flatMap(group => line[group].map(row => ({
      group, cwd: row.cwd, displayed: row.pr?.number ?? null, ...(row.prs
        ? { lookup: "plugin", resolved: row.prs.map(pr => pr.number) }
        : prLookup(row.cwd)),
    })).sort((a, b) => a.cwd.localeCompare(b.cwd)));
    const snapshot = JSON.stringify(rows);
    if (snapshot === published) return;
    writing = true;
    try {
      if (published === undefined) await mkdir(dirname(file), { recursive: true });
      await writeFile(temporary, JSON.stringify({ changedAt: new Date().toISOString(), rows }) + "\n", { mode: 0o600 });
      await rename(temporary, file);
      published = snapshot;
      warned = false;
    } catch {
      if (!warned) process.stderr.write(`passe: could not publish PR link diagnostics to ${file}\n`);
      warned = true;
    } finally {
      writing = false;
    }
  };
}
