import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { add, edit, list, read, remove, titleOf } from "./inbox.ts";
import { inboxContext, orderedInbox } from "./inbox-sources.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function throws(name: string, act: () => unknown, want: string) {
  try {
    act();
    check(name, "no error", want);
  } catch (e) {
    check(name, (e as Error).message, want);
  }
}

const dir = mkdtempSync(join(tmpdir(), "passe-inbox-"));
try {
  check("a missing inbox is empty", list(join(dir, "nowhere")), []);

  const older = add("  look at the feed\nit drops custom_label_0  ", dir, new Date(2026, 9, 28, 9, 0, 0));
  const newer = add("dark mode for the pages panel", dir, new Date(2026, 9, 28, 10, 0, 0));
  check("the text is trimmed", older.text, "look at the feed\nit drops custom_label_0");
  check("the id starts with when it was added", older.id.slice(0, 15), "20261028-090000");
  check("the title is the first line", titleOf(older), "look at the feed");
  check("newest first", list(dir).map((i) => i.id), [newer.id, older.id]);

  const changed = edit(older.id, "look at the feed again", dir, 5);
  check("an edit keeps when it was added", [changed.addedAt, changed.editedAt], [older.addedAt, 5]);
  check("an edit is read back", read(older.id, dir)?.text, "look at the feed again");

  throws("empty text is refused", () => add("   ", dir), "an inbox item needs some text.");
  throws("editing a missing item is refused", () => edit("20261028-090000-00000000", "x", dir), "there is no inbox item 20261028-090000-00000000.");
  check("an id that is not one is not read", read("../../etc/passwd", dir), undefined);

  writeFileSync(join(dir, "20261028-110000-deadbeef.json"), "{ not json");
  writeFileSync(join(dir, "notes.txt"), "stray");
  check("broken and stray files are skipped", list(dir).length, 2);

  check("remove says it removed", remove(newer.id, dir), true);
  check("removing twice says it did not", remove(newer.id, dir), false);
  check("no temporary files are left", readdirSync(dir).filter((n) => n.endsWith(".tmp")), []);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

{
  const items = ["a", "b", "c"].map((id, addedAt) => ({ id, text: id, addedAt }));
  const context = inboxContext(dir);
  check("no sources leave inbox order unchanged", orderedInbox(items, [], context), items);
  const listed = orderedInbox(items, [{ name: "one", priority: () => ["c", "unknown"] }, { name: "two", priority: () => ["c", "a"] }], context);
  check("sources pin existing items once; the rest keep their order", listed.map(({ id, onTop }) => [id, !!onTop]), [["c", true], ["a", true], ["b", false]]);
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
