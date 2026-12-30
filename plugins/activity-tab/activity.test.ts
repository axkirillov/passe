import assert from "node:assert/strict";
import { activityStore, stableError, type Activity } from "../../src/activity.ts";
import { relativeTime } from "../../ui/src/relative-time.ts";

class Element {
  tag: string;
  className = "";
  type = "";
  title = "";
  dateTime = "";
  tabIndex = -1;
  disabled = false;
  text = "";
  scrollTop = 0;
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  children: Element[] = [];
  handlers = new Map<string, (() => void)[]>();
  constructor(tag = "div") { this.tag = tag; }
  set textContent(value: string) { this.text = value; this.children = []; }
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(""); }
  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = [...children]; }
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  toggleAttribute(key: string, on: boolean) { if (on) this.attrs.set(key, ""); else this.attrs.delete(key); }
  addEventListener(key: string, fn: () => void) { this.handlers.set(key, [...this.handlers.get(key) ?? [], fn]); }
  removeEventListener(key: string, fn: () => void) { this.handlers.set(key, (this.handlers.get(key) ?? []).filter(one => one !== fn)); }
  click() { if (!this.disabled) for (const fn of this.handlers.get("click") ?? []) fn(); }
  contains() { return false; }
  all(): Element[] { return this.children.flatMap(child => [child, ...child.all()]); }
  querySelectorAll() { return this.all().filter(one => one.tag === "button"); }
}

const page = new Element("document");
Object.assign(globalThis, {
  HTMLElement: Element,
  document: Object.assign(page, { createElement: (tag: string) => new Element(tag), activeElement: null }),
  setInterval: () => 0,
});
const { createActivity: create } = await import("./panel.ts");
function createActivity(host: HTMLElement, now: () => number, fix?: Parameters<typeof create>[3], act?: Parameters<typeof create>[4], options?: Parameters<typeof create>[5]) {
  return create({ activity: { store: activityStore(now), stableError }, relativeTime }, host, now, fix, act, options);
}

{
  const panel = new Element();
  let now = 1000;
  const view = createActivity(panel as unknown as HTMLElement, () => now);
  const age = () => panel.all().find(el => el.tag === "time")!;
  const job = { id: "job", title: "Preparing worktree" };
  view.update({ ...job, state: "running" });
  now += 90_000;
  view.update({ ...job, state: "running", detail: "Cloning" });
  assert.equal(age().textContent, "1m");
  assert.equal(age().dateTime, new Date(1000).toISOString());
  view.update({ ...job, state: "attention" });
  const finished = age();
  assert.equal(finished.dateTime, new Date(now).toISOString());
  assert.equal(finished.tabIndex, 0);
  assert.ok(finished.attrs.get("aria-label"));
  now += 3_600_000;
  view.offerAction(undefined);
  assert.equal(age(), finished);
  assert.equal(finished.textContent, "1h");
  view.dispose();
}

{
  const panel = new Element();
  const counts: number[] = [];
  const view = createActivity(panel as unknown as HTMLElement, Date.now, undefined, undefined, { onCount: count => counts.push(count) });
  const ending = { id: "end", title: "Ending the task" };
  view.update({ ...ending, state: "running", quiet: true });
  assert.equal(counts.at(-1), 0);
  assert.doesNotMatch(panel.textContent, /Ending the task/);
  panel.all().find(el => el.dataset.activityControl === "history")!.click();
  assert.equal(panel.all().some(el => el.tag === "article"), false);
  view.update({ ...ending, state: "running", title: "Waiting for the handoff note" });
  assert.equal(counts.at(-1), 1);
  view.update({ ...ending, state: "success", quiet: true, detail: "tree is archived." });
  assert.equal(counts.at(-1), 0);
  assert.equal(panel.all().some(el => el.tag === "article"), false);
  assert.doesNotMatch(panel.textContent, /tree is archived/);
  view.update({ ...ending, state: "success", detail: "Branch could not be deleted" });
  assert.match(panel.children[0].textContent, /Branch could not be deleted/);
  view.dispose();
}

