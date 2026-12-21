import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffReview, documentName } from "./index.ts";

const home = mkdtempSync(join(tmpdir(), "passe-diff-review-test-"));

function standIn(name: string, body: string): string {
  const path = join(home, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

async function review(relay: string) {
  const shown: string[] = [];
  const result = await diffReview.open({ content: "# Diff\n", name: "pr 12 diff" }, { env: { ...process.env, RELAY_BIN: relay }, shown: (file) => shown.push(file) });
  return { result, shown };
}

const edited = await review(standIn("edits", 'cat "$1" >/dev/null; printf -- "--- a\\n+++ b\\n@@ -1 +1 @@\\n-# Diff\\n+# Looks fine\\n"'));
assert.deepEqual(edited.result, { edited: true, diff: "--- a\n+++ b\n@@ -1 +1 @@\n-# Diff\n+# Looks fine\n" });
assert.equal(edited.shown.length, 1);
assert.match(edited.shown[0]!, /pr-12-diff\.md$/);
assert.equal(existsSync(edited.shown[0]!), false, "the document is removed once relay ends");
console.log("ok   edits in relay come back as the diff");

assert.deepEqual((await review(standIn("accepts", 'echo "no changes — the human accepted the document as written"'))).result, { edited: false });
assert.deepEqual((await review(standIn("closes", "exit 1"))).result, { edited: false });
console.log("ok   an unchanged or closed document is no edit");

assert.deepEqual((await review(standIn("breaks", 'echo "bad usage" >&2; exit 2'))).result, { error: "bad usage" });
assert.match(JSON.stringify((await review(join(home, "missing"))).result), /not an executable file/);
console.log("ok   a broken or missing relay is an error");

assert.equal(documentName(undefined), "document.md");
assert.equal(documentName("notes"), "notes.md");
console.log("ok   document names are safe and end in .md");
