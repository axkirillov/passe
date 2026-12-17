import assert from "node:assert/strict";
import test from "node:test";

import { hitsOf } from "./hits.ts";

test("no terms is one plain part", () => {
  assert.deepEqual(hitsOf("shot.png", []), [{ text: "shot.png", hit: false }]);
});

test("a term is lit wherever it is, whatever its case", () => {
  assert.deepEqual(hitsOf("Shot-shot.png", ["shot"]), [
    { text: "Shot", hit: true }, { text: "-", hit: false }, { text: "shot", hit: true }, { text: ".png", hit: false },
  ]);
});

test("two terms that touch light one run", () => {
  assert.deepEqual(hitsOf("relay.md", ["rel", "ay"]), [{ text: "relay", hit: true }, { text: ".md", hit: false }]);
});
