export type Chips<T extends string> = {
  set(selected: ReadonlySet<T>): void;
  label(value: T, words: string, hasMenu: boolean): void;
  offer(values: T[]): void;
  keys(assigned: Partial<Record<T, string>>): void;
  dispose(): void;
};

const selectionHint = "Click to show only this one, and again to show everything. Shift-click to add or remove it.";

export function selectChip<T>(selected: ReadonlySet<T> | undefined, value: T, shift: boolean): Set<T> {
  if (!shift) return selected?.size === 1 && selected.has(value) ? new Set() : new Set([value]);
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
  chip.append(text);
  return { chip, text };
}

export function createChips<T extends string>(
  host: HTMLElement,
  values: T[],
  titles: Partial<Record<T, string>>,
  picked: (value: T, shift: boolean) => void,
  openMenu: (value: T, at: { x: number; y: number }) => void,
): Chips<T> {
  const chips = new Map<T, { chip: HTMLElement; text: HTMLElement }>();

  for (const value of values) {
    const { chip, text } = createStateChip();
    chip.dataset.state = value;
    text.textContent = titles[value] ?? value;
    chip.addEventListener("click", (event) => {
      event.stopPropagation();
      picked(value, event.shiftKey);
    });
    chip.addEventListener("contextmenu", (event) => {
      if (!chip.hasAttribute("aria-haspopup")) return;
      event.preventDefault();
      openMenu(value, { x: event.clientX, y: event.clientY });
    });
    chips.set(value, { chip, text });
    host.append(chip);
  }

  return {
    set(selected) {
      for (const [value, { chip }] of chips) chip.setAttribute("aria-pressed", String(selected.has(value)));
    },
    label(value, words, hasMenu) {
      const { chip, text } = chips.get(value)!;
      text.textContent = words;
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
