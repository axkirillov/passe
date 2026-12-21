import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { arrange, minimumWidth, paneSettingsOf, type FramePane } from "./frame.ts";
import { pane as line } from "../plugins/line/index.ts";
import lineSettings from "../plugins/line/plugin.json" with { type: "json" };
import { pane as shelf } from "../plugins/log-shelf/index.ts";
import shelfSettings from "../plugins/log-shelf/plugin.json" with { type: "json" };
import { bundledPanes, loadPlugins, panesIn } from "./plugins.ts";

const size = { width: 1600, height: 900 };
const pane = (name: string, side: "left" | "right", order: number, width: number, shown = true): FramePane => ({ name, side, order, width, shown });

{
  const today = panesIn({ plugins: [], problems: [] }, bundledPanes, "/nowhere").panes;
  assert.deepEqual(today.map(p => p.name), ["activity"]);
  today.push({ name: "line", url: line.page, ...lineSettings.pane, side: "right", shown: true });
  today.push({ name: "log-shelf", url: shelf.page, ...shelfSettings.pane, side: "left" });
  const arranged = arrange(today, size);
  assert.deepEqual(arranged.panes.get("activity"), { x: 0, y: 0, width: 340, height: 900 });
  assert.deepEqual(arranged.panes.get("log-shelf"), { x: 340, y: 0, width: 0, height: 900 });
  assert.deepEqual(arranged.panes.get("line"), { x: 1220, y: 0, width: 380, height: 900 });
  assert.deepEqual(arranged.document, { x: 340, y: 0, width: 880, height: 900 });
  const shelved = arrange(today.map((p) => (p.name === "log-shelf" ? { ...p, shown: true } : p)), size);
  assert.deepEqual(shelved.panes.get("log-shelf"), { x: 340, y: 0, width: 230, height: 900 });
  assert.deepEqual(shelved.document, { x: 570, y: 0, width: 650, height: 900 });
  assert.equal(minimumWidth(today), 340 + 380 + 400);
  console.log("ok   the default plugins give today's layout, and the shelf takes room only when shown");
}

{
  const arranged = arrange([pane("b", "left", 5, 100), pane("a", "left", 5, 50), pane("edge", "left", 1, 10), pane("r1", "right", 1, 200), pane("r2", "right", 2, 100)], size);
  assert.equal(arranged.panes.get("edge")!.x, 0);
  assert.equal(arranged.panes.get("a")!.x, 10);
  assert.equal(arranged.panes.get("b")!.x, 60);
  assert.equal(arranged.panes.get("r1")!.x, 1400);
  assert.equal(arranged.panes.get("r2")!.x, 1300);
  assert.deepEqual(arranged.document, { x: 160, y: 0, width: 1140, height: 900 });
  console.log("ok   lower order sits nearer the window edge, and equal orders fall back to plugin names");
}

{
  const arranged = arrange([pane("gone", "right", 1, 0)], size);
  assert.deepEqual(arranged.document, { x: 0, y: 0, width: 1600, height: 900 });
  assert.equal(arrange([pane("wide", "left", 1, 2000)], size).document.width, 0);
  console.log("ok   a zero-width pane leaves its room to the document, and the document never goes negative");
}

{
  assert.deepEqual(paneSettingsOf({ side: "left", order: 1, width: 10 }), { side: "left", order: 1, width: 10, shown: true });
  assert.match(paneSettingsOf(undefined) as string, /needs a pane entry/);
  assert.match(paneSettingsOf({ side: "top", order: 1, width: 10 }) as string, /left or right/);
  assert.match(paneSettingsOf({ side: "left", width: 10 }) as string, /order/);
  assert.match(paneSettingsOf({ side: "left", order: 1, width: -1 }) as string, /width/);
  assert.match(paneSettingsOf({ side: "left", order: 1, width: 1, shown: "yes" }) as string, /shown/);
  console.log("ok   pane settings name a side, an order and a width, with no defaults in code");
}

