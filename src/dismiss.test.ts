import { dismissOf, type Dismiss, type Press } from "./dismiss.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function press(key: string, more: Partial<Press> = {}): Press {
  return { type: "keyDown", key, ...more };
}

const says = (name: string, p: Press, armed: boolean, want: Dismiss) => check(name, dismissOf(p, armed), want);

says("the first esc arms it", press("Escape"), false, "arm");
says("the second closes it", press("Escape"), true, "close");

says("a held esc is still the first press", press("Escape", { isAutoRepeat: true }), false, "hold");
says("and does not finish the second", press("Escape", { isAutoRepeat: true }), true, "hold");
says("letting go is not a press", press("Escape", { type: "keyUp" }), true, "through");
says("nor is letting go of the first", press("Escape", { type: "keyUp" }), false, "through");

says("typing again disarms it", press("a"), true, "reset");
says("so does a deletion", press("Backspace"), true, "reset");
says("so does ⌘V", press("v"), true, "reset");

says("a letter with nothing armed is the field's", press("a"), false, "through");
says("↵ is the field's", press("Enter"), false, "through");
says("↵ while armed is a task, once it has put it back", press("Enter"), true, "reset");

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
