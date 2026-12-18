import { headingOf, sourceOf, type Listed, type Source } from "../../src/inbox-item.ts";
import { ago } from "../../ui/src/say.ts";

const filters: Source[] = ["jira", "notes"];

export function createInboxList(host: HTMLElement, now: () => number, open: (id?: string) => void, openTicket: (id: string) => void, refresh: () => Promise<void>) {
  let shown: Source = "jira";
  let last: Listed[] = [];

  function filterButton(filter: Source): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = filter === shown ? "action inbox-filter" : "action soft inbox-filter";
    button.setAttribute("aria-pressed", String(filter === shown));
    button.textContent = filter;
    button.addEventListener("click", () => {
      shown = filter;
      update(last);
    });
    return button;
  }

  const heading = document.createElement("div");
  heading.className = "head inbox-heading";
  const picker = document.createElement("span");
  picker.className = "inbox-filters";
  const reload = document.createElement("button");
  reload.type = "button";
  reload.className = "action inbox-refresh";
  reload.textContent = "refresh";
  const trouble = document.createElement("div");
  trouble.className = "warning inbox-error";
  trouble.setAttribute("role", "alert");
  reload.addEventListener("click", async () => {
    if (reload.disabled) return;
    reload.disabled = true;
    reload.textContent = "refreshing…";
    trouble.textContent = "";
    try { await refresh(); }
    catch { trouble.textContent = "Could not refresh the inbox. Try again."; }
    finally { reload.disabled = false; reload.textContent = "refresh"; }
  });
  const add = document.createElement("button");
  add.type = "button";
  add.className = "action inbox-add";
  add.textContent = "add ⌘I";
  add.addEventListener("click", () => open());
  heading.append(picker, reload, add);
  const list = document.createElement("div");
  host.replaceChildren(heading, trouble, list);

  function update(all: Listed[]): void {
    last = all;
    picker.replaceChildren(...filters.map(filterButton));
    const items = all.filter(item => sourceOf(item) === shown);
    if (!items.length) {
      const quiet = document.createElement("span");
      quiet.className = "quiet";
      quiet.textContent = shown === "jira" ? "nothing from Jira" : "no notes saved for later";
      return list.replaceChildren(quiet);
    }
    const rows = items.map(item => {
      const row = document.createElement("div");
      row.className = "row inbox-row";
      row.dataset.inbox = item.id;
      const { ticket, title } = headingOf(item);
      if (ticket) {
        const key = document.createElement("button");
        key.type = "button";
        key.className = "action inbox-ticket";
        key.textContent = ticket.key;
        key.addEventListener("click", () => openTicket(item.id));
        row.append(key);
      }
      const what = document.createElement("button");
      what.type = "button";
      what.className = "what";
      what.textContent = title;
      what.addEventListener("click", () => open(item.id));
      const age = document.createElement("span");
      age.className = "age";
      age.textContent = ago(now() - item.addedAt);
      row.append(what, age);
      return row;
    });
    const topCount = items.filter(item => item.onTop).length;
    if (topCount && topCount < rows.length) {
      const topEnd = document.createElement("div");
      topEnd.className = "inbox-top-end";
      rows.splice(topCount, 0, topEnd);
    }
    list.replaceChildren(...rows);
  }

  return update;
}
