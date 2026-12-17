import { asksConfigModel, chordOf, type Chord, type Opens } from "./chord.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function press(key: string, more: Partial<Chord> = {}): Chord {
  return { type: "keyDown", key, ...more };
}

const mac = (name: string, p: Chord, want: Opens) => check(name, chordOf(p, true), want);
const other = (name: string, p: Chord, want: Opens) => check(name, chordOf(p, false), want);

mac("⌘N is the field over both panes", press("n", { meta: true }), "compose");
mac("⌘I is the inbox", press("i", { meta: true }), "inbox");
mac("⌘⇧I is not ⌘I", press("I", { meta: true, shift: true }), "through");
other("off a mac the inbox is ⌃⇧I", press("I", { control: true, shift: true }), "inbox");
mac("⌘P is the palette", press("p", { meta: true }), "palette");

mac("⌘⇧P was every log on disk and is now dead", press("P", { meta: true, shift: true }), "through");
mac("and the key arrives shifted, so the case is folded", press("p", { meta: true, shift: true }), "through");

mac("⌘O was every old session and is now the palette's to give", press("o", { meta: true }), "through");
mac("⌘R was a past round and is now the palette's to give", press("r", { meta: true }), "through");

mac("a letter on its own is the field's", press("p"), "through");
mac("so is a letter nothing is bound to", press("j", { meta: true }), "through");
mac("⌘K is the session's actions", press("k", { meta: true }), "actions");
mac("and the case is folded", press("K", { meta: true }), "actions");
mac("⌘⇧K is not ⌘K", press("K", { meta: true, shift: true }), "through");
mac("⌘F is no longer claimed globally", press("f", { meta: true }), "through");
mac("and the case is folded", press("F", { meta: true }), "through");
mac("⌘⇧F is not claimed either", press("F", { meta: true, shift: true }), "through");
mac("⌘M is no longer claimed globally", press("m", { meta: true }), "through");
mac("⌥ is never one of ours", press("p", { meta: true, alt: true }), "through");
mac("⌃⌘P is not ⌘P", press("p", { meta: true, control: true }), "through");
mac("letting go is not a press", press("p", { type: "keyUp", meta: true }), "through");
mac("esc is claimed elsewhere, not here", press("Escape", { meta: true }), "through");

other("off a mac the chord is ⌃⇧P", press("p", { control: true, shift: true }), "palette");
other("and the case is folded there too", press("P", { control: true, shift: true }), "palette");
other("⌘P off a mac is nobody's", press("p", { meta: true }), "through");
other("and ⌃P alone is the terminal's", press("p", { control: true }), "through");
other("⌃⇧O is nobody's now", press("o", { control: true, shift: true }), "through");
other("off a mac the actions are ⌃⇧K", press("K", { control: true, shift: true }), "actions");
other("⌃⇧N is still the field", press("n", { control: true, shift: true }), "compose");
other("⌃⇧F is nobody's now", press("F", { control: true, shift: true }), "through");
other("⌘F off a mac is nobody's", press("f", { meta: true }), "through");
other("⌃⇧M is nobody's now", press("M", { control: true, shift: true }), "through");

check("⌘A asks the editor", asksConfigModel(press("a", { meta: true })), true);
check("and the case is folded", asksConfigModel(press("A", { meta: true })), true);
check("a alone is the field's", asksConfigModel(press("a")), false);
check("⌘⇧A is not ⌘A", asksConfigModel(press("a", { meta: true, shift: true })), false);
check("⌥⌘A is not ⌘A", asksConfigModel(press("a", { meta: true, alt: true })), false);
check("⌃⌘A is not ⌘A", asksConfigModel(press("a", { meta: true, control: true })), false);
check("letting go of ⌘A asks nothing", asksConfigModel(press("a", { type: "keyUp", meta: true })), false);
check("and ⌘A is not one of the chords that open things", chordOf(press("a", { meta: true }), true), "through");

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
