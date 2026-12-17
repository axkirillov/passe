import assert from "node:assert/strict";

const attrs = new Set<string>();
const frame = { hasAttribute: (name: string) => attrs.has(name) } as unknown as HTMLElement;
let fixed = 0;
const fix = { click: () => { fixed++; }, addEventListener: () => {}, toggleAttribute: () => {}, disabled: false };
let offered: { label: string; key?: string } | undefined;
Object.assign(globalThis, {
  document: { getElementById: () => fix },
  MutationObserver: class { observe() {} },
  passe: { errors: { action: async () => offered, act: () => {} } },
});
const { failedKey, offerFix } = await import("./fix-line.ts");
const trouble = { textContent: "" } as unknown as HTMLElement;
const flush = () => new Promise((done) => setTimeout(done, 0));

let backs = 0;
const back = () => { backs++; };
let prevented = 0;
const key = (k: string, extra: Partial<KeyboardEvent> = {}) =>
  failedKey(frame, { key: k, metaKey: false, ctrlKey: false, altKey: false, repeat: false, preventDefault: () => { prevented++; }, ...extra } as KeyboardEvent, back);

assert.equal(key("f"), false);
assert.equal(fixed, 0);
console.log("ok   a card that has not failed keeps its keys");

attrs.add("data-failed");
offerFix(trouble, "Test", () => {});
await flush();
assert.equal(key("f"), true);
assert.equal(fixed, 0);
console.log("ok   with no plugin offering an error action, f does nothing on a failed card");

offered = { label: "fix", key: "f" };
offerFix(trouble, "Test", () => {});
await flush();
assert.equal(key("f"), true);
assert.equal(fixed, 1);
assert.equal(key("F", { repeat: true }), true);
assert.equal(fixed, 1);
assert.equal(key("j"), true);
assert.equal(prevented, 4);
assert.equal(key("w", { metaKey: true }), true);
assert.equal(prevented, 4);
assert.equal(key("Escape"), true);
assert.equal(backs, 1);
console.log("ok   a failed card takes every key: f fixes once, esc goes back, ⌘ chords pass through");
