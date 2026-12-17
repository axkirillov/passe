import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";

import { name, opened as stampOf, rounds as filed, stamped, taskOf, tilde } from "./about.ts";
import { ago, clock } from "./line.ts";
import { roundDir, roundIds } from "./paths.ts";
import { relayHome } from "@axkirillov/relay-contract/paths";
import { worktreeSpellings } from "./worktree.ts";
import { torn, type End } from "./torn.ts";
import { turns } from "./turns.ts";

export type Wait = {
  id: string;
  opened: number;
  touched?: number;
  answered?: number;
  abandoned?: number;
  waited: number;
  behind: number;
  alone: number;
  typing: number;
  unplaced: number;
  offHours: number;
};

export type Head = { round: string; accepted: number; ready?: number };

export type Timing = {
  task: string;
  name: string;
  head?: Head;
  ended?: number;
  from: number;
  to: number;
  span: number;
  rounds: Wait[];
  answered: number;
  gaveUp: number;
  open: number;
  guessed: number;
  waited: number;
  across: number;
  behind: number;
  alone: number;
  typing: number;
  unplaced: number;
  offHours: number;
  agent: number;
  working: number;
  idle: number;
  heard: number;
};

type Meta = { opened?: number; accepted?: number; abandoned?: number };

type Span = { id: string; opened: number; end: number };

type Window = { start: number; end: number };

const hoursFrom = 8;
const hoursTo = 19;

export const capped = 20;

export function spellings(task: string): string[] {
  const named = worktreeSpellings();
  const under = named.find((root) => task.startsWith(root + sep));
  if (under === undefined) return [task];
  const tail = task.slice(under.length);
  return [task, ...named.filter((root) => root !== under).map((root) => root + tail)];
}

function marked(task: string): End | null {
  for (const one of spellings(task)) {
    const mark = torn(one);
    if (mark !== null) return mark;
  }
  return null;
}

export function filedAs(where: string): string {
  const task = taskOf(where);
  return spellings(task).find((one) => filed(one).length > 0) ?? task;
}

export function timing(now: () => number, task: string, birth: Birth = birthOnDisk): Timing {
  const rounds: Wait[] = [];
  for (const entry of filed(task)) {
    const read = meta(join(relayHome(), entry.id, "meta.json"));
    const opened = read?.opened ?? entry.at.getTime();
    rounds.push({
      id: entry.id,
      opened,
      touched: birth(join(relayHome(), entry.id, "draft.md")),
      answered: read?.accepted,
      abandoned: read?.abandoned,
      waited: read?.accepted === undefined ? 0 : Math.max(0, read.accepted - opened),
      behind: 0,
      alone: 0,
      typing: 0,
      unplaced: 0,
      offHours: 0,
    });
  }

  const answered = rounds.filter((round) => round.answered !== undefined);
  if (answered.length > 0) {
    const windows = answered
      .map((round) => ({ start: round.opened, end: touch(round) }))
      .filter((window) => window.end > window.start);
    const queued = queue(windows);
    for (const round of answered) {
      if (round.touched === undefined) {
        round.unplaced = round.waited;
      } else {
        const first = touch(round);
        const ahead = queued.filter((other) => other.id !== round.id && other.opened < round.opened);
        round.behind = covered(round.opened, first, ahead);
        round.alone = Math.max(0, first - round.opened - round.behind);
        round.typing = Math.max(0, round.answered! - first);
      }
      round.offHours = Math.max(0, round.waited - inHours(round.opened, round.answered!));
    }
  }

  const opened = rounds.length > 0 ? Math.min(...rounds.map((round) => round.opened)) : undefined;
  const head = joined(task, opened ?? now(), birth);
  const ended = marked(task)?.at;
  const last =
    rounds.length > 0
      ? Math.max(...rounds.map((round) => round.answered ?? round.abandoned ?? round.opened))
      : undefined;
  const from = head?.accepted ?? opened ?? now();
  const to = ended ?? last ?? now();
  const span = Math.max(0, to - from);
  const waits = answered.map((round) => ({ id: round.id, opened: round.opened, end: round.answered! }));
  const waited = covered(from, to, waits);
  const mine = gaps(from, to, waits);
  const ran = turns(spellings(task), from).map((turn) => ({ id: "", opened: turn.start, end: turn.end }));
  const heard = ran.length;
  const working = mine.reduce((total, window) => total + covered(window.start, window.end, ran), 0);

  return {
    task,
    name: name(task),
    head,
    ended,
    from,
    to,
    span,
    rounds,
    answered: answered.length,
    gaveUp: rounds.filter((round) => round.abandoned !== undefined).length,
    open: rounds.filter((round) => round.answered === undefined && round.abandoned === undefined).length,
    guessed: answered.filter((round) => round.touched === undefined).length,
    waited,
    across: sum(rounds, (round) => round.waited),
    behind: sum(rounds, (round) => round.behind),
    alone: sum(rounds, (round) => round.alone),
    typing: sum(rounds, (round) => round.typing),
    unplaced: sum(rounds, (round) => round.unplaced),
    offHours: sum(rounds, (round) => round.offHours),
    agent: Math.max(0, span - waited),
    working,
    idle: Math.max(0, Math.max(0, span - waited) - working),
    heard,
  };
}