{
  const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-frame-")));
  mkdirSync(join(home, "line"));
  writeFileSync(join(home, "line", "index.ts"), 'export const pane = { page: "passe-ui://app/line.html" };');
  writeFileSync(join(home, "line", "plugin.json"), JSON.stringify({ pane: { side: "left", order: 1, width: 300 } }));
  mkdirSync(join(home, "notes"));
  writeFileSync(join(home, "notes", "index.ts"), `export const pane = { page: "notes.html" };\n`);
  writeFileSync(join(home, "notes", "notes.html"), "<!doctype html>");
  writeFileSync(join(home, "notes", "plugin.json"), JSON.stringify({ pane: { side: "right", order: 20, width: 200 } }));
  mkdirSync(join(home, "activity"));
  writeFileSync(join(home, "activity", "index.ts"), `export const cli = { name: "x", summary: "x", run: () => 0 };\n`);
  const loaded = await loadPlugins(home);
  const { panes, problems } = panesIn(loaded, bundledPanes, home);
  assert.deepEqual(problems, []);
  assert.deepEqual(panes.map((p) => p.name).sort(), ["activity", "line", "notes"]);
  assert.deepEqual(panes.find((p) => p.name === "line"), { name: "line", url: "passe-ui://app/line.html", side: "left", order: 1, width: 300, shown: true });
  assert.equal(panes.find((p) => p.name === "notes")!.url, pathToFileURL(join(home, "notes", "notes.html")).href);
  console.log("ok   settings move an installed pane, an installed plugin adds one, and a same-named plugin without a pane leaves the default alone");

  mkdirSync(join(home, "log-shelf"));
  writeFileSync(join(home, "log-shelf", "index.ts"), `export const pane = { page: "shelf.html" };\n`);
  writeFileSync(join(home, "log-shelf", "shelf.html"), "<!doctype html>");
  writeFileSync(join(home, "log-shelf", "plugin.json"), JSON.stringify({ pane: { side: "right", order: 5, width: 150 } }));
  const replacing = panesIn(await loadPlugins(home), bundledPanes, home).panes.filter((p) => p.name === "log-shelf");
  assert.deepEqual(replacing.map((p) => [p.url, p.side, p.width]), [[pathToFileURL(join(home, "log-shelf", "shelf.html")).href, "right", 150]]);
  console.log("ok   the optional log shelf uses the installed pane");

  writeFileSync(join(home, "activity", "plugin.json"), JSON.stringify({ pane: { side: "middle", order: 1, width: 300 } }));
  const bad = panesIn(await loadPlugins(home), bundledPanes, home);
  assert.equal(bad.panes.find((p) => p.name === "activity")!.width, 340);
  assert.match(bad.problems[0], /plugin activity: .*left or right.*keeps its default/);
  console.log("ok   broken settings for a default pane keep the default and say why");

  mkdirSync(join(home, "stray"));
  writeFileSync(join(home, "stray", "index.ts"), `export const pane = { page: "../notes/notes.html" };\n`);
  mkdirSync(join(home, "unset"));
  writeFileSync(join(home, "unset", "index.ts"), `export const pane = { page: "passe-ui://app/line.html" };\n`);
  const strays = await loadPlugins(home);
  assert.ok(strays.problems.some((p) => /plugin stray: pane.page must stay inside/.test(p)));
  assert.ok(strays.problems.some((p) => /plugin unset: plugin.json needs a pane entry/.test(p)));
  const refused = panesIn(strays, bundledPanes, home);
  assert.equal(refused.panes.some((p) => p.name === "stray" || p.name === "unset"), false);
  assert.ok(refused.problems.some((p) => /plugin stray: pane.page must stay inside/.test(p)));
  assert.ok(refused.problems.some((p) => /plugin unset: plugin.json needs a pane entry/.test(p)));
  console.log("ok   a pane outside its folder or without settings is refused and named");
}
