import type { ListedInboxItem as Listed, PanelApi, PanelMount } from "passe/plugin-api";

type Source = "jira" | "blocked" | "notes";

const filters: Source[] = ["jira", "blocked", "notes"];

export function createInboxList({ headingOf, age: ago }: Pick<PanelApi["inbox"], "headingOf" | "age">, host: HTMLElement, now: () => number, open: (id?: string) => void, openTicket: (id: string) => void, refresh: () => Promise<void>) {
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
    const items = all.filter(item => (!headingOf(item).ticket ? "notes" : item.blocked ? "blocked" : "jira") === shown);
    if (!items.length) {
      const quiet = document.createElement("span");
      quiet.className = "quiet";
      quiet.textContent = shown === "jira" ? "nothing from Jira" : shown === "blocked" ? "no blocked tickets" : "no notes saved for later";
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

const css = `
.inbox-heading { flex-wrap: wrap; justify-content: flex-end; padding-top: 10px; }
.inbox-panel .action { font-size: 11px; }
.inbox-refresh:disabled { color: var(--dim); cursor: default; text-decoration: none; }
.inbox-error:not(:empty) { padding: 0 var(--gutter) 8px; }
.inbox-filters { display: flex; gap: 8px; margin-right: auto; }
.inbox-row { display: flex; align-items: baseline; gap: 8px; }
.inbox-row .what { flex: 1; padding: 0; border: 0; background: none; font: inherit; text-align: left; cursor: pointer; white-space: normal; overflow-wrap: anywhere; }
.inbox-ticket { flex: 0 0 auto; }
.inbox-top-end { margin: 4px var(--gutter); border-top: 1px solid var(--line-strong); }
.inbox-panel .quiet { display: block; padding: 0 var(--gutter) 12px; font-size: 11px; }
`;

export const mount: PanelMount = (element, api) => {
  api.style(css);
  element.classList.add("inbox-panel");
  const inbox = createInboxList(api.inbox, element, Date.now, (id) => api.inbox.open(id), (id) => api.inbox.openTicket(id), () => api.inbox.refresh());
  return api.inbox.onItems((items) => {
    api.count(items.length);
    inbox(items);
  });
};
