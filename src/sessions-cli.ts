import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import { all as archivedRecords } from "./archived.ts";
import { bodyOf } from "./front-matter.ts";
import { clock, location, scan, type Line } from "./line.ts";
import { withWorkflows } from "./line-workflows.ts";
import { requestOf } from "./paths.ts";
import { roundsByTree } from "./log.ts";
import { taskIdFor } from "./task-history.ts";
import { ago } from "./wake-times.ts";
import { allRecords, readJournal, type JournalLine, type SessionRecord } from "./session-record.ts";
import { onMachine } from "./machine.ts";

export const states = ["running", "gone", "parked", "archived", "closed", "unconfirmed"] as const;
export type State = (typeof states)[number];
export type Listed = { state: State; repo?: string; worktree: string; cwd: string; at?: number; task?: string; note?: string };

const usage = `usage: passe sessions [${states.join("|")}]...`;
const journalUsage = "usage: passe sessions --journal [<worktree>]";

const help = [
  usage,
  "",
  "Lists sessions and the task each one worked on. Name states to list only those; name none for all.",
  "",
  "  running   live in tmux, as passe --print sees them",
  "  gone      was open, but its process died without parking or archiving; passe offers it back under WAS OPEN",
  "  parked    parked or scheduled, waiting to be brought back",
  "  archived  ended, worktree removed; restorable from the task's page",
  "  closed    in the Bin, kept for 7 days",
  "  unconfirmed   the first session did not report ready; see Activity for recovery",
  "",
  "Each session is a block:",
  "",
  "  <state>  <repository>/<worktree>  <how long ago it started, was last seen, parked or ended>",
  "    cwd   <worktree path; gone for archived and closed sessions>",
  "    task  <task id under ~/.task/tasks>  <first line of its request.md>",
  "    note  <the note it left, when it left one>",
  "",
  journalUsage,
  "",
  "Prints the record passe keeps of each session it saw in that worktree (this one when none is named), and every change of its state.",
];

export function sessionsFromCli(args: string[], say: (line: string) => void = console.log, gather = gatherSessions, now = Date.now()): number {
  if (args.some((arg) => arg === "--help" || arg === "-h")) {
    for (const line of help) say(line);
    return 0;
  }
  if (args[0] === "--journal") {
    if (args.length > 2) throw new Error(journalUsage);
    for (const line of journalLines(args[1] ?? process.cwd(), allRecords(), readJournal)) say(line);
    return 0;
  }
  if (args.some((arg) => !(states as readonly string[]).includes(arg))) throw new Error(usage);
  const wanted = new Set(args.length ? args : states);
  for (const line of sessionLines(gather().filter((row) => wanted.has(row.state)), titleOf, now)) say(line);
  return 0;
}

export function sessionLines(rows: Listed[], title: (task: string) => string | undefined, now: number): string[] {
  return rows.flatMap((row) => {
    const age = row.at === undefined ? "" : `  ${ago(now - row.at)} ago`;
    const named = row.task ? title(row.task) : undefined;
    return [
      `${row.state}  ${row.repo ? `${row.repo}/` : ""}${row.worktree}${age}`,
      `  cwd   ${row.cwd}`,
      ...(row.task ? [`  task  ${row.task}${named ? `  ${named}` : ""}`] : []),
      ...(row.note ? [`  note  ${row.note}`] : []),
    ];
  });
}

export const briefDays = 3;
export const briefEndedLimit = 25;
const briefNote = 300;
const open = new Set<State>(["running", "gone", "parked", "unconfirmed"]);

