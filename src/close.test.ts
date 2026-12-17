import { closesLog, type Press } from "./close.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function press(key: string, more: Partial<Press> = {}): Press {
  return { type: "keyDown", key, code: `Key${key.toUpperCase()}`, control: false, meta: false, alt: false, ...more };
}

const says = (name: string, p: Press, want: boolean) => check(name, closesLog(p), want);

says("⌃O closes the log", press("o", { control: true }), true);
says("⌃⇧O still closes it", press("O", { control: true }), true);
says("⌃O off the physical key alone", press("dead", { code: "KeyO", control: true }), true);

says("⌘O is the old sessions", press("o", { meta: true }), false);
says("⌃⌘O is nobody's", press("o", { control: true, meta: true }), false);
says("⌃⌥O is nobody's either", press("o", { control: true, alt: true }), false);
says("a bare o is typing", press("o"), false);

says("⌃P is the way in, not the way out", press("p", { control: true }), false);
says("⌘X is relay's accept", press("x", { meta: true }), false);

says("letting go is not a press", press("o", { control: true, type: "keyUp" }), false);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
