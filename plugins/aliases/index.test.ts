import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadPlugins, namedPicksIn } from "../../src/plugins.ts";
import { aliasesOf, namedPicks } from "./index.ts";

const deep = { "deep review": { model: "sol", effort: "xhigh" } };

assert.deepEqual(namedPicks.picks({ aliases: deep }), deep);
assert.deepEqual(namedPicks.picks(undefined), {}, "no plugin.json means no aliases");
assert.deepEqual(namedPicks.picks({}), {});
assert.throws(() => aliasesOf([]), /must be an object/);
assert.throws(() => aliasesOf({ aliases: [] }), /aliases must map names/);
console.log("ok   the aliases plugin gives the aliases in its settings");

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-aliases-")));
try {
  const dir = join(home, "plugins");
  for (const name of ["aliases", "other"]) {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, "index.ts"), name === "aliases" ? `export * from ${JSON.stringify(join(import.meta.dirname, "index.ts"))};\n` : "export const namedPicks = { picks: () => ({}) };\n");
  }
  for (const name of ["aliases", "other"]) writeFileSync(join(dir, name, "package.json"), '{"type":"module"}\n');
  const both = await loadPlugins(dir);
  assert.ok(both.problems.some((problem) => /more than one plugin provides namedPicks: aliases, other/.test(problem)));
  assert.equal(namedPicksIn(both), undefined, "two providers give no aliases");
  rmSync(join(dir, "other"), { recursive: true });
  const one = await loadPlugins(dir);
  assert.equal(namedPicksIn(one)?.plugin, "aliases");
  assert.equal(namedPicksIn(one)?.dir, join(dir, "aliases"));
  console.log("ok   one installed namedPicks plugin is used, and two are a problem that names both");
} finally {
  rmSync(home, { recursive: true, force: true });
}
