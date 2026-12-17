import type { TaskUsage } from "../../src/task-usage.ts";
import { taskKeyOf } from "./keys.ts";
import { clock } from "./say.ts";
import { dayText, dollars, parseDay, summarise, tokenCount, type Range, type Summary } from "./usage-sums.ts";

const ranges = ["30 days", "all", "custom"] as const;
const firstTasks = 20;

export function tokenUsage(error: (why: string) => void, openTask: (task: { id: string; title: string }) => void) {
  const pane = document.getElementById("usage")!;
  const body = document.getElementById("usage-body")!;
  const custom = document.getElementById("usage-custom")!;
  const fromField = document.getElementById("usage-from") as HTMLInputElement;
  const toField = document.getElementById("usage-to") as HTMLInputElement;
  const doneButton = document.getElementById("usage-done")!;
  const rangeButtons = Array.from(document.querySelectorAll<HTMLElement>("[data-range]"));
  const total = document.getElementById("total")!;
  const shown = document.getElementById("shown")!;
  let tasks: TaskUsage[] = [];
  let state: "loading" | "ready" | "failed" = "loading";
  let range: (typeof ranges)[number] = "30 days";
  let doneOnly = true;
  let all = false;
  let rows: { el: HTMLElement; act: () => void }[] = [];
  let at = 0;
  let opening = 0;

  for (const button of rangeButtons) button.addEventListener("click", () => pick(button.dataset.range as (typeof ranges)[number]));
  doneButton.addEventListener("click", () => { doneOnly = !doneOnly; render(); });
  for (const field of [fromField, toField]) field.addEventListener("input", () => render());

  function reset() {
    opening++;
    tasks = [];
    state = "loading";
    all = false;
    rows = [];
    at = 0;
    pane.setAttribute("data-hidden", "");
  }

  async function load() {
    const request = ++opening;
    state = "loading";
    pane.removeAttribute("data-hidden");
    render();
    try {
      const found = await passe.usage.list();
      if (request !== opening) return;
      tasks = found.tasks;
      state = "ready";
      if (found.pricesTrouble) error(found.pricesTrouble);
    } catch (reason) {
      if (request !== opening) return;
      state = "failed";
      error(`Could not count the tokens. Refresh to try again. ${reason instanceof Error ? reason.message : String(reason)}`);
    }
    render();
  }

  function pick(to: (typeof ranges)[number]) {
    range = to;
    all = false;
    if (to === "custom") {
      if (!fromField.value) fromField.value = dayText(Date.now() - 6 * 24 * 60 * 60 * 1000);
      if (!toField.value) toField.value = dayText(Date.now());
    }
    render();
    if (to === "custom") fromField.focus();
  }

  function chosen(): Range | string {
    if (range !== "custom") return { kind: range };
    const from = parseDay(fromField.value);
    const to = parseDay(toField.value);
    if (from === undefined || to === undefined) return "Type both days as YYYY-MM-DD.";
    if (to < from) return "The second day comes before the first.";
    return { kind: "custom", from, to };
  }

  function render() {
    for (const button of rangeButtons) button.toggleAttribute("data-on", button.dataset.range === range);
    custom.toggleAttribute("data-hidden", range !== "custom");
    doneButton.toggleAttribute("data-on", doneOnly);
    doneButton.textContent = doneOnly ? "done only ✓" : "done only";
    rows = [];
    shown.textContent = "";
    if (state !== "ready") {
      total.textContent = "";
      body.replaceChildren(text("p", state === "loading" ? "Counting every task's tokens. The first count reads every transcript, so it can take a while." : "Token usage is unavailable.", "quiet"));
      return;
    }
    const picked = chosen();
    if (typeof picked === "string") {
      body.replaceChildren(text("p", picked, "quiet"));
      return;
    }
    const summary = summarise(tasks, picked, doneOnly, Date.now());
    total.textContent = "";
    if (!summary.tasks.length) {
      body.replaceChildren(text("p", doneOnly ? "No task marked done in this range used tokens. Done records start in late September." : "No task in this range used tokens.", "quiet"));
      return;
    }
    const left = div("usage-column");
    left.append(...taskSection(summary));
    const right = div("usage-column");
    right.append(...rigSection(summary), ...timeSection(summary));
    const columns = div("usage-columns");
    columns.append(left, right);
    body.replaceChildren(tiles(summary), columns);
    land(Math.min(at, rows.length - 1));
  }

  function tiles(summary: Summary) {
    const row = div("usage-tiles");
    const tile = (label: string, value: string, median = false) => {
      const el = div(median ? "usage-tile median" : "usage-tile");
      el.append(text("div", label, "muted"), text("div", value, "usage-figure"));
      row.append(el);
    };
    tile("tasks", String(summary.tasks.length));
    tile("tokens", tokenCount(summary.tasks.reduce((sum, task) => sum + task.tokens, 0)));
    tile("cost", dollars(summary.tasks.reduce((sum, task) => sum + (task.cost ?? 0), 0)));
    tile("median tokens per task", tokenCount(summary.medianTokens), true);
    tile("median cost per task", dollars(summary.medianCost), true);
    return row;
  }

  function taskSection(summary: Summary) {
    const section = div("usage-tasks");
    const showing = all ? summary.tasks : summary.tasks.slice(0, firstTasks);
    for (const row of showing) {
      const el = div("row usage-task");
      const line = div("line");
      line.append(text("span", row.title, "usage-title"), text("span", tokenCount(row.tokens), "usage-n"), text("span", dollars(row.cost), "usage-cost"));
      el.append(line, text("div", `${clock(row.at)} · ${row.rigs.join(", ")}${row.unpriced && row.cost !== undefined ? " · part has no price" : ""}`, "muted"));
      section.append(el);
      add(el, () => openTask({ id: row.id, title: row.title }));
    }
    if (summary.tasks.length > showing.length) {
      const more = text("div", `show all ${summary.tasks.length} tasks ▸`, "row muted");
      section.append(more);
      add(more, () => { all = true; render(); });
    }
    return [heading("tasks, biggest first", summary.tasks.length), section];
  }

  function rigSection(summary: Summary) {
    const table = document.createElement("table");
    table.className = "usage-table";
    const head = document.createElement("tr");
    for (const name of ["model and effort", "tasks", "median tokens", "median cost", "total tokens", "total cost"]) head.append(text("th", name));
    table.append(head);
    for (const rig of summary.rigs) {
      const tr = document.createElement("tr");
      tr.append(text("td", rig.rig), text("td", String(rig.tasks)), text("td", tokenCount(rig.medianTokens)),
        text("td", dollars(rig.medianCost)), text("td", tokenCount(rig.totalTokens)), text("td", dollars(rig.totalCost)));
      table.append(tr);
    }
    return [heading("by model and effort", summary.rigs.length), table];
  }

  function timeSection(summary: Summary) {
    const section = div("usage-time");
    const widest = Math.max(1, ...summary.buckets.map(bucket => bucket.medianTokens));
    for (const bucket of summary.buckets) {
      const line = div("usage-bar-line");
      const bar = div("usage-bar");
      bar.style.width = `${Math.round(bucket.medianTokens / widest * 100)}%`;
      const track = div("usage-track");
      track.append(bar);
      line.append(text("span", `${summary.step === "week" ? "week of " : ""}${dayText(bucket.start)}`, "usage-when"), track,
        text("span", bucket.tasks ? `${tokenCount(bucket.medianTokens)} · ${dollars(bucket.medianCost)} median · ${tokenCount(bucket.totalTokens)} total · ${bucket.tasks} ${bucket.tasks === 1 ? "task" : "tasks"}` : "no tasks", "muted"));
      section.append(line);
    }
    return [heading(`median per task each ${summary.step}`, summary.buckets.length), section];
  }

  function add(el: HTMLElement, act: () => void) {
    const entry = { el, act };
    rows.push(entry);
    el.addEventListener("click", () => { land(rows.indexOf(entry)); act(); });
  }

  function land(next: number) {
    if (!rows.length) return;
    at = Math.max(0, Math.min(rows.length - 1, next));
    rows.forEach((row, i) => row.el.toggleAttribute("data-on", i === at));
    rows[at]!.el.scrollIntoView({ block: "nearest" });
  }

  function key(e: KeyboardEvent) {
    const typing = e.target === fromField || e.target === toField;
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (typing && e.target === fromField && !e.shiftKey) return;
      if (typing && e.target === toField && e.shiftKey) return;
      e.preventDefault();
      const step = e.shiftKey ? -1 : 1;
      return pick(ranges[(ranges.indexOf(range) + step + ranges.length) % ranges.length]!);
    }
    const move = taskKeyOf(e);
    if (move === "forget") {
      e.preventDefault();
      doneOnly = !doneOnly;
      return render();
    }
    if (typing && move !== "cancel" && move !== "restore") return;
    if (move === "typing" || move === "log") return;
    e.preventDefault();
    if (move === "cancel") {
      if (typing) return (e.target as HTMLElement).blur();
      return passe.logs.close();
    }
    if (move === "restore") {
      if (typing) return (e.target as HTMLElement).blur();
      return rows[at]?.act();
    }
    land(at + (move === "down" ? 1 : -1));
  }

  return { reset, load, render, key };
}

function heading(words: string, count: number) {
  const el = div("group task-section");
  el.append(text("span", words), text("span", String(count), "n"));
  return el;
}

function div(className: string) {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function text(tag: string, words: string, className?: string) {
  const el = document.createElement(tag);
  el.textContent = words;
  if (className) el.className = className;
  return el;
}
