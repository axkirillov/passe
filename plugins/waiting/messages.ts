import type { Result } from "../../src/lifecycle.ts";
import type { Session } from "../../src/line.ts";
import type { Parked, Wake } from "../../src/parked.ts";
import { askThisToStop, askToStop, type WaitStop } from "../../src/parking.ts";
import type { ParkingLookup } from "../../src/parking-target.ts";
import { outcomeOf } from "../../src/relays.ts";
import type { SendLater } from "../../src/send.ts";
import { waitingFor, when } from "./times.ts";

const wakeNote = 'Start the note with “Why wake: ” and one sentence on what happens if the work waits and what needs checking when it resumes.';

export const snoozeMessage = [
  "This session is being snoozed: it stops now and comes back at a time the user chose.",
  "First bring your log up to date, so it says where the work really stands.",
  "Then write a note to a markdown file: the instruction for whoever opens this work next — what you were in the middle of, what the next step is, and anything left loose.",
  wakeNote,
  "Then run `passe park --message <file.md>` as your last action and do nothing after it: passe closes this session once it has run.",
  "Do not open a relay window and do not reply.",
].join(" ");

export function untilMessageFor(waitingOn: string): string {
  return [
    "This session is being scheduled: it stops now and comes back once this, in the user's words, has happened:",
    JSON.stringify(waitingOn) + ".",
    "Passe already holds the command that checks for it.",
    "First bring your log up to date, so it says where the work really stands.",
    "Then write a note to a markdown file: the instruction for whoever opens this work next — what you were in the middle of, what the next step is, and anything left loose.",
    wakeNote,
    "Then run `passe park --message <file.md>` as your last action and do nothing after it: passe closes this session once it has run.",
    "Do not open a relay window and do not reply.",
  ].join(" ");
}

export function scheduleMessageFor(condition: string): string {
  return [
    "This session is being scheduled: it stops now and comes back when this condition, in the user's words, becomes true:",
    JSON.stringify(condition) + ".",
    "First bring your log up to date, so it says where the work really stands.",
    "Then write a note to a markdown file: the instruction for whoever opens this work next — what you are waiting for, what to do once it has happened, and anything left loose.",
    "Then run `passe schedule '<command>' --waiting-on '<the user's words>' --message <file.md>` as your last action, with a shell command that exits 0 exactly when that condition holds — passe runs it in this worktree every minute.",
    wakeNote,
    "Add `--every 1d` (or 30m, 2h) to check less often when the thing waited for is slow or the check calls a rate-limited service; the first check runs at once.",
    "Check the command against the condition, not a different one: if the condition cannot be checked by a command, say so in the note and use the closest check you can.",
    "Do nothing after it: passe closes this session once it has run.",
    "Do not open a relay window and do not reply.",
  ].join(" ");
}

export const relayParkMessage = [
  "This session is being parked.",
  "The window stays open, and the user's answer starts the next session.",
  "Bring your log up to date and run `passe park --message <file.md>` as your last action.",
].join(" ");

export type WaitAsk = { how: "snooze"; at: number } | { how: "schedule"; condition: string } | { how: "until"; command: string; waitingOn: string; everyMs?: number };

export function stopFor(ask: WaitAsk): WaitStop | { ok: false; why: string } {
  if (ask.how === "snooze") {
    return {
      how: "wait", verb: "snooze", message: snoozeMessage, wake: { at: ask.at },
      asked: `is writing its handoff, then it sleeps until ${when(ask.at)}.`,
      step: { label: "Snoozing", doing: `writing its handoff, then it sleeps until ${when(ask.at)}`, menu: "Snoozing — waiting for its note." },
    };
  }
  if (ask.how === "schedule") {
    const condition = ask.condition.trim();
    if (!condition) return { ok: false, why: "write what the session should wait for." };
    return {
      how: "wait", verb: "schedule", message: scheduleMessageFor(condition), condition,
      asked: "is writing its handoff and wake condition, then it stops.",
      step: { label: "Scheduling", doing: "writing its handoff and wake condition, then it stops", menu: "Scheduling — waiting for its note and condition." },
    };
  }
  const waitingOn = ask.waitingOn.trim();
  if (!ask.command.trim() || !waitingOn) return { ok: false, why: "give the command and, in plain words, what it waits for." };
  return {
    how: "wait", verb: "schedule", message: untilMessageFor(waitingOn),
    wake: { command: ask.command, waitingOn, ...(ask.everyMs === undefined ? {} : { everyMs: ask.everyMs }) },
    asked: `is writing its handoff, then it waits for: ${waitingOn}.`,
    step: { label: "Scheduling", doing: "writing its handoff and wake condition, then it stops", menu: "Scheduling — waiting for its note and condition." },
  };
}

export async function askToWait(session: Session, ask: WaitAsk, send: SendLater, lookup?: Parameters<typeof askToStop>[3]): Promise<Result> {
  const stop = stopFor(ask);
  if (!("how" in stop)) return stop;
  return askToStop(session, stop, send, lookup as ParkingLookup | undefined);
}

export function askToParkOnRelay(session: Session, round: string, send: SendLater): Promise<Result> {
  return askThisToStop(session, {
    how: "wait", verb: "park", parkOnly: true, relay: round, message: relayParkMessage,
    wake: { relay: round, ...(session.relay?.document ? { document: session.relay.document } : {}) },
    asked: "is writing its handoff, then it stops; its relay window stays open.",
    step: { label: "Parking", doing: "writing its handoff, then it stops", menu: "Parking — waiting for its note." },
  }, send);
}

export function stopped(record: Parked): string {
  const wake = record.wake;
  if (!wake) return "is parked";
  if ("relay" in wake) return "is parked; the relay window stays open, and answering it starts the next session";
  if ("at" in wake) return `is snoozed until ${when(wake.at)}`;
  return `is scheduled; it waits for: ${waitingFor(wake)}`;
}

export function rewoken(worktree: string, wake: Wake): string {
  return "at" in wake ? `${worktree} is snoozed until ${when(wake.at)}.` : "command" in wake ? `${worktree} is scheduled; it waits for: ${waitingFor(wake)}.` : `${worktree} waits for its relay answer.`;
}

export function wokenBecause(record: Parked): string {
  if (!record.wake) return "";
  const early = record.readyAt === undefined;
  if ("relay" in record.wake) return answerFor(record.wake.relay, record.wake.document ?? record.wake.relay);
  if ("command" in record.wake) {
    return ` It was scheduled to wake once \`${record.wake.command}\` exited 0${early ? "; you woke it before that happened" : ", and it did"}.`;
  }
  return ` It was snoozed until ${when(record.wake.at)}${early ? "; you woke it early" : ""}.`;
}

function answerFor(round: string, document: string): string {
  const outcome = outcomeOf(round);
  const parkedOn = ` It was parked while it waited for the user's answer in the relay window ${document}.`;
  if (outcome.kind !== "answered") return `${parkedOn} The user woke it before answering; the window may still be open.`;
  if (outcome.patch === undefined) return `${parkedOn} The user accepted the document unchanged.`;
  return `${parkedOn} The user answered; their edits, also in ${outcome.dir}/diff.patch:\n\n${outcome.patch}`;
}

export function abandoned(one: Parked, live: Session): boolean {
  if (!one.wake || !("relay" in one.wake)) return false;
  if (live.relay?.round !== undefined) return live.relay.round !== one.wake.relay;
  return !live.relay && live.status === "idle" && outcomeOf(one.wake.relay).kind !== "open";
}
