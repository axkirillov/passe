import { doneRanges, within, type DoneItem, type DoneRange } from "../../src/done-item.ts";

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
