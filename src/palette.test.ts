import assert from "node:assert/strict";
import test from "node:test";

import { commandOfLetter, commands, plainPalette } from "./palette.ts";

test("every command is there once, tasks first", () => {
  assert.deepEqual(commands.map((c) => c.id), ["tasks", "artifacts", "worktrees"]);
});

test("t, a and w run tasks, artifacts and worktrees", () => {
  assert.equal(commandOfLetter("t")?.id, "tasks");
  assert.equal(commandOfLetter("a")?.id, "artifacts");
  assert.equal(commandOfLetter("w")?.id, "worktrees");
});

test("a shifted letter is the same command", () => {
  assert.equal(commandOfLetter("T")?.id, "tasks");
});

test("a letter no command has runs nothing", () => {
  assert.equal(commandOfLetter("z"), undefined);
});

test("no two commands share a letter, and each letter is in its name", () => {
  const letters = commands.map((c) => c.letter);
  assert.equal(new Set(letters).size, letters.length);
  for (const c of commands) assert.ok(c.name.toLowerCase().includes(c.letter), c.name);
});

test("the text read names every command, its letter and what it does", () => {
  const said = plainPalette();
  assert.match(said, /3 commands/);
  for (const c of commands) {
    assert.ok(said.includes(c.name), c.name);
    assert.ok(said.includes(c.says), c.says);
    assert.match(said, new RegExp(`^  ${c.letter}  ${c.name}`, "m"));
  }
});
