import assert from "node:assert/strict";

import { accelerator, actionKeysOf, actionOf, keyLabel, parseKey, pressed } from "./keymap.ts";

assert.deepEqual(parseKey("Cmd+N"), { cmd: true, ctrl: false, shift: false, alt: false, key: "n" });
assert.deepEqual(parseKey("Shift+Enter"), { cmd: false, ctrl: false, shift: true, alt: false, key: "Enter" });
assert.match(parseKey("Hyper+N") as string, /Hyper is not one of/);
assert.match(parseKey("Cmd+Cmd+N") as string, /names Cmd twice/);
assert.match(parseKey("Cmd+Return") as string, /must be one letter or digit/);
console.log("ok   a key is modifiers joined by + and one letter, digit or named key");

assert.deepEqual(actionKeysOf(undefined, ["start"]), {});
assert.deepEqual(actionKeysOf({ start: ["Enter"] }, ["start"]), { start: ["Enter"] });
assert.match(actionKeysOf({ go: ["Enter"] }, ["start"]) as string, /go is not one of start/);
assert.match(actionKeysOf({ start: "Enter" }, ["start"]) as string, /must be a list of keys/);
assert.match(actionKeysOf({ start: ["Cmd+"] }, ["start"]) as string, /must be one letter/);
console.log("ok   keys maps known actions to lists of keys and names what is wrong");

assert.equal(pressed({ key: "n", meta: true }, "Cmd+N", true), true);
assert.equal(pressed({ key: "N", meta: true, shift: true }, "Cmd+N", true), false, "⌘⇧N is not ⌘N");
assert.equal(pressed({ key: "N", control: true, shift: true }, "Cmd+N", false), true, "off a Mac, Cmd is ⌃⇧");
assert.equal(pressed({ key: "n", control: true }, "Cmd+N", false), false);
assert.equal(pressed({ key: "\n", control: true }, "Ctrl+J", true), true, "⌃J can arrive as a newline");
assert.equal(pressed({ key: "j", code: "KeyJ", control: true }, "Ctrl+J", true), true);
assert.equal(pressed({ key: "∆", code: "KeyJ", alt: true }, "Alt+J", true), true, "a letter matches by its physical key when ⌥ changes the character");
assert.equal(pressed({ key: "Enter", shift: true }, "Enter", true), false);
assert.equal(pressed({ key: "Enter", shift: true }, "Shift+Enter", true), true);
assert.equal(pressed({ key: "E" , shift: true }, "e", true), false, "a plain letter does not match with ⇧");
console.log("ok   a press matches a key only with exactly its modifiers");

const keys = { start: ["Enter", "Ctrl+J"], cancel: ["Escape"], up: ["ArrowUp"] };
assert.equal(actionOf({ key: "Enter" }, keys, ["start", "cancel"], true), "start");
assert.equal(actionOf({ key: "ArrowUp" }, keys, ["start", "cancel"], true), undefined, "only the actions asked about answer");
assert.equal(actionOf({ key: "Escape" }, {}, ["cancel"], true), undefined, "an action with no keys has none");
console.log("ok   actionOf finds the action a press belongs to");

assert.equal(keyLabel("Cmd+N", true), "⌘N");
assert.equal(keyLabel("Cmd+N", false), "⌃⇧N");
assert.equal(keyLabel("Shift+Enter", true), "⇧↵");
assert.equal(keyLabel("Escape", true), "esc");
assert.equal(keyLabel("e", true), "e");
console.log("ok   keys are labelled with the symbols the cards use");

assert.equal(accelerator({ "open-task": ["Cmd+N"] }, "open-task"), "CmdOrCtrl+N");
assert.equal(accelerator({ "open-inbox": ["Ctrl+Shift+ArrowUp"] }, "open-inbox"), "Ctrl+Shift+Up");
assert.equal(accelerator({}, "open-task"), undefined);
console.log("ok   the first key of an action becomes its menu shortcut");

console.log("\nall ok");
