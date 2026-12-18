export type Chord = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

function isCtrlJ(e: Chord): boolean {
  if (!e.ctrlKey || e.metaKey || e.altKey) return false;
  return e.code === "KeyJ" || e.key.toLowerCase() === "j" || e.key === "\n";
}

export type Edit = "save" | "cancel" | "indent" | "typing";

export function editOf(e: Chord): Edit {
  if (e.key === "Escape") return "cancel";
  if (isCtrlJ(e)) return "save";
  if (e.key === "Tab" && !e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey) return "indent";
  return "typing";
}

export type Move = "pick" | "cancel" | "up" | "down" | "typing";

export function moveOf(e: Chord): Move {
  if (e.key === "Escape") return "cancel";
  if (isCtrlJ(e)) return "pick";
  if (e.metaKey || e.altKey) return "typing";
  if (e.ctrlKey) {
    if (e.code === "KeyN" || e.key.toLowerCase() === "n") return "down";
    if (e.code === "KeyP" || e.key.toLowerCase() === "p") return "up";
    return "typing";
  }
  if (e.key === "ArrowDown") return "down";
  if (e.key === "ArrowUp") return "up";
  if (e.key === "Enter") return "pick";
  return "typing";
}

export type Reading = "back" | "act" | "up" | "down" | "none";

export function readingOf(e: Chord): Reading {
  if (e.key === "Escape") return "back";
  if (isCtrlJ(e)) return "act";
  if (e.metaKey || e.altKey) return "none";
  if (e.ctrlKey) {
    if (e.code === "KeyN" || e.key.toLowerCase() === "n") return "down";
    if (e.code === "KeyP" || e.key.toLowerCase() === "p") return "up";
    return "none";
  }
  if (e.key === "ArrowDown") return "down";
  if (e.key === "ArrowUp") return "up";
  if (e.key === "Enter") return "act";
  return "none";
}

export type Prune = "tearDown" | "finish" | "cancel" | "up" | "down" | "typing";

export function pruneOf(e: Chord): Prune {
  if (isCtrlD(e)) return e.shiftKey ? "finish" : "tearDown";
  const move = moveOf(e);
  return move === "pick" ? "typing" : move;
}

function isCtrlD(e: Chord): boolean {
  if (!e.ctrlKey || e.metaKey || e.altKey) return false;
  return e.code === "KeyD" || e.key.toLowerCase() === "d";
}

export type Archive = "restore" | "forget" | "cancel" | "up" | "down" | "typing";

export function archiveOf(e: Chord): Archive {
  if (isCtrlD(e)) return "forget";
  const move = moveOf(e);
  return move === "pick" ? "restore" : move;
}

export type TaskKey = Archive | "log";

export function taskKeyOf(e: Chord): TaskKey {
  if (e.ctrlKey && !e.metaKey && !e.altKey && (e.code === "KeyO" || e.key.toLowerCase() === "o")) return "log";
  return archiveOf(e);
}
