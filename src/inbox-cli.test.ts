import "./fixture-profiles.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { inboxFromCli, startedOn, type Begin } from "./inbox-cli.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function run(args: string[], begin?: Begin): { code: number | string; lines: string[] } {
  const lines: string[] = [];
  try {
    return { code: inboxFromCli(args, dir, (line) => lines.push(line), begin), lines };
  } catch (e) {
    return { code: (e as Error).message, lines };
  }
}

const dir = mkdtempSync(join(tmpdir(), "passe-inbox-cli-"));
try {
  check("an empty inbox lists nothing", run([]).lines, []);
  const added = run(["add", "look", "at", "the", "feed"]);
  const id = added.lines[0]!;
  check("add prints the new id", /^[0-9]{8}-[0-9]{6}-[0-9a-f]{8}$/.test(id), true);
  check("list prints id and title", run(["list"]).lines, [`${id}  look at the feed`]);
  run(["edit", id, "look", "again"]);
  check("edit changes the text", run([]).lines, [`${id}  look again`]);
  check("add with no text is refused", run(["add"]).code, "an inbox item needs some text.");
  check("removing a missing item is refused", run(["remove", "20261028-000000-00000000"]).code, "there is no inbox item 20261028-000000-00000000.");
  check("remove empties it", [run(["remove", id]).code, run([]).lines], [0, []]);
  check("an unknown verb shows the usage", run(["begin"]).code, "usage: passe inbox [list] | add <text> | edit <id> <text> | remove <id> | start <id>");

  const kept = run(["add", "fix", "the", "feed"]).lines[0]!;
  const begun: string[] = [];
  const refused = run(["start", kept], (text) => { begun.push(text); return { ok: false, why: "choose a supported model and effort." }; });
  check("a start that does not begin keeps the item", [refused.code, begun, run([]).lines], ["fix the feed did not start: choose a supported model and effort.", ["fix the feed"], [`${kept}  fix the feed`]]);
  const failed = run(["start", kept], () => {
    check("a second start cannot claim the item", String(run(["start", kept], () => ({ ok: true, dir: "duplicate" })).code).includes("already running"), true);
    return { ok: false, dir: "/tasks/fix", why: "launch failed" };
  });
  check("launch failure preserves the item and names the task", [failed.code, run([]).lines], ["fix the feed did not start: launch failed Check /tasks/fix before retrying.", [`${kept}  fix the feed`]]);
  const started = run(["start", kept], () => ({ ok: true, dir: "/tasks/fix" }));
  check("a started item leaves the inbox and names its task", [started.code, started.lines, run([]).lines], [0, ["started fix the feed; its task is /tasks/fix"], []]);
  check("starting a missing item is refused", run(["start", kept]).code, `there is no inbox item ${kept}.`);

  const workflows = [{ name: "bug" }, { name: "feature" }];
  check("an item marked with a workflow's type starts on that workflow", startedOn("---\ntype: Bug\n---\nPROJ-1 broke\nhttps://example.atlassian.net/browse/PROJ-1", workflows), { workflow: "bug" });
  check("a type no workflow is named for starts on the Claude pick", startedOn("---\ntype: Story\n---\nPROJ-1 build it", workflows), "claude");
  check("an unmarked item starts on the Claude pick", startedOn("PROJ-1 build it", workflows), "claude");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
