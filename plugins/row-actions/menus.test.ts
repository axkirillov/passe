import { switcherRowItems as rowItems } from "../../src/fixture-line-switcher.ts";
import { fixtureCatalog } from "../../src/fixture-catalog.ts";
import assert from "node:assert/strict";
import type { Bucket, Session } from "../../src/line.ts";
import { restartFor, withRestart, type Act, type Item, type Restart } from "../../src/rowmenu.ts";
import { linksOf, parkedItems, withKeys, scheduledItems, rowItems as coreRowItems } from "./menus.ts";
import { configureModels, pickFlags, pickFromAct } from "../../src/models.ts";

function session(over: Partial<Session> = {}): Session {
  return {
    agent: "claude", pid: 1234, sessionId: "fixture", cwd: "/fixture/tree", name: "tree", worktree: "tree",
    steps: [], status: "idle", first: false,
    tooFull: false, bucket: "working", detail: "fixture", ...over,
  };
}
const labels = (items: Item[]) => items.map(item => item.kind === "separator" ? "—" : item.label);
function action(items: Item[], act: string): Extract<Item, { kind: "act" }> | undefined {
  for (const item of items) {
    if (item.kind === "act" && item.act === act) return item;
    if (item.kind === "submenu") {
      const found = action(item.items, act);
      if (found) return found;
    }
  }
  return undefined;
}
function submenu(items: Item[], name: string) {
  const item = items.find(item => item.kind === "submenu" && item.label === name);
  assert.ok(item?.kind === "submenu");
  return item;
}

assert.ok(!labels(coreRowItems(session())).includes("Switch to"));
assert.ok(action(coreRowItems(session({ archiving: true, stalled: "missing" })), "askEndAgain"), "a stalled archive offers Ask again");
assert.ok(!action(coreRowItems(session({ archiving: true })), "askEndAgain"), "an archive still in progress does not");
assert.ok(!action(coreRowItems(session({ archiving: true, stalled: "missing" })), "archive"));
assert.ok(action(coreRowItems(session()), "park"));
for (const broken of [() => [{ label: "Unknown", models: ["missing"] }], () => { throw new Error("bad config"); }]) {
  const menu = coreRowItems(session(), undefined, broken);
  assert.equal(submenu(menu, "Switch to").items[0].kind, "note");
  assert.ok(action(menu, "log"));
}
function family(items: Item[], name: string) {
  return submenu(submenu(items, "Switch to").items, name);
}