const host = new Element();
const fixed: Activity[] = [];
const activity = createActivity(host as unknown as HTMLElement, () => 1_000, items => fixed.push(...items));
const fixButtons = () => host.all().filter(one => one.className.split(" ").includes("activity-fix"));

activity.update({ id: "early", state: "attention", title: "Theme failed", detail: "bad json" });
assert.equal(fixButtons().length, 0);
console.log("ok   with no plugin offering an error action, a failure has only ×");
activity.update({ id: "early", state: "attention", title: "", gone: true });
activity.offerAction("fix");

activity.update({ id: "ok", state: "success", title: "Done", detail: "Session parked" });
activity.update({ id: "run", state: "running", title: "Cleaning up worktree" });
assert.equal(fixButtons().length, 0);
console.log("ok   a card that did not fail has no Fix");

activity.update({ id: "bad", state: "attention", title: "Cleanup failed", target: "repo / tree", detail: "git: index.lock exists" });
assert.equal(fixButtons().length, 1);
assert.equal(fixButtons()[0].textContent, "fix");
fixButtons()[0].click();
assert.equal(fixed.length, 1);
assert.equal(fixed[0].title, "Cleanup failed");
assert.equal(fixed[0].target, "repo / tree");
assert.equal(fixed[0].detail, "git: index.lock exists");
assert.equal(fixButtons()[0].textContent, "starting");
assert.equal(fixButtons()[0].disabled, true);
fixButtons()[0].click();
assert.equal(fixed.length, 1);
console.log("ok   a card marked ! hands its title, target and detail to the error action once, under the plugin's label");

{
  const prompted = new Element();
  const went: string[] = [];
  const prompts = createActivity(prompted as unknown as HTMLElement, () => 1_000, () => {}, undefined, { go: pane => went.push(pane) });
  prompts.update({ id: "prompt-up:s", state: "attention", title: "the-tree — prompt up", detail: "Allow Bash?", pane: "s:@1.%1" });
  const buttons = () => prompted.all().filter(one => one.tag === "button");
  const go = buttons().find(one => one.textContent === "go to it")!;
  assert.ok(go, "a prompt-up card offers to go to its session");
  assert.equal(buttons().some(one => one.className.split(" ").includes("activity-fix")), false, "and does not offer to fix it");
  go.click();
  assert.deepEqual(went, ["s:@1.%1"]);
  prompts.update({ id: "prompt-up:s", state: "attention", title: "", gone: true });
  assert.equal(prompted.all().some(one => one.className.split(" ").includes("activity-item")), false, "an answered prompt leaves Activity");
  console.log("ok   a prompt-up card jumps to its pane, and goes when the prompt is answered");
}

{
  const many = new Element();
  let clock = 1_000;
  const batches: string[][] = [];
  const dismissed: string[] = [];
  const failures = createActivity(many as unknown as HTMLElement, () => clock, items => batches.push(items.map(item => item.id)), undefined, { onDismiss: item => dismissed.push(item.id) });
  failures.offerAction("fix");
  const classed = (name: string) => many.all().filter(one => one.className.split(" ").includes(name));
  const fixes = () => classed("activity-fix");
  failures.update({ id: "a", state: "attention", title: "Cleanup failed", target: "repo / a", detail: "index.lock" });
  clock += 60_000;
  failures.update({ id: "b", state: "attention", title: "Passe is using Macchiato", target: "Theme", detail: "bad json" });
  failures.update({ id: "p", state: "attention", title: "tree did not show your reply", pane: "s:@1.%1" });
  assert.equal(classed("activity-group").length, 1, "two open failures, minutes apart, show as one item");
  assert.equal(classed("activity-group")[0].children[0].children[1].textContent, "2 failures");
  assert.deepEqual(classed("activity-member-title").map(one => one.textContent), ["Passe is using Macchiato", "Cleanup failed"]);
  assert.equal(fixes().length, 1, "the group has one fix button, and the failure with a pane has none");
  fixes()[0].click();
  assert.deepEqual(batches, [["b", "a"]]);
  assert.equal(fixes()[0].textContent, "starting");
  fixes()[0].click();
  assert.equal(batches.length, 1, "a group is sent once");

  failures.update({ id: "c", state: "attention", title: "Workflow blocked", detail: "no target" });
  failures.update({ id: "d", state: "attention", title: "pi did not update", detail: "offline" });
  assert.equal(classed("activity-group").length, 2, "failures after the send start a new group");
  const open = fixes().find(one => !one.disabled)!;
  open.click();
  assert.deepEqual(batches.at(-1)!.toSorted(), ["c", "d"]);

  clock += 60_000;
  failures.update({ id: "e", state: "attention", title: "Cleanup failed", detail: "busy" });
  failures.update({ id: "f", state: "attention", title: "Archive failed", detail: "busy" });
  const unsent = classed("activity-group").find(group => group.all().some(one => one.className.split(" ").includes("activity-fix") && !one.disabled))!;
  unsent.all().find(one => one.dataset.activityControl?.startsWith("dismiss:"))!.click();
  assert.deepEqual(dismissed.toSorted(), ["e", "f"], "× on a group dismisses every failure in it");
  console.log("ok   open failures group into one item, one fix button sends them all once, and later ones start a new group");
}

