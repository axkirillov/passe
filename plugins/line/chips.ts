import { stateMark } from "./marks.ts";

export type Chips<T extends string> = {
  set(selected: ReadonlySet<T>): void;
  label(value: T, words: string, count: number | undefined, hasMenu: boolean): void;
  offer(values: T[]): void;
  keys(assigned: Partial<Record<T, string>>): void;
  dispose(): void;
};

const selectionHint = "Click to select only this one. Shift-click to add or remove it.";

export function selectChip<T>(selected: ReadonlySet<T> | undefined, value: T, shift: boolean): Set<T> {
  if (!shift) return new Set([value]);
  const next = new Set(selected);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

export function createStateChip() {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "state-chip";
  chip.title = selectionHint;
  const text = document.createElement("span");
  text.className = "chip-label";
  const total = document.createElement("span");
  total.className = "chip-count";
  chip.append(text, total);
  function write(words: string, count?: number) {
    text.textContent = words;
    total.textContent = count === undefined ? "" : ` ${count}`;
    total.toggleAttribute("data-hidden", count === undefined);
  }
  return { chip, write };
}

export function createChips<T extends string>(
  host: HTMLElement,
  values: T[],
  titles: Partial<Record<T, string>>,
  picked: (value: T, shift: boolean) => void,
  openMenu: (value: T, at: { x: number; y: number }) => void,
): Chips<T> {
  const chips = new Map<T, ReturnType<typeof createStateChip>>();

  for (const value of values) {
    const { chip, write } = createStateChip();
    chip.dataset.state = value;
    chip.prepend(stateMark(value));
    write(titles[value] ?? value);
    chip.addEventListener("click", (event) => {
      event.stopPropagation();
      picked(value, event.shiftKey);
    });
    chip.addEventListener("contextmenu", (event) => {
      if (!chip.hasAttribute("aria-haspopup")) return;
      event.preventDefault();
      openMenu(value, { x: event.clientX, y: event.clientY });
    });
    chips.set(value, { chip, write });
    host.append(chip);
  }

  return {
    set(selected) {
      for (const [value, { chip }] of chips) chip.setAttribute("aria-pressed", String(selected.has(value)));
    },
    label(value, words, count, hasMenu) {
      const { chip, write } = chips.get(value)!;
      write(words, count);
      if (hasMenu) chip.setAttribute("aria-haspopup", "menu");
      else chip.removeAttribute("aria-haspopup");
      chip.title = hasMenu ? `${selectionHint} Right-click for group actions.` : selectionHint;
    },
    offer(offered) {
      for (const [value, { chip }] of chips) chip.toggleAttribute("data-hidden", !offered.includes(value));
    },
    dispose() {
      for (const { chip } of chips.values()) chip.remove();
      chips.clear();
    },
    keys(assigned) {
      for (const [value, { chip }] of chips) {
        chip.querySelectorAll(".chip-key").forEach((old) => old.remove());
        const key = assigned[value];
        if (!key) continue;
        const badge = document.createElement("span");
        badge.className = "chip-key";
        badge.textContent = key;
        chip.prepend(badge);
      }
    },
  };
}
