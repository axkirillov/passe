import { doneFace } from "./ask.ts";
import type { Session } from "./line.ts";
import type { AskCardFace } from "./plugins.ts";
import { readRecord, type SessionRecord } from "./session-record.ts";

export type DoneTarget = { kind: "source" | "successor"; session: Session } | { kind: "moving" | "unavailable" };

function liveRow(record: SessionRecord, row: Session): boolean {
  return record.state === "live" && !row.unseen && row.status !== "starting" && !!row.address && row.recordId === record.id && row.sessionId === record.harnessId &&
    row.agent === record.agent && row.cwd === record.run.worktree && row.machine === record.run.machine && row.pid === record.run.pid;
}

export function doneTarget(sessionId: string, recordId: string | undefined, sessions: readonly Session[], read = readRecord): DoneTarget {
  const source = recordId && read(recordId);
  if (!source || source.harnessId !== sessionId) return { kind: "unavailable" };
  if (source.leaving?.intent === "move" || source.leaving?.intent === "handoff") return { kind: "moving" };
  if (source.state === "ended" && source.handedToHarness) {
    const confirmed = sessions.filter(row => {
      if (row.sessionId !== source.handedToHarness || !row.recordId) return false;
      const child = read(row.recordId);
      return child?.previous === source.id && liveRow(child, row);
    });
    return confirmed.length === 1 ? { kind: "successor", session: confirmed[0]! } : { kind: "moving" };
  }
  const original = sessions.filter(row => liveRow(source, row));
  return original.length === 1 ? { kind: "source", session: original[0]! } : { kind: "unavailable" };
}

export function targetFace(target: DoneTarget): AskCardFace {
  const face = doneFace();
  if (target.kind === "source") return face;
  const button = face.buttons[0]!;
  if (target.kind === "successor") {
    face.subtitle = `${target.session.named ?? target.session.worktree} · ${target.session.agent}`;
    face.buttons[0] = { ...button, id: `end:${target.session.recordId}`, label: "End task" };
  } else {
    face.heading = target.kind === "moving" ? "Move in progress" : "Session unavailable";
    face.subtitle = target.kind === "moving" ? "Waiting for the confirmed successor." : "No live session is confirmed for this card.";
    face.buttons[0] = { ...button, label: "End task", disabled: true };
  }
  return face;
}