const plain = new Element();
createActivity(plain as unknown as HTMLElement, () => 1_000).update({ id: "bad", state: "attention", title: "Cleanup failed" });
assert.equal(plain.all().filter(one => one.className.split(" ").includes("activity-fix")).length, 0);
console.log("ok   without a fix handler there is no button");

const offered = new Element();
const taken: Activity[] = [];
const offers = createActivity(offered as unknown as HTMLElement, () => 1_000, () => {}, item => taken.push(item));
const takeButtons = () => offered.all().filter(one => one.className.split(" ").includes("activity-act"));
offers.update({ id: "pi-1.5.0", state: "offer", title: "pi 1.5.0 is available", detail: "You have 1.4.0.", action: "Update" });
assert.equal(takeButtons().length, 1);
assert.equal(takeButtons()[0].textContent, "Update");
assert.equal(takeButtons()[0].className.split(" ").includes("beside"), false, "the only button leads");
assert.equal(offered.all().filter(one => one.className === "activity-fix").length, 0);
takeButtons()[0].click();
assert.deepEqual(taken.map(item => item.id), ["pi-1.5.0"]);
offers.update({ id: "pi-1.5.0", state: "running", title: "Updating pi" });
assert.equal(takeButtons().length, 0);
console.log("ok   an offer carries its own button, hands its id back, and loses the button once taken");

{
  const blocked = new Element();
  const retried: string[] = [];
  const blocks = createActivity(blocked as unknown as HTMLElement, () => 1_000, () => {}, item => retried.push(item.id));
  blocks.offerAction("fix");
  const retries = () => blocked.all().filter(one => one.className.split(" ").includes("activity-act"));
  blocks.update({ id: "workflow:/a", state: "attention", title: "Workflow blocked", detail: "bug · research: not ready", action: "Retry" });
  assert.equal(retries().length, 1, "a blocked workflow card carries its Retry");
  assert.equal(blocked.all().filter(one => one.className.split(" ").includes("activity-fix")).length, 1, "beside fix");
  assert.ok(retries()[0].className.split(" ").includes("beside"), "Fix leads, so Retry stays beside it");
  blocks.update({ id: "workflow:/b", state: "attention", title: "Workflow blocked", detail: "feature · implement: not ready", action: "Retry" });
  assert.equal(blocked.all().filter(one => one.className.split(" ").includes("activity-group")).length, 1);
  assert.equal(retries().length, 2, "each blocked workflow in a group keeps its own Retry");
  assert.ok(retries().every(one => one.className.split(" ").includes("beside")), "and the group's Fix leads them");
  for (const one of retries()) one.click();
  assert.deepEqual(retried.toSorted(), ["workflow:/a", "workflow:/b"]);
  console.log("ok   a blocked workflow offers Retry, alone or in a group, and hands its own id back");
}

