import { createActivity } from "./activity.ts";
import { createDoneList } from "./done-list.ts";
import { createInboxList } from "./inbox-list.ts";

const tabs = { activity: document.getElementById("activity-tab")!, inbox: document.getElementById("inbox-tab")!, done: document.getElementById("done-tab")! };
const panels = { activity: document.getElementById("activity")!, inbox: document.getElementById("inbox")!, done: document.getElementById("done")! };

function show(shown: keyof typeof tabs): void {
  for (const name of ["activity", "inbox", "done"] as const) {
    tabs[name].setAttribute("aria-selected", String(name === shown));
    panels[name].toggleAttribute("data-hidden", name !== shown);
  }
}

function count(tab: HTMLElement, n: number): void {
  tab.querySelector(".count")!.textContent = n ? String(n) : "";
}

tabs.activity.addEventListener("click", () => show("activity"));
tabs.inbox.addEventListener("click", () => show("inbox"));
tabs.done.addEventListener("click", () => show("done"));

const activity = createActivity(panels.activity, Date.now, (items) =>
  passe.errors.act(items.map((item) => ({
    title: item.title, detail: item.detail ?? "", where: "Activity", item: item.id,
    ...(item.target ? { target: item.target } : {}),
    ...(item.error ? { error: item.error } : {}),
  }))),
  (item, secondary) => passe.takeActivity(item.id, secondary, item.actionRecord),
  { tabbed: true, onCount: (live) => count(tabs.activity, live), onDismiss: (item) => passe.dismissActivity(item.id), go: (pane) => passe.focus(pane) });
const inbox = createInboxList(panels.inbox, Date.now, (id) => passe.inbox.open(id), (id) => passe.inbox.openTicket(id), () => passe.inbox.refresh());

const offerAction = () => void passe.errors.action().then((action) => activity.offerAction(action?.label));
offerAction();
passe.onActivity((update) => {
  activity.update(update);
  if (update.state === "attention") offerAction();
});
passe.onSay(activity.say);
passe.inbox.onItems((items) => {
  count(tabs.inbox, items.length);
  inbox(items);
});
const done = createDoneList(panels.done, () => new Date(), (id) => passe.done.open(id), (id) => passe.done.openLink(id), (shown) => count(tabs.done, shown));
passe.done.onItems(items => {
  tabs.done.toggleAttribute("data-hidden", items === null);
  if (items === null && !panels.done.hasAttribute("data-hidden")) show("activity");
  done.update(items ?? []);
});
const midnightWatch = setInterval(done.newDay, 60_000);
window.addEventListener("unload", () => {
  activity.dispose();
  clearInterval(midnightWatch);
});