function sum(rounds: Wait[], of: (round: Wait) => number): number {
  return rounds.reduce((total, round) => total + of(round), 0);
}

function touch(round: Wait): number {
  const end = round.answered ?? round.opened;
  return Math.min(Math.max(round.touched ?? end, round.opened), Math.max(round.opened, end));
}

export function queue(windows: Window[]): Span[] {
  if (windows.length === 0) return [];
  let names: string[];
  try {
    names = readdirSync(relayHome());
  } catch {
    return [];
  }
  const out: Span[] = [];
  for (const id of names) {
    if (!stamped(id)) continue;
    const named = stampOf(id).getTime();
    if (!reaches(windows, named, Infinity)) continue;
    const file = join(relayHome(), id, "meta.json");
    let mtimeMs: number;
    try {
      mtimeMs = statSync(file).mtimeMs;
    } catch {
      continue;
    }
    if (!reaches(windows, named, mtimeMs)) continue;
    const read = meta(file);
    const end = read?.accepted ?? read?.abandoned;
    if (read?.opened === undefined || end === undefined) continue;
    out.push({ id, opened: read.opened, end });
  }
  return out;
}

function reaches(windows: Window[], from: number, to: number): boolean {
  return windows.some((window) => window.start <= to && window.end >= from);
}

function covered(from: number, to: number, by: Span[]): number {
  if (to <= from) return 0;
  const clipped = by
    .map((span) => ({ start: Math.max(from, span.opened), end: Math.min(to, span.end) }))
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start);
  let total = 0;
  let at = from;
  for (const span of clipped) {
    if (span.end <= at) continue;
    total += span.end - Math.max(at, span.start);
    at = span.end;
  }
  return total;
}

function gaps(from: number, to: number, by: Span[]): Window[] {
  if (to <= from) return [];
  const clipped = by
    .map((span) => ({ start: Math.max(from, span.opened), end: Math.min(to, span.end) }))
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start);
  const out: Window[] = [];
  let at = from;
  for (const span of clipped) {
    if (span.start > at) out.push({ start: at, end: span.start });
    at = Math.max(at, span.end);
  }
  if (to > at) out.push({ start: at, end: to });
  return out;
}

export function inHours(from: number, to: number): number {
  let total = 0;
  for (let day = new Date(from); day.getTime() < to; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
    if (day.getDay() === 0 || day.getDay() === 6) continue;
    const open = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hoursFrom).getTime();
    const shut = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hoursTo).getTime();
    const start = Math.max(from, open);
    const end = Math.min(to, shut);
    if (end > start) total += end - start;
  }
  return total;
}

function joined(task: string, before: number, birth: Birth): Head | undefined {
  const names = roundIds();
  const base = basename(task);
  const paths = new Set(spellings(task));
  let best: Head | undefined;
  for (const id of names) {
    const session = join(roundDir(id), "session");
    if (!claims(roundDir(id), base, paths)) continue;
    const accepted = meta(join(roundDir(id), "meta.json"))?.accepted;
    if (accepted === undefined || accepted > before) continue;
    if (best !== undefined && best.accepted >= accepted) continue;
    best = { round: id, accepted, ready: birth(session) };
  }
  return best;
}

function claims(dir: string, base: string, paths: Set<string>): boolean {
  const written = line(join(dir, "worktree"));
  if (written !== undefined) return paths.has(written);
  return line(join(dir, "session")) === base;
}

function line(file: string): string | undefined {
  try {
    const read = readFileSync(file, "utf8").trim();
    return read === "" ? undefined : read;
  } catch {
    return undefined;
  }
}

