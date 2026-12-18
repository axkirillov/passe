import type { WakeDetail } from "../../src/actions.ts";
import { bodyOf } from "../../src/front-matter.ts";
import { noteText, type Parked } from "../../src/parked.ts";
import { readStateText } from "../../src/state-file.ts";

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