assert.deepEqual(labels(parkedItems()), ["Open", "—", "Opus 5.5", "Fable 5.2", "Astra", "6.2 Sol", "—", "Archive it", "Forget", "—", "Copy name"]);
assert.deepEqual(labels(scheduledItems()), ["Open", "—", "Wake now", "Wake with a message…", "Park it", "Archive it", "Forget", "—", "Copy name"]);
assert.deepEqual(labels(submenu(parkedItems(), "Open").items), ["Task", "Log"]);
const prLink = { label: "PR #3586", url: "https://example.test/pull/3586" };
const ticketLink = { label: "PROJ-6378", url: "https://example.atlassian.net/browse/PROJ-6378" };
assert.deepEqual(labels(submenu(parkedItems([prLink]), "Open").items), ["Task", "Log", "PR #3586"]);
assert.ok(action(parkedItems([prLink]), "url:https://example.test/pull/3586"));
assert.deepEqual(labels(submenu(parkedItems([prLink, ticketLink]), "Open").items), ["Task", "Log", "PR #3586", "PROJ-6378"]);
assert.deepEqual(labels(submenu(scheduledItems([ticketLink]), "Open").items), ["Task", "Log", "PROJ-6378"]);
assert.deepEqual(linksOf({ prs: [{ number: 3586, url: prLink.url }, { number: 7, url: "https://example.test/pull/7" }] }), [prLink, { label: "PR #7", url: "https://example.test/pull/7" }]);
assert.deepEqual(linksOf({ pr: { number: 3586, url: prLink.url }, ticket: { key: "PROJ-6378", url: ticketLink.url } }), [prLink, ticketLink]);
assert.deepEqual(labels(submenu(rowItems(session({ pr: { number: 3586, url: "https://example.test/pull/3586" }, ticket: { key: "PROJ-6378", url: "https://example.atlassian.net/browse/PROJ-6378" } })), "Open").items), ["Task", "Log", "PR #3586", "PROJ-6378"]);
assert.equal(submenu(rowItems(session()), "Open").items.some(item => item.kind === "act" && item.act.startsWith("url:")), false);
assert.equal(submenu(parkedItems(), "Open").items.some(item => item.kind === "act" && item.act.startsWith("url:")), false);
assert.ok(action(parkedItems(), "wake:opus:max"));
assert.ok(action(parkedItems(), "wake:sol:medium"));
assert.equal(action(parkedItems(), "move:sol:medium"), undefined);
assert.equal(submenu(parkedItems(), "Opus 5.5").checked, false);
const wasOpus = parkedItems(undefined, { agent: "claude", model: "claude-opus-5-5", effort: "xhigh" });
assert.equal(submenu(wasOpus, "Opus 5.5").checked, true);
assert.equal(submenu(wasOpus, "Fable 5.2").checked, false);
assert.equal(action(submenu(wasOpus, "Opus 5.5").items, "wake:opus:xhigh")?.checked, true);
assert.equal(action(wasOpus, "wake:opus:max")?.checked, false);
const wasAstra = parkedItems(undefined, { agent: "pi", model: "gpt-6.2-astra", effort: "high" });
assert.equal(submenu(wasAstra, "Astra").checked, true);
assert.equal(action(submenu(wasAstra, "Astra").items, "wake:astra:high")?.checked, true);
assert.deepEqual(labels(wasOpus).slice(0, 4), ["Wake now", "Wake with a message…", "Open", "—"]);
assert.equal(wasOpus[0].kind === "act" && wasOpus[0].act, "wake:opus:xhigh");
assert.equal(wasOpus[1].kind === "act" && wasOpus[1].act, "wakeWith:opus:xhigh");
assert.equal(wasAstra[0].kind === "act" && wasAstra[0].act, "wake:astra:high");
const wasUnknown = parkedItems(undefined, { agent: "pi", model: "gone-model" });
assert.equal(wasUnknown[0].kind === "act" && wasUnknown[0].act, "wake:sol:medium");
const wasModelOnly = parkedItems(undefined, { agent: "claude", model: "claude-fable-5-2" });
assert.equal(submenu(wasModelOnly, "Fable 5.2").checked, true);
assert.ok(submenu(wasModelOnly, "Fable 5.2").items.every(item => item.kind !== "act" || item.checked === false));

