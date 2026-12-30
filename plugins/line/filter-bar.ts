import type { LineFilter, LineFilterField } from "../../src/line-filters.ts";
import { createStateChip, selectChip } from "./chips.ts";

type Facet = Exclude<LineFilterField, "group">;
type FilterRow = { status?: string; agent: string; model?: string; workflow?: { name: string; phase: string } };
type Picker = { field: Facet; label: string; chips: Map<string, ReturnType<typeof createStateChip>>; empty: HTMLElement; selected?: Set<string> };

function valueOf(row: FilterRow, field: Facet): string {
  if (field === "workflow.phase") return row.workflow?.phase ?? "";
  if (field === "workflow.name") return row.workflow?.name ?? "";
  return row[field] ?? "";
}

export function createFilterBar(bar: HTMLElement, groups: HTMLElement, changed: () => void, showAll: () => void) {
  let enabled = new Set<LineFilterField>();
  const pickers: Picker[] = [];
  let stamp: string | undefined;
  const all = createStateChip();
  all.chip.className += " filter-all";
  all.chip.title = "Show every session.";
  all.write("all");
  all.chip.addEventListener("click", () => {
    for (const picker of pickers) if (enabled.has(picker.field)) picker.selected = new Set();
    showAll();
  });

  function matches(row: FilterRow, except?: Facet): boolean {
    return pickers.every(({ field, selected }) => field === except || !enabled.has(field) || !selected?.size || selected.has(valueOf(row, field)));
  }

  function configure(specs: LineFilter[]) {
    const next = JSON.stringify(specs);
    if (next === stamp) return false;
    stamp = next;
    enabled.clear();
    pickers.length = 0;
    const fields = document.createElement("div");
    fields.className = "filter-fields";
    fields.setAttribute("role", "group");
    fields.setAttribute("aria-label", "Line filters");
    const fieldSwitch = document.createElement("div");
    fieldSwitch.className = "filter-switch";
    fields.append(fieldSwitch, all.chip);
    bar.replaceChildren(fields);
    bar.toggleAttribute("data-hidden", !specs.length);
    const controls = new Map<LineFilterField, { toggle: HTMLButtonElement; control: HTMLElement }>();
    function drawFields() {
      for (const [field, { toggle, control }] of controls) {
        toggle.setAttribute("aria-pressed", String(enabled.has(field)));
        control.toggleAttribute("data-hidden", !enabled.has(field));
      }
    }
    for (const { field, label, foldable } of specs) {
      const { chip: toggle, write } = createStateChip();
      write(label);
      fieldSwitch.append(toggle);

      let control: HTMLElement;
      if (field === "group") {
        groups.setAttribute("role", "group");
        groups.setAttribute("aria-label", label);
        control = groups;
      } else {
        const choices = document.createElement("div");
        choices.className = "filter-choices";
        choices.setAttribute("role", "group");
        choices.setAttribute("aria-label", label);
        const empty = document.createElement("span");
        empty.className = "filter-empty";
        empty.textContent = `No ${label.toLowerCase()} choices`;
        choices.append(empty);
        pickers.push({ field, label, empty, chips: new Map() });
        control = choices;
      }
      bar.append(control);
      controls.set(field, { toggle, control });
      if (!foldable) enabled.add(field);
      toggle.addEventListener("click", event => {
        enabled = selectChip(enabled, field, event.shiftKey);
        drawFields();
        changed();
      });
    }
    drawFields();
    return true;
  }

  function update(getRows: () => FilterRow[]) {
    const active = pickers.filter(picker => enabled.has(picker.field));
    if (!active.length) return;
    const rows = getRows();
    for (const picker of active) {
      if (picker.selected) continue;
      const values = rows.filter(row => matches(row)).map(row => valueOf(row, picker.field)).sort();
      const first = values.find(Boolean) ?? values[0];
      if (first !== undefined) picker.selected = new Set([first]);
    }
    for (const picker of active) {
      const { field, label, chips, empty } = picker;
      const counts = new Map<string, number>();
      for (const row of rows) {
        if (!matches(row, field)) continue;
        const value = valueOf(row, field);
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
      for (const value of picker.selected ?? []) if (!counts.has(value)) counts.set(value, 0);
      empty.toggleAttribute("data-hidden", counts.size > 0);
      for (const [value, { chip }] of chips) {
        if (counts.has(value)) continue;
        chip.remove();
        chips.delete(value);
      }
      let next = empty;
      for (const value of [...counts.keys()].sort().reverse()) {
        let choice = chips.get(value);
        if (!choice) {
          choice = createStateChip();
          choice.chip.addEventListener("click", event => {
            picker.selected = selectChip(picker.selected, value, event.shiftKey);
            changed();
          });
          chips.set(value, choice);
          next.before(choice.chip);
        }
        choice.chip.setAttribute("aria-pressed", String(picker.selected?.has(value) ?? false));
        choice.write(value || `No ${label.toLowerCase()}`, counts.get(value));
        next = choice.chip;
      }
    }
  }

  function markAll(count: number | undefined, on: boolean) {
    all.write("all", count);
    all.chip.setAttribute("aria-pressed", String(on));
  }

  return {
    configure, update, matches, markAll,
    get grouped() { return enabled.has("group"); },
    get narrowed() { return pickers.some(({ field, selected }) => enabled.has(field) && selected?.size); },
  };
}
