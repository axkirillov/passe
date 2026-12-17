import assert from "node:assert/strict";

import { bodyOf, frontMatterOf, withFrontMatter } from "./front-matter.ts";
import { titleOf } from "./inbox-item.ts";

const marked = "---\ntype: Bug\n---\nPROJ-1 broke\nhttps://example.atlassian.net/browse/PROJ-1";

assert.equal(frontMatterOf(marked), "type: Bug");
assert.equal(bodyOf(marked), "PROJ-1 broke\nhttps://example.atlassian.net/browse/PROJ-1");
assert.equal(frontMatterOf("\n  ---\r\ntype: Bug\r\n---\r\nbody"), "type: Bug");
assert.equal(bodyOf("\n  ---\r\ntype: Bug\r\n---\r\nbody"), "body");
assert.equal(frontMatterOf("---\n---\nbody"), "");
assert.equal(bodyOf("---\n---\nbody"), "body");
assert.equal(bodyOf("---\ntype: Bug\n---"), "");
console.log("ok   front matter is the fenced block at the top, and the body is what follows");

assert.equal(frontMatterOf("PROJ-1 broke"), undefined);
assert.equal(bodyOf("PROJ-1 broke"), "PROJ-1 broke");
assert.equal(frontMatterOf("PROJ-1\n---\ntype: Bug\n---\n"), undefined);
assert.equal(frontMatterOf("---\ntype: Bug\nnever closed"), undefined);
assert.equal(bodyOf("---\ntype: Bug\nnever closed"), "---\ntype: Bug\nnever closed");
console.log("ok   text without a closed block at the top has no front matter and is all body");

assert.equal(withFrontMatter({ type: "Bug" }, "body"), "---\ntype: Bug\n---\nbody");
assert.equal(withFrontMatter({ type: "Bug: urgent" }, "body"), '---\ntype: "Bug: urgent"\n---\nbody');
assert.equal(withFrontMatter({ type: undefined }, "body"), "body");
assert.equal(bodyOf(withFrontMatter({ type: "Bug" }, "PROJ-1\nlink")), "PROJ-1\nlink");
console.log("ok   withFrontMatter writes the fields that have a value, quoting what is not a plain word");

assert.equal(titleOf({ text: marked }), "PROJ-1 broke");
console.log("ok   an inbox item's title is the body's first line");
