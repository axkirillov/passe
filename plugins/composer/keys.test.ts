import assert from "node:assert/strict";

import { actionKeysOf, actionOf, type Press } from "../../src/keymap.ts";
import { composerActions } from "../../src/plugins.ts";
import schema from "./settings.schema.json" with { type: "json" };

const keys = schema.properties.keys.default;
assert.deepEqual(actionKeysOf(keys, composerActions), keys, "the shipped keymap is valid");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  if (got === want) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${String(got)}\n     want ${String(want)}`);
}

function press(key: string, held: Partial<Press> = {}): Press {
  const code = key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : undefined;
  return { key, ...(code && { code }), ...held };
}

const writing = ["start", "newline", "hold", "cancel", "erase"] as const;
const picking = ["start", "cancel", "up", "down", "less", "more", "erase", "hold"] as const;
const listing = ["start", "up", "down", "remove", "edit"] as const;
const says = (name: string, p: Press, want: string | undefined) => check(name, actionOf(p, keys, writing, true), want);
const picks = (name: string, p: Press, want: string | undefined) => check(name, actionOf(p, keys, picking, true), want);
const lists = (name: string, p: Press, want: string | undefined) => check(name, actionOf(p, keys, listing, true), want);

says("↵ starts the task", press("Enter"), "start");
says("⌃J starts it too", press("j", { control: true }), "start");
says("⌃J reported as a line feed", { key: "\n", control: true }, "start");
says("⌃J off the physical key alone", press("dead", { code: "KeyJ", control: true }), "start");
says("a line feed with no ⌃ is nothing", { key: "\n" }, undefined);
says("⇧↵ is a line, not a task", press("Enter", { shift: true }), "newline");
says("⌥↵ is a line too", press("Enter", { alt: true }), "newline");
says("⌘J is not a start", press("j", { meta: true }), undefined);
says("plain j is just a letter", press("j"), undefined);
says("esc closes", press("Escape"), "cancel");
says("⌃⌥J does not start", press("j", { control: true, alt: true }), undefined);
says("⇥ holds the text and opens the list", press("Tab"), "hold");
says("⌘⇥ stays the app switcher's", press("Tab", { meta: true }), undefined);
says("plain arrows stay in the text", press("ArrowDown"), undefined);
says("⌫ is erase, which removes a picture only from an empty field", press("Backspace"), "erase");

picks("↵ takes the row", press("Enter"), "start");
picks("⌃J takes it too", press("j", { control: true }), "start");
picks("esc goes back to the text", press("Escape"), "cancel");
picks("↓ is the next row", press("ArrowDown"), "down");
picks("↑ is the one before", press("ArrowUp"), "up");
picks("⌃N is the next row", press("n", { control: true }), "down");
picks("⌃P is the one before", press("p", { control: true }), "up");
picks("→ is more effort", press("ArrowRight"), "more");
picks("← is less", press("ArrowLeft"), "less");
picks("⌫ takes a letter off the filter", press("Backspace"), "erase");
picks("a letter is not an action, so it filters", press("o"), undefined);
picks("⇥ stays in the list", press("Tab"), "hold");
picks("⇧↵ does nothing here", press("Enter", { shift: true }), undefined);

lists("↵ on an inbox item starts it", press("Enter"), "start");
lists("⌃J starts it too", press("j", { control: true }), "start");
lists("⇧↵ on an item does nothing", press("Enter", { shift: true }), undefined);
lists("e edits it", press("e"), "edit");
lists("⇧E is a letter to write, not an edit", press("E", { shift: true }), undefined);
lists("⌫ removes it", press("Backspace"), "remove");
lists("so does ⌦", press("Delete"), "remove");
lists("↓ moves down the list", press("ArrowDown"), "down");
lists("↑ moves up it", press("ArrowUp"), "up");
lists("⌘E is not an edit", press("e", { meta: true }), undefined);
lists("Tab is not the list's", press("Tab"), undefined);

check("o opens the plugin settings when there are no models", actionOf(press("o"), keys, ["cancel", "models"], true), "models");
check("⌘O does not", actionOf(press("o", { meta: true }), keys, ["cancel", "models"], true), undefined);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
