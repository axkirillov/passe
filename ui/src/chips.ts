export type Chips<T extends string> = {
  reset(values: readonly T[], titles: Record<T, string>): void;
  set(selected: ReadonlySet<T>): void;
  label(value: T, words: string, hasMenu: boolean): void;
  offer(values: T[]): void;
  keys(assigned: Partial<Record<T, string>>): void;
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
  chip.append(text);
  return { chip, text };
}

export function createChips<T extends string>(
  host: HTMLElement,
  values: readonly T[],
  titles: Record<T, string>,
  picked: (value: T, shift: boolean) => void,
  openMenu: (value: T, at: { x: number; y: number }) => void,
): Chips<T> {
  const chips = new Map<T, { chip: HTMLElement; text: HTMLElement }>();

  function build(next: readonly T[], words: Record<T, string>) {
    for (const { chip } of chips.values()) chip.remove();
    chips.clear();
    for (const value of next) {
      const { chip, text } = createStateChip();
      chip.dataset.state = value;
      text.textContent = words[value];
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
  }

  build(values, titles);

  return {
    reset: build,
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
