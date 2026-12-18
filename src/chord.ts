import { actionOf, type ActionKeys } from "./keymap.ts";

export type Chord = { type: string; key: string; code?: string; meta?: boolean; control?: boolean; shift?: boolean; alt?: boolean };

export type Opens = "compose" | "inbox" | "palette" | "through";

export function chordOf(press: Chord, mac: boolean, keys: ActionKeys): Opens {
  if (press.type !== "keyDown") return "through";
  const opens = actionOf(press, keys, ["open-task", "open-inbox"], mac);
  if (opens === "open-task") return "compose";
  if (opens === "open-inbox") return "inbox";
  if (press.alt) return "through";
  const held = mac ? press.meta && !press.control : press.control && press.shift && !press.meta;
  if (!held || press.key.toLowerCase() !== "p") return "through";
  return mac && press.shift ? "through" : "palette";
}