{
  const host = new Element();
  const choices: [string | undefined, boolean][] = [];
  const cards = createActivity(host as unknown as HTMLElement, () => 1_000, () => {}, (item, secondary) => choices.push([item.actionRecord, secondary]));
  const launch = { id: "failed:/a", state: "attention" as const, title: "First launch not confirmed", action: "Retry", secondaryAction: "End without retry", actionRecord: "attempt" };
  cards.update(launch);
  const actions = () => host.all().filter(one => one.className.split(" ").includes("activity-act"));
  assert.deepEqual(actions().map(one => one.textContent), ["Retry", "End without retry"]);
  actions()[0].click();
  cards.update({ id: "unrelated", state: "attention", title: "Cleanup failed" });
  assert.deepEqual(actions().map(one => one.textContent), ["Retry…", "End without retry"], "an update to another card does not answer the press");
  assert.deepEqual(actions().map(one => one.disabled), [true, true], "one choice at a time");
  cards.update(launch);
  assert.deepEqual(actions().map(one => one.textContent), ["Retry", "End without retry"]);
  actions()[1].click();
  assert.deepEqual(choices, [["attempt", false], ["attempt", true]]);
}

{
  const host = new Element();
  const choices: string[] = [];
  const cards = createActivity(host as unknown as HTMLElement, () => 1_000, () => {}, item => choices.push(item.action!));
  cards.offerAction("fix");
  const card = { id: "successor:host/run", state: "attention" as const, title: "First launch not confirmed", exclusiveAction: true };
  const controls = () => host.all().filter(one => /^(act|secondary|fix):/.test(one.dataset.activityControl ?? ""));
  cards.update({ ...card, action: "Retry", secondaryAction: "End without retry" });
  assert.deepEqual(controls().map(one => one.textContent), ["fix", "Retry", "End without retry"]);
  cards.update({ ...card, title: "First session exited before readiness", action: "Retire" });
  assert.deepEqual(controls().map(one => one.textContent), ["fix", "Retire"]);
  cards.update({ id: "other", state: "attention", title: "Cleanup failed" });
  assert.deepEqual(controls().map(one => one.textContent).sort(), ["Retire", "fix", "fix"], "an exclusive card stays out of the group");
  controls().find(one => one.textContent === "Retire")!.click();
  assert.deepEqual(choices, ["Retire"]);
}

const tabbed = new Element();
tabbed.toggleAttribute("data-hidden", true);
const counts: number[] = [];
const inTab = createActivity(tabbed as unknown as HTMLElement, () => 1_000, undefined, undefined, { tabbed: true, onCount: n => counts.push(n) });
assert.equal(tabbed.attrs.has("data-hidden"), true);
assert.equal(tabbed.all().some(one => one.textContent === "ACTIVITY"), false);
inTab.update({ id: "run", state: "running", title: "Cleaning up worktree" });
assert.equal(tabbed.attrs.has("data-hidden"), true);
assert.deepEqual(counts, [0, 1]);
console.log("ok   in a tab, Activity leaves its showing to the tab, drops its own label, and reports its live count");

const dismissable = new Element();
const dismissedItems: Activity[] = [];
createActivity(dismissable as unknown as HTMLElement, () => 1_000, undefined, undefined, { onDismiss: item => dismissedItems.push(item) })
  .update({ id: "workflow:/b", state: "attention", title: "Workflow blocked" });
dismissable.all().find(one => one.dataset.activityControl === "dismiss:workflow:/b")!.click();
assert.deepEqual(dismissedItems.map(item => item.id), ["workflow:/b"]);
console.log("ok   × hands the dismissed card back, so passe can remember it");

console.log("\nall ok");

const standingHost = new Element();
const standingCounts: number[] = [];
const standing = createActivity(standingHost as unknown as HTMLElement, () => 1_000, undefined, undefined, { tabbed: true, onCount: n => standingCounts.push(n) });
standing.update({ id: "a", state: "attention", title: "First" });
standing.update({ id: "b", state: "attention", title: "Second" });
standing.update({ id: "c", state: "attention", title: "Third" });
standing.update({ id: "worktree-build", state: "standing", title: "Running a worktree build" });
const titles = () => standingHost.all().filter(one => one.className === "activity-title").map(one => one.textContent);
assert.equal(titles()[0], "Running a worktree build");
assert.equal(titles().length, 3);
assert.equal(standingCounts.at(-1), 3);
assert.equal(standingHost.all().some(one => one.dataset.activityControl === "dismiss:worktree-build"), false);
console.log("ok   a standing item comes first, has no dismiss, and is not counted");