assert.deepEqual(labels(rowItems(session())), [
  "Open", "—", "Switch to", "—",
  "Park it", "Snooze it…", "Schedule it…", "Archive it", "Close", "—", "Copy name", "More",
]);
for (const agent of ["pi", "claude"] as const) assert.deepEqual(labels(submenu(rowItems(session({ agent })), "Switch to").items), ["Claude", "GPT"]);
assert.deepEqual(labels(submenu(rowItems(session()), "More").items), ["Rename…", "Requests first"]);
assert.deepEqual(labels(rowItems(session({ agent: "pi" }))), [
  "Open", "—", "Switch to", "—",
  "Park it", "Snooze it…", "Schedule it…", "Archive it", "Close", "—", "Copy name", "More",
]);
assert.deepEqual(labels(coreRowItems(session(), undefined, undefined, [])).filter(label => /it|Close/.test(label)), ["Park it", "Archive it", "Close"], "with waiting off, Snooze and Schedule are not offered");
assert.deepEqual(labels(family(rowItems(session({ address: "tree:@1.%1" })), "Claude").items), ["Opus 5.5", "Opus 5.5 with Chrome", "Fable 5.2", "Fable 5.2 with Chrome"]);
assert.deepEqual(labels(family(rowItems(session({ address: "tree:@1.%1" })), "GPT").items), ["Astra", "6.2 Sol"]);
assert.deepEqual(action(rowItems(session()), "park"), { kind: "act", label: "Park it", act: "park", key: "p" });
assert.deepEqual(labels(rowItems(session({ parking: true }))).slice(-5), ["—", "Parking — waiting for its note.", "—", "Copy name", "More"]);
assert.deepEqual(labels(rowItems(session({ archiving: true }))).slice(-5), ["—", "Archiving — waiting for its note.", "—", "Copy name", "More"]);
assert.deepEqual(labels(rowItems(session({ archiving: true, closing: true }))).slice(-5), ["—", "Closing — waiting for its note.", "—", "Copy name", "More"]);
for (const waiting of [{ parking: true }, { scheduling: true }, { archiving: true }, { archiving: true, closing: true }]) {
  assert.equal(action(rowItems(session(waiting)), "close"), undefined, "Close is not offered while a note is awaited");
}
assert.equal(action(rowItems(session({ parking: true })), "archive"), undefined);
assert.equal(action(rowItems(session({ archiving: true })), "park"), undefined);
assert.equal(action(rowItems(session({ bucket: "noWindow" })), "park"), undefined);
assert.deepEqual(action(rowItems(session()), "archive"), { kind: "act", label: "Archive it", act: "archive", key: "a" });
assert.equal(action(rowItems(session({ bucket: "noWindow" })), "archive"), undefined);
const ticketed = { ticket: { key: "PROJ-6378", url: "https://example.atlassian.net/browse/PROJ-6378" }, workflow: { name: "feature", phase: "cleanup", status: "running" } };
assert.equal(action(rowItems(session()), "done"), undefined, "without a workflow Done is Close, so only Close is offered");
assert.deepEqual(action(rowItems(session({ workflow: { name: "feature", phase: "cleanup", status: "running" } })), "done"), { kind: "act", label: "Done", act: "done", key: "d" });
assert.deepEqual(action(rowItems(session(ticketed)), "done"), { kind: "act", label: "Done", act: "done", key: "d" });
assert.equal(labels(rowItems(session(ticketed))).indexOf("Done"), labels(rowItems(session(ticketed))).indexOf("Archive it") + 1);
assert.equal(action(rowItems(session({ ...ticketed, archiving: true })), "done"), undefined);
assert.equal(action(rowItems(session({ ...ticketed, bucket: "noWindow" })), "done"), undefined);
console.log("ok   a row on a workflow gets Done under Archive it, and only while it can still be archived");
const copyName = (item?: Item) => item?.kind === "act" && item.act === "copyName";
assert.ok(copyName(rowItems(session()).at(-2)));
assert.ok(copyName(parkedItems(undefined, { agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }).at(-1)));
assert.ok(copyName(scheduledItems().at(-1)));
console.log("ok   live, parked and scheduled rows all keep Copy name near the bottom");
assert.deepEqual(submenu(rowItems(session()), "Open").items, [
  { kind: "act", label: "Task", act: "task", key: "t" },
  { kind: "act", label: "Log", act: "log", key: "l" },
]);
const waiting = { document: "/fixture/ask.md", since: 1000, onScreen: false };
const navigation = rowItems(session({ request: waiting, pr: { number: 3451, url: "https://example.test/3451" } }));
assert.deepEqual(navigation.slice(2, 5).map(item => item.kind === "separator" ? "—" : item.label), ["Switch to", "Show request", "—"]);
assert.deepEqual(navigation[3], { kind: "act", label: "Show request", act: "show", key: "h" });
assert.deepEqual(action(submenu(navigation, "Open").items, "url:https://example.test/3451"), { kind: "act", label: "PR #3451", act: "url:https://example.test/3451", key: "p" });
assert.equal(action(rowItems(session({ request: { ...waiting, onScreen: true } })), "show"), undefined);
assert.equal(action(rowItems(session()), "url:https://example.test/3451"), undefined);
console.log("ok   navigation, runtime, priority and lifecycle groups keep their state-aware actions");

const runningWorkflow = { name: "default", phase: "research", status: "running" };
const workflowItems = rowItems(session({ workflow: runningWorkflow }));
assert.equal(workflowItems.some((i) => i.kind === "note"), false);
assert.ok(family(workflowItems, "Claude").items.some(i => i.kind === "submenu" && i.label === "Opus 5.5"));
assert.ok(action(workflowItems, "move:sol:medium"));
assert.equal(action(workflowItems, "pause"), undefined);

function picks(over: Partial<Session>, pending?: Restart) {
  return family(rowItems(session(over), pending), over.agent === "pi" ? "GPT" : "Claude").items.map(item => {
    assert.ok(item.kind === "submenu");
    return [item.label, item.checked, item.items.filter(child => child.kind === "act" && child.checked).map(child => {
      assert.ok(child.kind === "act");
      return child.act;
    })];
  });
}
const none = [["Opus 5.5", false, []], ["Fable 5.2", false, []]];
assert.deepEqual(picks({}), none);
assert.deepEqual(picks({ model: "claude-sonnet-5", effort: "xhigh" }), none);
assert.deepEqual(picks({ model: "claude-opus-5-5", effort: "max" }), [["Opus 5.5", true, ["pick:opus:max"]], ["Fable 5.2", false, []]]);
assert.deepEqual(picks({ model: "claude-opus-5-5", effort: "high" }), [["Opus 5.5", true, ["pick:opus:high"]], ["Fable 5.2", false, []]]);
assert.deepEqual(picks({ effort: "high" }), none);
assert.deepEqual(picks({ model: "claude-opus-5-5" }, restartFor("pick:opus:max")), [["Opus 5.5", true, ["pick:opus:max"]], ["Fable 5.2", false, []]]);
assert.deepEqual(picks({ model: "claude-fable-5-2" }, restartFor("pick:fable:max")), [["Opus 5.5", false, []], ["Fable 5.2", true, ["pick:fable:max"]]]);
assert.deepEqual(submenu(family(rowItems(session({ model: "claude-opus-5-5" })), "Claude").items, "Fable 5.2").items[0], { kind: "act", label: "High", act: "move:fable:high", checked: false, key: "h" });
console.log("ok   current and queued model/effort choices retain their exact ticks and action IDs");