export function briefSessionLines(rows: Listed[], title: (task: string) => string | undefined, now: number, days = briefDays, endedLimit = briefEndedLimit): string[] {
  const openRows = rows.filter((row) => open.has(row.state));
  const recentEnded = rows.filter((row) => !open.has(row.state) && row.at !== undefined && now - row.at <= days * 86_400_000);
  const keptEnded = recentEnded.length > endedLimit
    ? [...recentEnded].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, endedLimit)
    : recentEnded;
  const kept = [...openRows, ...keptEnded];
  const lines = kept.flatMap((row) => {
    const age = row.at === undefined ? "" : `  ${ago(now - row.at)} ago`;
    const named = row.task ? title(row.task) : undefined;
    const note = open.has(row.state) && row.note ? row.note.replace(/\s+/g, " ") : undefined;
    return [
      `${row.state}  ${row.repo ? `${row.repo}/` : ""}${row.worktree}${age}${named ? `  ${named}` : ""}`,
      ...(note ? [`  note  ${note.length > briefNote ? `${note.slice(0, briefNote - 1)}…` : note}`] : []),
    ];
  });
  const left = rows.length - kept.length;
  if (!left) return lines;
  const note = recentEnded.length > endedLimit
    ? `(${left} older archived or closed sessions are left out.)`
    : `(${left} archived or closed sessions older than ${days} days are left out.)`;
  return [...lines, note];
}

export function briefSessions(now = Date.now()): string[] {
  return briefSessionLines(gatherSessions(), titleOf, now);
}

export function journalLines(worktree: string, records: readonly SessionRecord[], journal: (id: string) => JournalLine[]): string[] {
  const path = resolve(worktree);
  const here = records
    .filter((record) => record.run.worktree === path || (record.run.machine !== undefined && onMachine(record.run.worktree)?.inside === path))
    .sort((a, b) => a.run.startedAt - b.run.startedAt);
  if (!here.length) return [`passe has no session record for ${path}.`];
  return here.flatMap((record) => [
    `${record.id}  ${record.agent}  ${record.state}${record.reason ? ` (${record.reason})` : ""}  ${record.origin}${record.task ? `  task ${record.task}` : ""}${record.previous ? `  after ${record.previous}` : ""}`,
    ...journal(record.id).map((line) =>
      `  ${clock(line.at)}  ${line.from ?? "—"} → ${line.to ?? "—"}  ${line.cause}  by ${line.by}${line.refused ? `  refused: ${line.refused}` : ""}${line.detail ? `  ${JSON.stringify(line.detail)}` : ""}`),
  ]);
}

export function gatherSessions(line: Line = withWorkflows(scan())): Listed[] {
  const running: Listed[] = line.sessions
    .map((session) => ({ state: "running", repo: session.repo, worktree: session.worktree, cwd: session.cwd, at: session.startedAt, task: taskIdFor(session) }));
  const gone: Listed[] = line.gone
    .map((one) => ({ state: "gone", repo: one.repo, worktree: one.worktree, cwd: one.cwd, at: one.seenAt, task: taskIdFor(one), note: one.why }));
  const parked: Listed[] = [...line.parked, ...line.scheduled]
    .map((one) => ({ state: "parked", repo: one.repo, worktree: one.worktree, cwd: one.cwd, at: one.parkedAt, task: taskFrom(one.task), note: one.note }));
  const ended: Listed[] = archivedRecords()
    .map((one) => ({ state: one.binned ? "closed" : "archived", repo: one.repo, worktree: one.worktree, cwd: one.cwd, at: one.archivedAt, task: taskFrom(one.task), note: one.note }));
  const unconfirmed: Listed[] = (line.firstLaunches ?? []).map(({ task, cwd, detail }) => ({ state: "unconfirmed", task, cwd, ...location(cwd), note: detail }));
  return [...running, ...gone, ...unconfirmed, ...parked, ...ended];
}

export function openSessionRequests(line: Pick<Line, "sessions" | "parked" | "scheduled">): string[] {
  const roundOf = roundsByTree();
  const tasks = [
    ...line.sessions.map(session => taskIdFor(session, roundOf)),
    ...line.parked.map(row => taskFrom(row.task)),
    ...line.scheduled.map(row => taskFrom(row.task)),
  ];
  return tasks.flatMap(task => {
    if (!task) return [];
    try { return [readFileSync(requestOf(task), "utf8")]; }
    catch { return []; }
  });
}

function taskFrom(request: string | undefined): string | undefined {
  return request ? basename(dirname(request)) : undefined;
}

function titleOf(task: string): string | undefined {
  try {
    const first = bodyOf(readFileSync(requestOf(task), "utf8")).split("\n").map((line) => line.trim()).find(Boolean);
    return first && first.length > 120 ? `${first.slice(0, 119)}…` : first;
  } catch { return undefined; }
}
