import { commandOfLetter, searchPalette, termsOf, type PaletteRow } from "../../src/palette.ts";
import { moveOf } from "./keys.ts";
import { failedKey, markedLabel, offerFix } from "./fix-line.ts";
import { lit } from "./hits.ts";

const field = document.getElementById("find") as HTMLInputElement;
const quiet = document.getElementById("quiet")!;
const list = document.getElementById("list")!;
const total = document.getElementById("total")!;
const letters = document.getElementById("letters")!;
const instant = document.getElementById("instant")!;
const slash = document.getElementById("slash")!;
const trouble = document.getElementById("trouble")!;
offerFix(trouble, "Command palette (⌘P)", markedLabel);
const frame = document.getElementById("card")!;
const scrim = document.getElementById("scrim")!;

let all: PaletteRow[] = [];
let matched: PaletteRow[] = [];
let searching = false;
let at = 0;

passe.palette.onOpen((open) => {
  all = open.commands;
  if (open.trouble) showTrouble(open.trouble);
  else hideTrouble();
  search(open.typing === "search");
});

field.addEventListener("input", () => {
  hideTrouble();
  refilter();
});

scrim.addEventListener("mousedown", () => passe.palette.close());

document.addEventListener("keydown", (e) => {
  if (failedKey(frame, e, clearTrouble) || e.isComposing) return;
  const move = moveOf(e);
  if (move === "typing") {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (searching) return field.focus();
    if (e.key === "/") {
      e.preventDefault();
      return search(true);
    }
    const c = commandOfLetter(e.key, all);
    if (!c) return;
    e.preventDefault();
    if (e.repeat) return;
    land(matched.indexOf(c));
    return void run(c);
  }
  e.preventDefault();
  if (move === "cancel") return passe.palette.close();
  if (move === "pick") return void run(matched[at]);
  land(at + (move === "down" ? 1 : -1));
});

function search(on: boolean): void {
  searching = on;
  field.value = "";
  field.toggleAttribute("data-hidden", !on);
  instant.toggleAttribute("data-hidden", on || !all.some((c) => c.letter));
  slash.toggleAttribute("data-hidden", on);
  refilter();
  if (on) field.focus();
  else field.blur();
}

function refilter(): void {
  matched = searchPalette(all, field.value);
  at = 0;
  render();
  list.scrollTop = 0;
}

function land(next: number): void {
  const to = Math.max(0, Math.min(matched.length - 1, next));
  if (to === at) return;
  at = to;
  hideTrouble();
  render();
  const row = list.children[at];
  if (row instanceof HTMLElement) row.scrollIntoView({ block: "nearest" });
}

function render(): void {
  total.textContent = all.length === 0 ? "" : matched.length === all.length ? `${all.length} commands` : `${matched.length} of ${all.length} commands`;
  letters.textContent = all.flatMap((c) => (c.letter ? [c.letter] : [])).join(" ");
  quiet.toggleAttribute("data-hidden", all.length === 0 || matched.length > 0);
  const terms = termsOf(field.value);
  list.replaceChildren(...matched.map((c, i) => row(c, i === at, terms)));
}

function row(c: PaletteRow, on: boolean, terms: string[]): HTMLElement {
  const el = document.createElement("div");
  el.className = "row";
  el.dataset.command = c.id;
  if (on) el.setAttribute("data-on", "");
  el.addEventListener("click", () => land(matched.indexOf(c)));

  const title = document.createElement("div");
  title.className = "title";
  title.append(named(c, terms));

  const says = document.createElement("div");
  says.className = "says";
  says.append(lit(c.says, terms, "said"));

  el.append(title, says);
  return el;
}

function named(c: PaletteRow, terms: string[]): HTMLElement {
  const el = lit(c.name, terms, "what");
  el.prepend(span(c.letter ?? "", "letter"));
  return el;
}

async function run(c: PaletteRow | undefined): Promise<void> {
  if (!c) return;
  const done = await passe.palette.run(c.id);
  if (done.drawn) return;
  showTrouble(done.why);
}

function showTrouble(why: string): void {
  trouble.replaceChildren(...ticks(why));
  trouble.removeAttribute("data-hidden");
  frame.setAttribute("data-failed", "");
}

function hideTrouble(): void {
  trouble.setAttribute("data-hidden", "");
  frame.removeAttribute("data-failed");
}

function clearTrouble(): void {
  hideTrouble();
  if (searching) field.focus();
}

function ticks(said: string): Node[] {
  return said.split("`").map((part, i) => {
    if (i % 2 === 0) return document.createTextNode(part);
    const el = document.createElement("code");
    el.textContent = part;
    return el;
  });
}

function span(text: string, className?: string): HTMLElement {
  const el = document.createElement("span");
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
