import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-waiting-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { bundledWaiting, useWaiting, waiting, waitingSteps, waitingPage, waitingSettingsFile } = await import("./waiting.ts");
const { waitingOf } = await import("./waiting-api.ts");
const { readWaitingSettings } = await import("./waiting-settings.ts");
const { installedWaitingIn, loadPlugins } = await import("./plugins.ts");
const { initWaiting, waitingCliIn } = await import("./waiting-load.ts");
type Plugins = Awaited<ReturnType<typeof loadPlugins>>;
const bundled = bundledWaiting();
const bundledCli = bundled.cli;

const settings = waitingSettingsFile();
let stamp = 1;
function setEnabled(enabled: unknown) {
  mkdirSync(join(settings, ".."), { recursive: true });
  writeFileSync(settings, JSON.stringify({ enabled }));
  utimesSync(settings, stamp, stamp++);
}

try {
  assert.equal(waiting(), bundled, "with no settings, passe uses its own waiting");
  setEnabled(false);
  assert.equal(waiting(), undefined, "enabled: false turns waiting off");
  setEnabled(true);
  assert.equal(waiting(), bundled, "the setting is read again once its file changes");
  setEnabled("no");
  assert.equal(waiting(), bundled, "settings the schema refuses leave waiting on");
  rmSync(settings);
  console.log("ok   waiting is on by default, and enabled: false in its plugin.json turns it off");

  const settingsDir = join(home, "settings-plugins");
  const legacy = () => ({ everySeconds: 120, timeoutSeconds: 45 });
  const writeOwn = (value: unknown) => {
    mkdirSync(join(settingsDir, "waiting"), { recursive: true });
    writeFileSync(join(settingsDir, "waiting", "plugin.json"), JSON.stringify(value));
  };
  assert.deepEqual(readWaitingSettings(settingsDir, legacy), { enabled: true, everySeconds: 120, timeoutSeconds: 45 }, "without its own values, waiting keeps the old schedule key");
  writeOwn({ everySeconds: 300 });
  assert.deepEqual(readWaitingSettings(settingsDir, legacy), { enabled: true, everySeconds: 300, timeoutSeconds: 45 });
  writeOwn({ enabled: false, everySeconds: 300, timeoutSeconds: 10 });
  assert.deepEqual(readWaitingSettings(settingsDir, () => { throw new Error("not read"); }), { enabled: false, everySeconds: 300, timeoutSeconds: 10 }, "its own values win, and the old key is not read");
  writeOwn({ everySeconds: 0 });
  assert.throws(() => readWaitingSettings(settingsDir, legacy), /plugin\.json/);
  console.log("ok   the wake-check cadence and limit come from the waiting plugin's settings, else the old schedule key");

  assert.equal(waitingOf(undefined), undefined);
  assert.equal(waitingOf(3), "waiting must return an object.");
  assert.match(waitingOf({ groups: [] }) as string, /^waiting needs groupOf, printLine, /);
  assert.equal(waitingOf({ ...bundled, groups: [{ id: 1 }] }), "waiting.groups must be a list of { id, title, print }.");
  assert.equal(waitingOf({ ...bundled, groups: [{ id: "scheduled", print: "with a wake time" }] }), "waiting.groups must be a list of { id, title, print }.");
  assert.equal(waitingOf({ ...bundled, groups: [{ id: "parked", title: "parked", print: "" }, { id: "x", title: "x", print: "" }, { id: "x", title: "y", print: "" }] }), "waiting.groups uses ids that are taken: parked, x.");
  assert.equal(waitingOf(bundled), bundled);
  console.log("ok   an exported waiting must carry every function core calls and a list of groups");

  const { cli: _bundledCli, page: _bundledPage, ...withoutCli } = bundled;
  const replacement = { ...withoutCli, groups: [] };
  const factory = () => replacement;
  const offered = (...names: string[]): Plugins => ({ plugins: names.map(name => ({ name, dir: join(home, name), waiting: factory })), problems: [] });
  assert.equal(installedWaitingIn(offered("mine")), factory);
  assert.equal(installedWaitingIn(offered("one", "two")), undefined, "two replacements fall back to passe's own");
  assert.deepEqual(initWaiting(offered("mine")), offered("mine"), "a factory that returns a valid waiting raises no problem");
  setEnabled(false);
  assert.equal(waiting(), replacement, "an installed waiting is used whatever the bundled setting says");
  useWaiting(undefined);
  assert.equal(waiting(), undefined);
  rmSync(settings);
  const broken = (waiting: () => unknown): Plugins => ({ plugins: [{ name: "broken", dir: join(home, "broken"), waiting: waiting as Plugins["plugins"][number]["waiting"] }], problems: [] });
  assert.match((initWaiting(broken(() => ({ groups: [] }))) as Plugins).problems.join("\n"), /^plugin broken: waiting needs groupOf, printLine, /);
  assert.equal(waiting(), bundled, "a factory that returns something else leaves passe's own waiting in place");
  assert.deepEqual((initWaiting(broken(() => { throw new Error("no api"); })) as Plugins).problems, ["plugin broken: no api"]);
  assert.equal(waiting(), bundled, "a factory that throws leaves passe's own waiting in place");
  console.log("ok   an installed plugin that exports a waiting factory replaces passe's own");

  const folder = join(home, "custom");
  mkdirSync(folder);
  writeFileSync(join(folder, "card.html"), "<html></html>");
  writeFileSync(join(home, "outside.html"), "<html></html>");
  const custom = { ...replacement, page: "card.html", steps: [{ act: "schedule", label: "Wait…", says: "choose a condition" }] } as const;
  initWaiting({ plugins: [{ name: "custom", dir: folder, waiting: () => custom }], problems: [] });
  assert.equal(waitingPage(), join(folder, "card.html"));
  assert.deepEqual(waitingSteps(), custom.steps);
  for (const page of ["missing.html", "bad.js", "../outside.html", join(folder, "card.html")]) {
    assert.match(waitingOf({ ...custom, page }, folder) as string, /waiting.page/);
  }
  assert.match(waitingOf({ ...custom, steps: [...custom.steps, ...custom.steps] }, folder) as string, /waiting.steps/);
  initWaiting(offered("mine"));
  assert.equal(waitingPage(), undefined);
  assert.deepEqual(waitingSteps(), bundled.steps);
  useWaiting(undefined);
  console.log("ok   the active plugin can supply a waiting card and choose the steps its menu offers");

  const none: Plugins = { plugins: [], problems: [] };
  const found = waitingCliIn(none, "schedule");
  assert.ok(found.ok && found.cli === bundledCli, "passe schedule comes from the bundled plugin");
  setEnabled(false);
  const off = waitingCliIn(none, "schedule");
  assert.ok(!off.ok && off.why.includes("turned off"), "with waiting off there is no passe schedule");
  rmSync(settings);
  useWaiting(replacement);
  const replaced = waitingCliIn(none, "schedule");
  assert.ok(!replaced.ok && replaced.why.includes("does not provide"), "a replacement without its own schedule command offers none");
  const ownCli = { name: "schedule", summary: "", run: () => 0 };
  const own = waitingCliIn({ plugins: [{ name: "mine", dir: home, waiting: factory, cli: [ownCli] }], problems: [] }, "schedule");
  assert.ok(own.ok && own.cli === ownCli);
  useWaiting(undefined);
  console.log("ok   passe schedule is the waiting plugin's command, and goes with it");
} finally {
  rmSync(home, { recursive: true, force: true });
}
