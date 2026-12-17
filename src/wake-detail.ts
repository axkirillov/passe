import type { WakeDetail } from "./actions.ts";
import { bodyOf } from "./front-matter.ts";
import { noteText, type Parked } from "./parked.ts";
import { readStateText } from "./state-file.ts";

export function wakeDetail(one: Parked): WakeDetail {
  const handoff = noteText(one.key);
  const impact = handoff?.match(/^Why wake: ([^\r\n]+)/im)?.[1]?.trim();
  return { taskTitle: requestTitle(one.task), handoff, impact };
}

function requestTitle(path: string | undefined): string | undefined {
  if (!path) return;
  try { return bodyOf(readStateText(path)).trimStart().split(/\r?\n/, 1)[0]?.replace(/^#+\s+/, "").slice(0, 240); }
  catch { return; }
}