{
  const trackedHost = new Element();
  const trackedCounts: number[] = [];
  const went: string[] = [];
  const acted: Activity[] = [];
  const trackedActivity = createActivity(trackedHost as unknown as HTMLElement, () => 1_000, () => {}, item => acted.push(item), { tabbed: true, onCount: n => trackedCounts.push(n), go: pane => went.push(pane) });
  trackedActivity.update({ id: "error-ledger:t1", state: "tracked", icon: "↻", title: "tmux was not restarted", target: "being handled in fix-tmux", detail: "came back 1×", pane: "fix:@1.%1", action: "dismiss" });
  const buttons = () => trackedHost.all().filter(one => one.tag === "button");
  assert.equal(trackedCounts.at(-1), 0, "a tracked item is not counted as new");
  assert.equal(buttons().some(one => one.dataset.activityControl === "dismiss:error-ledger:t1"), false, "a tracked item has no × in its heading");
  assert.equal(buttons().some(one => one.className.split(" ").includes("activity-fix")), false, "and no fix button");
  buttons().find(one => one.textContent === "go to it")!.click();
  assert.deepEqual(went, ["fix:@1.%1"]);
  buttons().find(one => one.textContent === "dismiss")!.click();
  assert.deepEqual(acted.map(item => item.id), ["error-ledger:t1"], "the dismiss button hands the item id back to its action handler");
  trackedActivity.update({ id: "error-ledger:t1", state: "tracked", title: "", gone: true });
  assert.equal(trackedHost.all().some(one => one.className.split(" ").includes("activity-item")), false);
  console.log("ok   a tracked item shows quietly, offers go to it and its action button without ×, and leaves when told");
}

{
  const longHost = new Element();
  const longActivity = createActivity(longHost as unknown as HTMLElement, () => 1_000);
  const stack = ["Error: boom", ...Array.from({ length: 40 }, (_, i) => `    at frame${i} (/x.js:${i}:1)`)].join("\n");
  longActivity.update({ id: "huge", state: "attention", title: "Passe hit an unexpected error", detail: stack });
  longActivity.update({ id: "short", state: "attention", title: "pi did not update", detail: "offline" });
  const details = () => longHost.all().filter(one => one.className === "activity-detail");
  const more = () => longHost.all().find(one => one.dataset.activityControl === "more:huge")!;
  assert.equal(details().find(one => one.textContent === stack)!.attrs.has("data-clamped"), true, "a long detail is clamped");
  assert.equal(details().find(one => one.textContent === "offline")!.attrs.has("data-clamped"), false, "a short one is not");
  assert.equal(longHost.all().some(one => one.dataset.activityControl === "more:short"), false);
  assert.equal(more().textContent, "more");
  more().click();
  assert.equal(details().find(one => one.textContent === stack)!.attrs.has("data-clamped"), false, "more opens it");
  assert.equal(more().textContent, "less");
  more().click();
  assert.equal(details().find(one => one.textContent === stack)!.attrs.has("data-clamped"), true, "less closes it again");
  console.log("ok   a long detail shows three lines, with more and less");
}

{
  const sayHost = new Element();
  const fixedNotices: Activity[] = [];
  const saying = createActivity(sayHost as unknown as HTMLElement, () => 1_000, items => fixedNotices.push(...items));
  saying.offerAction("fix");
  saying.say("/Users/me/x is not there any more", true);
  sayHost.all().find(one => one.className.split(" ").includes("activity-fix"))!.click();
  assert.equal(fixedNotices[0].error, "notice:# is not there any more", "a notice carries an error id to the fix");
  console.log("ok   a bad notice carries a stable error id");
}

