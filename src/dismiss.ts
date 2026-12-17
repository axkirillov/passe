export type Press = { type: string; key: string; isAutoRepeat?: boolean };

export type Dismiss = "arm" | "close" | "hold" | "reset" | "through";

export function dismissOf(press: Press, armed: boolean): Dismiss {
  if (press.type !== "keyDown") return "through";
  if (press.key !== "Escape") return armed ? "reset" : "through";
  if (press.isAutoRepeat) return "hold";
  return armed ? "close" : "arm";
}
