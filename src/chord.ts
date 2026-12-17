export type Chord = { type: string; key: string; meta?: boolean; control?: boolean; shift?: boolean; alt?: boolean };

export type Opens = "compose" | "inbox" | "palette" | "actions" | "through";

export function chordOf(press: Chord, mac: boolean): Opens {
  if (press.type !== "keyDown" || press.alt) return "through";
  const held = mac ? press.meta && !press.control : press.control && press.shift && !press.meta;
  if (!held) return "through";
  switch (press.key.toLowerCase()) {
    case "n":
      return "compose";
    case "i":
      return mac && press.shift ? "through" : "inbox";
    case "p":
      return mac && press.shift ? "through" : "palette";
    case "k":
      return mac && press.shift ? "through" : "actions";
    default:
      return "through";
  }
}

export function asksConfigModel(press: Chord): boolean {
  if (press.type !== "keyDown" || press.alt || press.shift || press.control || !press.meta) return false;
  return press.key.toLowerCase() === "a";
}
