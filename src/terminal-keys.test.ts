import { terminalKey, type TerminalKey } from "./terminal-keys.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function press(key: string, more: Partial<TerminalKey> = {}): TerminalKey {
  return { type: "keyDown", key, ...more };
}

check("⌘` swaps", terminalKey(press("`", { code: "Backquote", meta: true }), false), "swap");
check("from inside the terminal too", terminalKey(press("`", { code: "Backquote", meta: true }), true), "swap");
check("off the physical key on any layout", terminalKey(press("<", { code: "Backquote", meta: true }), false), "swap");
check("⌃` is nobody's now", terminalKey(press("`", { code: "Backquote", control: true }), false), null);
check("⌃⌘` is not ⌘`", terminalKey(press("`", { code: "Backquote", meta: true, control: true }), false), null);
check("⌘⇧` is not ⌘`", terminalKey(press("~", { code: "Backquote", meta: true, shift: true }), false), null);
check("letting go of ⌘` does nothing", terminalKey(press("`", { type: "keyUp", code: "Backquote", meta: true }), false), null);
check("⌘W in the terminal closes it", terminalKey(press("w", { meta: true }), true), "close");
check("⌘W outside it is not ours", terminalKey(press("w", { meta: true }), false), null);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
