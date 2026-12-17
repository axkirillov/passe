import assert from "node:assert/strict";
import { taskExcerpts } from "./task-excerpts.ts";

assert.deepEqual(taskExcerpts("# Heading\n\nLog prose.\nMore prose.", "Relay reply.", []), [
  { source: "log", text: "Log prose." },
]);
assert.deepEqual(taskExcerpts("# Heading", "Relay reply.", []), []);
assert.deepEqual(taskExcerpts("# Heading\n\nLog prose.", "A retry budget of three.", ["retry", "budget"]), [
  { source: "relay", text: "A retry budget of three." },
]);
assert.deepEqual(taskExcerpts("# Heading", "A retry budget of three.", ["retry"]), [
  { source: "relay", text: "A retry budget of three." },
]);
assert.deepEqual(taskExcerpts("Log retry budget.", "Other reply.", ["retry"]), [
  { source: "log", text: "Log retry budget." },
]);
assert.deepEqual(taskExcerpts("Log prose.\nSecond line.\nThird line.\nFourth line.", "Other reply.", ["title"]), [
  { source: "log", text: "Log prose." },
  { source: "log", text: "Second line." },
  { source: "log", text: "Third line." },
]);
assert.deepEqual(taskExcerpts("Unrelated log.", "# Retry budget\nA different reply.", ["retry"]), [
  { source: "relay", text: "# Retry budget" },
]);
assert.deepEqual(taskExcerpts("Unrelated log.", "Retry BUDGET agreed.", ["retry", "budget"]), [
  { source: "relay", text: "Retry BUDGET agreed." },
]);
assert.deepEqual(taskExcerpts("\nLog prose.\n", " \n Reply with retry. \r\nReply with retry.\n", ["retry"]), [
  { source: "relay", text: "Reply with retry." },
]);

const mixed = taskExcerpts("Timeout change.\nTimeout built.\nTimeout verified.", "Keep the retry budget.", ["timeout", "budget"]);
assert.deepEqual(mixed, [
  { source: "log", text: "Timeout change." },
  { source: "log", text: "Timeout built." },
  { source: "relay", text: "Keep the retry budget." },
]);
assert.deepEqual(taskExcerpts("First alpha.\nSecond alpha.\nThird alpha.\nFourth alpha.", "Fifth alpha.", ["alpha"]), [
  { source: "log", text: "First alpha." },
  { source: "log", text: "Second alpha." },
  { source: "log", text: "Third alpha." },
]);

const clippedMixed = taskExcerpts(`Timeout ${"earlier ".repeat(30)}budget.\nTimeout built.\nTimeout verified.`, "Keep the budget.", ["timeout", "budget"]);
assert.ok(clippedMixed.some(excerpt => excerpt.source === "relay" && excerpt.text.includes("budget")), "a term clipped out of a log preview still gets a Relay excerpt");
for (const text of ["🔎" + "x".repeat(23) + "retry", "retry" + "x".repeat(154) + "🔎" + "end"]) {
  const excerpt = taskExcerpts("", text, ["retry"])[0].text;
  assert.doesNotMatch(excerpt, /[\uD800-\uDFFF]/u, "preview boundaries preserve complete Unicode characters");
}

const late = taskExcerpts("Unrelated log.", `${"Earlier discussion. ".repeat(30)}Keep the retry budget at 3 attempts.`, ["retry"]);
assert.equal(late.length, 1);
assert.equal(late[0].source, "relay");
assert.ok(late[0].text.startsWith("…"));
assert.ok(late[0].text.indexOf("retry") <= 25);
assert.ok(late[0].text.endsWith("at 3 attempts."));

const long = taskExcerpts("", `retry ${"long context ".repeat(100)}`, ["retry"]);
assert.equal(long[0].text.length, 161);
assert.ok(long[0].text.endsWith("…"));
assert.equal(taskExcerpts("", "c++ uses <budget> & [retry]", ["c++", "[retry]"])[0].text, "c++ uses <budget> & [retry]");
assert.equal(taskExcerpts("", "Проверка 🔎 budget", ["проверка", "budget"])[0].text, "Проверка 🔎 budget");
assert.equal(taskExcerpts("", "x".repeat(200), ["x".repeat(180)])[0].text, "x".repeat(180) + "…");
assert.deepEqual(taskExcerpts("", "", ["retry"]), []);
assert.deepEqual(taskExcerpts("Log.", "", ["retry"]), [{ source: "log", text: "Log." }]);

console.log("task excerpts: Relay-only and mixed matches, source labels, bounded context and log fallbacks");