const onOpus = rowItems(session({ model: "claude-opus-5-5", effort: "high" }));
for (const effort of ["high", "xhigh", "max"]) {
  assert.ok(action(onOpus, `pick:opus:${effort}`), `Opus ${effort} restarts the session it is already on`);
  assert.equal(action(onOpus, `move:opus:${effort}`), undefined);
  assert.ok(action(onOpus, `move:fable:${effort}`), `Fable ${effort} hands off instead of resuming Opus's conversation`);
  assert.equal(action(onOpus, `pick:fable:${effort}`), undefined);
}
const modelUnknown = rowItems(session({ effort: "high" }));
for (const model of ["opus", "fable"]) {
  assert.ok(action(modelUnknown, `move:${model}:high`), "a row whose model cannot be read is handed off, not resumed");
  assert.equal(action(modelUnknown, `pick:${model}:high`), undefined);
}
const movingToFable = rowItems(session({ model: "claude-opus-5-5", effort: "high", moving: { model: "fable", effort: "max" } }));
assert.equal(action(movingToFable, "move:fable:max")!.checked, true);
assert.equal(action(movingToFable, "pick:opus:high")!.checked, false);
console.log("ok   changing the model hands off, changing the effort on that model restarts");

assert.equal(action(rowItems(session({ first: undefined })), "first"), undefined);
for (const first of [false, true]) assert.equal(action(rowItems(session({ first })), "first")!.checked, first);
for (const named of [undefined, "the flaky test hunt"]) {
  const items = submenu(rowItems(session({ named })), "More").items;
  assert.deepEqual(action(items, "rename"), { kind: "act", label: "Rename…", act: "rename", key: "r" });
  assert.equal(items.indexOf(action(items, "rename")!) + 1, items.indexOf(action(items, "first")!));
}
assert.ok(action(rowItems(session({ bucket: "noWindow" })), "rename"));
assert.ok(action(rowItems(session({ workflow: { name: "default", phase: "research", status: "running" } })), "rename"));
assert.equal(rowItems(session({ tooFull: true })).some(item => item.kind === "note"), false);
for (const status of ["idle", "busy", "shell", "waiting"]) {
  const items = submenu(rowItems(session({ status })), "More").items;
  assert.equal(action(items, "pause"), undefined);
  assert.equal(items.some(item => item.kind === "act" && /^(Pause|Resume)$/.test(item.label)), false);
}
console.log("ok   priority remains available without pause/resume controls");

