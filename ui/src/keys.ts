export type Chord = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

export type Intent = "accept" | "hold" | "cancel" | "newline" | "ignore";

export function intentOf(e: Chord): Intent {
  if (e.key === "Escape") return "cancel";
  if (e.key === "Tab" && !e.metaKey && !e.altKey && !e.ctrlKey) return "hold";
  if (isCtrlJ(e)) return "accept";
  if (e.key !== "Enter") return "ignore";
  if (e.shiftKey || e.altKey) return "newline";
  return "accept";
}

export type Picking = "take" | "back" | "up" | "down" | "less" | "more" | "erase" | "type" | "hold" | "ignore";

export function pickingOf(e: Chord): Picking {
  if (e.key === "Escape") return "back";
  if (isCtrlJ(e)) return "take";
  if (e.metaKey || e.altKey) return "ignore";
  if (e.ctrlKey) {
    if (e.code === "KeyN" || e.key.toLowerCase() === "n") return "down";
    if (e.code === "KeyP" || e.key.toLowerCase() === "p") return "up";
    return "ignore";
  }
  if (e.key === "Enter") return e.shiftKey ? "ignore" : "take";
  if (e.key === "ArrowDown") return "down";
  if (e.key === "ArrowUp") return "up";
  if (e.key === "ArrowLeft") return "less";
  if (e.key === "ArrowRight") return "more";
  if (e.key === "Backspace") return "erase";
  if (e.key === "Tab") return "hold";
  if (e.key.length === 1) return "type";
  return "ignore";
}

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

export type Listing = "start" | "edit" | "remove" | "up" | "down" | "write" | "ignore";

export function listingOf(e: Chord): Listing {
  if (isCtrlJ(e)) return "start";
  if (e.metaKey || e.ctrlKey || e.altKey) return "ignore";
  if (e.key === "Enter") return e.shiftKey ? "ignore" : "start";
  if (e.key === "ArrowDown") return "down";
  if (e.key === "ArrowUp") return "up";
  if (e.key === "Backspace" || e.key === "Delete") return "remove";
  if (e.key.toLowerCase() === "e" && !e.shiftKey) return "edit";
  if (e.key.length === 1) return "write";
  return "ignore";
}