function meta(file: string): Meta | null {
  let read: Record<string, unknown>;
  try {
    read = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  return { opened: when(read.opened), accepted: when(read.accepted), abandoned: when(read.abandoned) };
}

function when(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : undefined;
}

export type Birth = (file: string) => number | undefined;

function birthOnDisk(file: string): number | undefined {
  try {
    const at = statSync(file).birthtimeMs;
    return at > 0 ? at : undefined;
  } catch {
    return undefined;
  }
}

export function plainTiming(time: Timing, at: number): string {
  const lines = [`PASSE TIME — ${time.name}`, `  ${tilde(time.task)}`, ""];

  if (time.head === undefined) {
    lines.push(
      `  ${"accepted (⌘N)".padEnd(15)}unknown — no ~/.task round names this worktree, so the span starts at its first document`,
      `  ${"ready".padEnd(15)}unknown`,
    );
  } else {
    lines.push(
      `  ${"accepted (⌘N)".padEnd(15)}${clock(time.head.accepted)}, ${ago(at - time.head.accepted)} ago — ${time.head.round}`,
      time.head.ready === undefined
        ? `  ${"ready".padEnd(15)}unknown — that round wrote no session file`
        : `  ${"ready".padEnd(15)}${clock(time.head.ready)}, ${ago(time.head.ready - time.head.accepted)} later`,
    );
  }
  lines.push(
    time.ended === undefined
      ? `  ${"torn down".padEnd(15)}unknown — no mark, so the span runs to the last document`
      : `  ${"torn down".padEnd(15)}${clock(time.ended)}, ${ago(at - time.ended)} ago`,
  );

  if (time.rounds.length === 0) {
    lines.push("", "  no documents in relay's ledger for this task, so there are no hours to place.");
    return lines.join("\n");
  }

  lines.push(
    `  ${"span".padEnd(15)}${ago(time.span)}`,
    "",
    `  ${"waiting on you".padEnd(29)}${ago(time.waited).padStart(8)}${share(time.waited, time.span).padStart(6)} of the span` +
      (time.across > time.waited
        ? ` — ${ago(time.across)} added up over the documents, which overlap, and that sum is what the buckets below cut`
        : ""),
    `    ${"queued behind others".padEnd(27)}${ago(time.behind).padStart(8)}${share(time.behind, time.across).padStart(6)} of the wait`,
    `    ${"yours alone".padEnd(27)}${ago(time.alone).padStart(8)}${share(time.alone, time.across).padStart(6)} of the wait`,
    `    ${"typing".padEnd(27)}${ago(time.typing).padStart(8)}${share(time.typing, time.across).padStart(6)} of the wait`,
    ...(time.guessed > 0
      ? [
          `    ${"unplaced".padEnd(27)}${ago(time.unplaced).padStart(8)}${share(time.unplaced, time.across).padStart(6)} of the wait — ${count(time.guessed, "document")} saved no draft, so nothing says where these hours went`,
        ]
      : []),
    `    ${`outside Mon–Fri ${pad(hoursFrom)}–${pad(hoursTo)}`.padEnd(27)}${ago(time.offHours).padStart(8)}${share(time.offHours, time.across).padStart(6)} of the wait — the same wait cut again, not another bucket`,
    `  ${"the agent's turn".padEnd(29)}${ago(time.agent).padStart(8)}${share(time.agent, time.span).padStart(6)} of the span`,
    ...(time.heard === 0
      ? [
          `    ${"working".padEnd(27)}${"—".padStart(8)}${"—".padStart(6)} no transcript of this worktree, so nothing says which of the turn was work`,
        ]
      : [
          `    ${"working".padEnd(27)}${ago(time.working).padStart(8)}${share(time.working, time.agent).padStart(6)} of the turn — ${count(time.heard, "turn")} in the transcripts, each from a prompt to its last word`,
          `    ${"idle".padEnd(27)}${ago(time.idle).padStart(8)}${share(time.idle, time.agent).padStart(6)} of the turn — no turn open at all, so nothing was running`,
        ]),
    "",
    `  ${count(time.rounds.length, "document")}: ${time.answered} answered, ${time.gaveUp} abandoned, ${time.open} still waiting` +
      (time.guessed === 0
        ? ""
        : `; ${time.guessed} with no draft.md, so their wait is unplaced`),
  );

  const table = time.rounds
    .filter((round) => round.answered !== undefined)
    .sort((a, b) => b.waited - a.waited);
  if (table.length > 0) {
    const top = table.slice(0, capped);
    const width = Math.max(5, ...top.map((round) => round.id.length));
    lines.push(
      "",
      table.length > capped
        ? `  DOCUMENTS — the ${capped} longest waits of ${table.length}, longest first`
        : `  DOCUMENTS — all ${table.length}, longest wait first`,
      `    ${"round".padEnd(width)}  ${"waited".padStart(8)}${"behind".padStart(8)}${"typing".padStart(8)}`,
    );
    for (const round of top) {
      const placed = round.touched !== undefined;
      lines.push(
        `    ${round.id.padEnd(width)}  ${ago(round.waited).padStart(8)}${(placed ? ago(round.behind) : "—").padStart(8)}${(placed ? ago(round.typing) : "—").padStart(8)}`,
      );
    }
    const rest = table.slice(capped);
    if (rest.length > 0) {
      lines.push(`    and ${rest.length} more, ${ago(sum(rest, (round) => round.waited))} between them`);
    }
  }

  return lines.join("\n");
}

function share(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";
}

function pad(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

function count(n: number, thing: string): string {
  return `${n} ${thing}${n === 1 ? "" : "s"}`;
}