const pi = rowItems(session({ agent: "pi" }));
assert.equal(action(pi, "pick:opus:high"), undefined);
assert.ok(action(pi, "move:opus:high"));
assert.ok(action(pi, "move:fable:max"));
assert.equal(pi.some(item => item.kind === "note"), false);
assert.deepEqual(picks({ agent: "pi" }), [["Astra", false, []], ["6.2 Sol", false, []]]);
assert.deepEqual(labels(family(rowItems(session()), "GPT").items), ["Astra", "6.2 Sol"]);
for (const [model, spec] of [["astra", "gpt-6.2-astra"], ["sol", "gpt-6.2-sol"]] as const) {
  for (const effort of ["medium", "high", "xhigh", "max"] as const) {
    const current = session({ agent: "pi", model: spec, effort });
    const menu = rowItems(current);
    assert.equal(action(menu, `pick:${model}:${effort}`)!.checked, true);
    assert.equal(action(menu, `move:${model}:${effort}`), undefined);
    const other = model === "astra" ? "sol" : "astra";
    assert.ok(action(menu, `move:${other}:${effort}`));
    assert.equal(action(menu, `pick:${other}:${effort}`), undefined);
    const pending = restartFor(`pick:${model}:max`, current)!;
    assert.equal(action(rowItems(current, pending), `pick:${model}:max`)!.checked, true);
    assert.equal(withRestart(pending, restartFor(`pick:${model}:max`, current)!), undefined);
  }
  for (const request of [undefined, waiting, { ...waiting, onScreen: true }]) {
    const menu = rowItems(session({ moving: { model, effort: "high" }, request }));
    assert.equal(action(menu, `move:${model}:high`)!.checked, true);
    assert.equal(action(menu, `move:${model}:medium`)!.checked, false);
  }
}
const piOnAstra = session({ agent: "pi", model: "gpt-6.2-astra", effort: "high" });
assert.deepEqual(restartFor("pick:astra:max", piOnAstra), { flag: "--thinking max", label: "Max", choice: { model: "astra", effort: "max" } });
const opusRow = session({ model: "claude-opus-5-5" });
const chrome = restartFor("pick:opus:max:chrome", opusRow)!;
assert.deepEqual(chrome, { flag: "--effort max --chrome", label: "Max with Chrome", choice: { model: "opus", effort: "max" }, chrome: true });
assert.equal(restartFor("pick:fable:max:chrome", opusRow), undefined);
assert.equal(restartFor("pick:astra:max:chrome", piOnAstra), undefined);
assert.equal(restartFor("pick:opus:max:firefox" as Act, opusRow), undefined);
assert.equal(withRestart(chrome, chrome), undefined);
assert.deepEqual(withRestart(restartFor("pick:opus:max")!, chrome), chrome);
assert.deepEqual(withRestart(chrome, restartFor("pick:opus:max")!), restartFor("pick:opus:max"));
assert.deepEqual(pickFromAct("move:fable:high:chrome"), { model: "fable", effort: "high", chrome: true });
assert.equal(pickFromAct("move:astra:high:chrome")?.chrome, undefined);
assert.deepEqual(pickFlags({ model: "fable", effort: "high", chrome: true }), ["--model", "claude-fable-5-2", "--effort", "high", "--chrome"]);
const chromeMenu = family(rowItems(session({ model: "claude-opus-5-5", address: "tree:@1.%1" })), "Claude").items;
const acts = (items: Item[]) => items.map(item => item.kind === "act" && item.act);
assert.deepEqual(acts(submenu(chromeMenu, "Opus 5.5 with Chrome").items), acts(submenu(chromeMenu, "Opus 5.5").items).map(act => `${act}:chrome`));
assert.deepEqual(acts(submenu(chromeMenu, "Fable 5.2 with Chrome").items), acts(submenu(chromeMenu, "Fable 5.2").items).map(act => `${act}:chrome`));
assert.ok(acts(submenu(chromeMenu, "Fable 5.2 with Chrome").items).includes("move:fable:max:chrome"));
assert.equal(submenu(chromeMenu, "Opus 5.5").checked, true);
assert.equal(submenu(chromeMenu, "Opus 5.5 with Chrome").checked, false);
const pendingChrome = submenu(rowItems(session({ model: "claude-opus-5-5", address: "tree:@1.%1" }), chrome), "Switch to").items;
assert.equal(action(pendingChrome, "pick:opus:max:chrome")!.checked, true);
assert.equal(action(pendingChrome, "pick:opus:max")!.checked, false);
const movingChrome = family(rowItems(session({ model: "claude-opus-5-5", address: "tree:@1.%1", moving: { model: "fable", effort: "max", chrome: true } })), "Claude").items;
assert.equal(submenu(movingChrome, "Fable 5.2 with Chrome").checked, true);
assert.equal(submenu(movingChrome, "Fable 5.2").checked, false);
assert.deepEqual(labels(submenu(submenu(rowItems(session({ agent: "pi", address: "tree:@1.%1" })), "Switch to").items, "Claude").items), ["Opus 5.5", "Opus 5.5 with Chrome", "Fable 5.2", "Fable 5.2 with Chrome"]);
console.log("ok   each Claude model has a with Chrome twin that restarts or moves with --chrome");
assert.equal(restartFor("pick:sol:max", piOnAstra), undefined);
assert.equal(restartFor("pick:astra:max", session({ model: "claude-opus-5-5" })), undefined);
assert.equal(action(rowItems(session({ agent: "pi", moving: { model: "fable", effort: "max" }, request: waiting })), "move:fable:max")!.checked, true);
console.log("ok   all four models expose efforts; pi restarts only its current model and pending choices cancel");

