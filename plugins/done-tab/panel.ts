import type { DoneItem, PanelMount } from "passe/plugin-api";

export const doneRanges = ["today", "yesterday", "last 7 days", "last 30 days", "all"] as const;

export type DoneRange = (typeof doneRanges)[number];

export function startOf(range: DoneRange, now: Date): number {
  if (range === "all") return -Infinity;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (range === "today") return midnight;
  if (range === "yesterday") return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const days = range === "last 7 days" ? 7 : 30;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1).getTime();
}

export function within(items: DoneItem[], range: DoneRange, now: Date): DoneItem[] {
  const from = startOf(range, now);
  const until = range === "yesterday" ? startOf("today", now) : Infinity;
  return items.filter((item) => item.doneAt >= from && item.doneAt < until);
}

const nothing: Record<DoneRange, string> = {
  "today": "nothing done today",
  "yesterday": "nothing done yesterday",
  "last 7 days": "nothing done in the last 7 days",
  "last 30 days": "nothing done in the last 30 days",
  "all": "nothing done yet",
};

export function createDoneList(
  host: HTMLElement,
  now: () => Date,
  open: (id: string) => void,
  openLink: (id: string) => void,
  onCount: (shown: number) => void,
) {
  let items: DoneItem[] = [];
  let range: DoneRange = "today";
  let drawnOn = "";

  const pick = document.createElement("select");
  pick.className = "done-range";
  pick.setAttribute("aria-label", "Done in");
  for (const one of doneRanges) {
    const option = document.createElement("option");
    option.value = one;
    option.textContent = one;
    pick.append(option);
  }
  pick.value = range;
  pick.addEventListener("change", () => {
    range = pick.value as DoneRange;
    draw();
  });
  const heading = document.createElement("div");
  heading.className = "head done-heading";
  heading.append(pick);

  function draw(): void {
    const at = now();
    drawnOn = at.toDateString();
    const shown = within(items, range, at);
    onCount(shown.length);
    if (!shown.length) {
      const quiet = document.createElement("span");
      quiet.className = "quiet";
      quiet.textContent = nothing[range];
      return host.replaceChildren(heading, quiet);
    }
    host.replaceChildren(heading, ...shown.map(item => {
      const row = document.createElement("div");
      row.className = "row done-row";
      row.dataset.done = item.id;
      const what = document.createElement("button");
      what.type = "button";
      what.className = "what";
      what.textContent = item.name;
      what.addEventListener("click", () => open(item.id));
      row.append(what);
      if (item.link) {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "action done-link";
        link.textContent = item.link.label;
        link.addEventListener("click", () => openLink(item.id));
        row.append(link);
      }
      return row;
    }));
  }

  return {
    update(next: DoneItem[]): void {
      items = next;
      draw();
    },
    newDay(): void {
      if (now().toDateString() !== drawnOn) draw();
    },
  };
}

const css = `
.done-heading { justify-content: flex-end; padding-top: 10px; }
.done-range { appearance: none; border: 0; background: none; color: var(--accent); font: inherit; font-size: 11px; cursor: pointer; }
.done-range:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; border-radius: var(--radius-mark); }
.done-row { display: flex; align-items: baseline; gap: 8px; }
.done-row .what { flex: 1; padding: 0; border: 0; background: none; font: inherit; text-align: left; cursor: pointer; }
.done-link { flex: 0 0 auto; font-size: 11px; }
.done-panel .quiet { display: block; padding: 0 var(--gutter) 12px; font-size: 11px; }
`;

export const mount: PanelMount = (element, api) => {
  api.style(css);
  api.hide(true);
  element.classList.add("done-panel");
  const done = createDoneList(element, () => new Date(), (id) => api.done.open(id), (id) => api.done.openLink(id), (shown) => api.count(shown));
  const stop = api.done.onItems((items) => {
    api.hide(items === null);
    done.update(items ?? []);
  });
  const midnightWatch = setInterval(done.newDay, 60_000);
  return () => {
    stop();
    clearInterval(midnightWatch);
  };
};