{
  const workedHost = new Element();
  const went: string[] = [];
  const sent: string[][] = [];
  const worked = createActivity(workedHost as unknown as HTMLElement, () => 1_000, items => sent.push(items.map(item => item.id)), () => {}, { go: pane => went.push(pane) });
  worked.offerAction("fix");
  const labels = () => workedHost.all().filter(one => /^(act|fix|worker):/.test(one.dataset.activityControl ?? "")).map(one => one.textContent);
  const press = (label: string) => workedHost.all().find(one => one.tag === "button" && one.textContent === label)!.click();
  const wake = { id: "retry-wake:r", state: "attention" as const, title: "It was not woken", target: "tree", action: "Retry", exclusiveAction: true, error: "wake:tree" };
  worked.update(wake);
  assert.deepEqual(labels(), ["fix", "Retry"]);
  press("fix");
  assert.deepEqual(sent, [["retry-wake:r"]]);
  worked.update({ ...wake, worker: { name: "fix-wake", pane: "host/run" } });
  assert.match(workedHost.textContent, /↻It was not woken.*Session working on it: fix-wake/);
  assert.deepEqual(labels(), ["go to it", "Retry"], "a linked card keeps Retry and offers its session instead of fix");
  press("go to it");
  assert.deepEqual(went, ["host/run"]);
  worked.update(wake);
  assert.doesNotMatch(workedHost.textContent, /Session working on it/);
  assert.deepEqual(labels(), ["fix", "Retry"], "fix can be pressed again once the session has ended");
  worked.update({ ...wake, state: "running", title: "Retrying wake", action: undefined });
  assert.match(workedHost.textContent, /Retrying wake/);
  worked.update({ id: wake.id, state: "attention", title: "", gone: true });

  const worker = { name: "fix-two", pane: "host/two" };
  worked.update({ id: "a", state: "attention", title: "First", worker });
  worked.update({ id: "b", state: "attention", title: "Second", worker });
  worked.update({ id: "c", state: "attention", title: "Third" });
  assert.equal(workedHost.all().filter(one => one.className.split(" ").includes("activity-group")).length, 1, "failures one session works on share an item, apart from the others");
  assert.equal(workedHost.textContent.match(/Session working on it: fix-two/g)?.length, 1);
  console.log("ok   a linked failure names its session, offers go to it, and returns to normal without it");
}

{
  const pressHost = new Element();
  let clock = 1_000;
  const taken: string[] = [];
  const pressing = createActivity(pressHost as unknown as HTMLElement, () => clock, undefined, item => taken.push(item.id));
  const retry = () => pressHost.all().find(one => one.dataset.activityControl === "act:wake")!;
  const failed = { id: "wake", state: "attention" as const, title: "It was not woken", action: "Retry", exclusiveAction: true };
  pressing.update(failed);
  retry().click();
  assert.deepEqual(taken, ["wake"]);
  assert.equal(retry().textContent, "Retry…", "the button answers a press before passe does");
  assert.equal(retry().disabled, true);
  assert.equal(retry().attrs.get("aria-busy"), "true");
  retry().click();
  assert.equal(taken.length, 1, "a press cannot be repeated while it is unanswered");
  pressing.update({ ...failed, title: "Retry did not wake it" });
  assert.equal(retry().textContent, "Retry");
  assert.equal(retry().disabled, false);

  retry().click();
  clock += 10_000;
  pressing.update({ id: "other", state: "attention", title: "Other" });
  assert.equal(retry().disabled, false, "a press nobody answers gives the button back");

  const down = pressHost.handlers.get("pointerdown")![0] as unknown as (event: { button: number }) => void;
  const under = retry();
  down({ button: 0 });
  pressing.update({ id: "job", state: "running", title: "Cleaning up" });
  assert.equal(retry(), under, "an update keeps the button under a held pointer");
  under.click();
  assert.equal(taken.length, 3);
  assert.match(pressHost.children[0].textContent, /Cleaning up/, "the held update is drawn after the click");
  down({ button: 0 });
  pressing.update({ id: "late", state: "running", title: "Second job" });
  assert.doesNotMatch(pressHost.children[0].textContent, /Second job/);
  page.handlers.get("pointerup")!.at(-1)!();
  await new Promise(done => setTimeout(done, 5));
  assert.match(pressHost.children[0].textContent, /Second job/, "releasing without a click draws it too");
  pressing.dispose();
  console.log("ok   an action button answers a press at once and survives an update under the pointer");
}
