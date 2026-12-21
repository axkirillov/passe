import { commandOfLetter, type PaletteRow } from "../../src/palette.ts";
import { moveOf } from "./keys.ts";
import { failedKey, markedLabel, offerFix } from "./fix-line.ts";

const list = document.getElementById("list")!;
const total = document.getElementById("total")!;
const letters = document.getElementById("letters")!;
const trouble = document.getElementById("trouble")!;
offerFix(trouble, "Command palette (⌘P)", markedLabel);
const frame = document.getElementById("card")!;
const scrim = document.getElementById("scrim")!;

let all: PaletteRow[] = [];
let at = 0;

passe.palette.onOpen((open) => {
  all = open.commands;
  at = 0;
  if (open.trouble) showTrouble(open.trouble);
  else hideTrouble();
  render();
});

scrim.addEventListener("mousedown", () => passe.palette.close());

document.addEventListener("keydown", (e) => {
  if (failedKey(frame, e, hideTrouble)) return;
  const move = moveOf(e);
  if (move === "typing") {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const c = commandOfLetter(e.key, all);
    if (!c) return;
    e.preventDefault();
    if (e.repeat) return;
    at = all.indexOf(c);
    render();
    return void run(c);
  }
  e.preventDefault();
  if (move === "cancel") return passe.palette.close();
  if (move === "pick") return void run(all[at]);
  land(at + (move === "down" ? 1 : -1));
});

function land(next: number): void {
  const to = Math.max(0, Math.min(all.length - 1, next));
  if (to === at) return;
  at = to;
  hideTrouble();
  render();
  const row = list.children[at];
  if (row instanceof HTMLElement) row.scrollIntoView({ block: "nearest" });
}

function render(): void {
  total.textContent = all.length === 0 ? "" : `${all.length} commands`;
  letters.textContent = all.flatMap((c) => (c.letter ? [c.letter] : [])).join(" ");
  list.replaceChildren(...all.map((c, i) => row(c, i === at)));
}

function row(c: PaletteRow, on: boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = "row";
  el.dataset.command = c.id;
  if (on) el.setAttribute("data-on", "");
  el.addEventListener("click", () => land(all.indexOf(c)));

  const title = document.createElement("div");
  title.className = "title";
  title.append(named(c));

  const says = document.createElement("div");
  says.className = "says";
  says.append(span(c.says));

  el.append(title, says);
  return el;
}

function named(c: PaletteRow): HTMLElement {
  const el = document.createElement("span");
  el.className = "what";
  el.append(span(c.letter ?? "", "letter"), c.name);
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