for (const agent of ["claude", "pi"] as const) {
  for (const bucket of ["needsYou", "idle", "working"] as Bucket[]) {
    const items = rowItems(session({ agent, bucket, workflow: { name: "feature", phase: "cleanup", status: "running" } })).slice(0, -3);
    assert.deepEqual(items.at(-1), { kind: "act", label: "Close", act: "close", key: "l" });
    assert.deepEqual(items.at(-2), { kind: "act", label: "Done", act: "done", key: "d" });
    assert.deepEqual(items.at(-3), { kind: "act", label: "Archive it", act: "archive", key: "a" });
    assert.deepEqual(items.at(-4), { kind: "act", label: "Schedule it…", act: "schedule", key: "c" });
    assert.deepEqual(items.at(-5), { kind: "act", label: "Snooze it…", act: "snooze", key: "n" });
    assert.deepEqual(items.at(-6), { kind: "act", label: "Park it", act: "park", key: "p" });
    assert.equal(items.at(-7)?.kind, "separator");
  }
  const stray = rowItems(session({ agent, bucket: "noWindow" }));
  assert.equal(action(stray, "close"), undefined);
  assert.deepEqual(labels(stray).slice(-4), ["Bring it back", "—", "Copy name", "More"]);
}
console.log("ok   every pane-backed session keeps Close; the no-window safety exception remains");
console.log("\nall ok");

const letters = (items: Item[]) => items.flatMap(item => item.kind === "act" || item.kind === "submenu" ? [item.key] : []);
const everything = { request: { document: "/fixture/ask.md", since: 1000, onScreen: false }, pr: { number: 12, url: "https://example.test/12" }, ...ticketed, address: "tree:@1.%1" };
assert.deepEqual(letters(rowItems(session(everything))), ["o", "s", "h", "p", "n", "c", "a", "d", "l", "y", "m"]);
assert.deepEqual(letters(rowItems(session({ bucket: "noWindow" }))), ["o", "s", "b", "c", "m"]);
assert.deepEqual(letters(submenu(rowItems(session(everything)), "Open").items), ["t", "l", "p", "r"]);
assert.deepEqual(letters(submenu(rowItems(session(everything)), "Switch to").items), ["c", "g"]);
assert.deepEqual(letters(family(rowItems(session(everything)), "Claude").items), ["o", "p", "f", "a"]);
assert.deepEqual(letters(submenu(rowItems(session()), "More").items), ["r", "e"]);
assert.deepEqual(letters(submenu(family(rowItems(session()), "Claude").items, "Opus 5.5").items), ["m", "h", "x", "a"]);
assert.deepEqual(letters(family(rowItems(session()), "GPT").items), ["a", "s"]);
assert.deepEqual(letters(parkedItems(linksOf({ pr: { number: 12, url: "https://example.test/12" }, ticket: ticketed.ticket }), { agent: "claude", model: "claude-opus-5-5", effort: "max" })), ["w", "m", "o", "p", "f", "a", "s", "r", "g", "c"]);
assert.deepEqual(letters(scheduledItems()), ["o", "w", "m", "p", "a", "f", "c"]);
console.log("ok   each item takes the first letter of its label that is still free on its page");

const alphabet = [..."abcdefghijklmnopqrstuvwxyz"].map((letter): Item => ({ kind: "act", label: letter, act: "copyName" }));
const crowded = withKeys([...alphabet, ...Array.from({ length: 11 }, (): Item => ({ kind: "act", label: "Copy name", act: "copyName" }))]);
assert.deepEqual(letters(crowded).slice(24), ["y", "z", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", undefined]);
console.log("ok   once every letter is taken an item gets 1–9 then 0, and after that no key");

configureModels({ ...fixtureCatalog, aliases: { workhorse: { model: "opus", effort: "medium" }, nerd: { model: "sol", effort: "xhigh" } } });
const current = session({ model: "claude-opus-5-5", effort: "medium" });
const aliases = submenu(submenu(rowItems(current), "Switch to").items, "Aliases").items;
assert.deepEqual(aliases, [
  { kind: "act", label: "workhorse (Opus 5.5, Medium)", act: "pick:opus:medium", key: "w", checked: true },
  { kind: "act", label: "nerd (6.2 Sol, XHigh)", act: "move:sol:xhigh", key: "n", checked: false },
]);
assert.equal(restartFor("pick:opus:medium", current)?.flag, "--effort medium");
assert.deepEqual(pickFlags(pickFromAct("move:sol:xhigh")!), ["--model", "openai-codex/gpt-6.2-sol", "--thinking", "xhigh"]);
