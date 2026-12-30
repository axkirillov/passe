import { picks, type Kind, type Pick } from "../../src/workflow-pick.ts";
import { moveOf } from "./keys.ts";
import { failedKey, markedLabel, offerFix } from "./fix-line.ts";
import { pressesKey } from "./key-button.ts";

const field = document.getElementById("find") as HTMLInputElement;
const list = document.getElementById("list")!;
const trouble = document.getElementById("trouble")!;
offerFix(trouble, "Workflow card", markedLabel);
const label = document.getElementById("label")!;
const frame = document.getElementById("card")!;
const scrim = document.getElementById("scrim")!;
const openButton = document.getElementById("open") as HTMLButtonElement;

let kind: Kind = "workflow";
let sheets: ListedFile[] = [];
let shown: Pick[] = [];
let at = 0;

passe.workflow.onOpen((page) => {
  kind = page.kind;
  sheets = page.entries;
  label.textContent = `${kind}s`;
  field.placeholder = kind === "plugin" ? "Find a plugin" : `Find a ${kind}, or name a new one`;
  document.title = `${kind}s`;
  field.value = "";
  hide();
  refilter();
  field.focus();
});

scrim.addEventListener("mousedown", () => passe.workflow.close());
pressesKey(openButton, { key: "Enter" });

field.addEventListener("input", () => {
  refilter();
  hide();
});

document.addEventListener("keydown", (e) => {
  if (failedKey(frame, e, back)) return;
  const move = moveOf(e);
  if (move === "typing") return;
  e.preventDefault();
  if (move === "cancel") return passe.workflow.close();
  if (move === "pick") return void choose(shown[at]);
  land(at + (move === "down" ? 1 : -1));
});

function refilter(): void {
  shown = picks(sheets, field.value, kind);
  at = 0;
  render();
}

function land(next: number): void {
  const to = Math.max(0, Math.min(shown.length - 1, next));
  if (to === at) return;
  at = to;
  hide();
  render();
  const row = list.children[at];
  if (row instanceof HTMLElement) row.scrollIntoView({ block: "nearest" });
}

async function choose(pick: Pick | undefined): Promise<void> {
  if (!pick) return;
  if (pick.fresh && pick.why) return say(pick.why);
  const opened = await passe.workflow.pick(kind, pick.name, pick.fresh);
  if (!opened.drawn) say(opened.why);
}

function render(): void {
  list.replaceChildren(...shown.map((p, i) => row(p, i === at)));
  openButton.disabled = shown.length === 0;
}

function row(p: Pick, on: boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = "row";
  el.dataset.entry = p.fresh ? "" : p.name;
  if (p.fresh) el.dataset.fresh = "";
  if (on) el.setAttribute("data-on", "");
  el.addEventListener("click", () => {
    land(shown.indexOf(p));
    void choose(p);
  });

  const title = document.createElement("div");
  title.className = "what";
  title.textContent = p.fresh ? (p.name ? `new ${kind} ${p.name}` : `new ${kind}`) : p.name;

  const says = document.createElement("div");
  says.className = "says";
  if (p.why && !p.fresh) says.classList.add("broken");
  says.textContent = p.says;

  el.append(title, says);
  return el;
}

function say(text: string): void {
  trouble.textContent = text;
  trouble.removeAttribute("data-hidden");
  frame.setAttribute("data-failed", "");
}

function hide(): void {
  trouble.setAttribute("data-hidden", "");
  frame.removeAttribute("data-failed");
}

function back(): void {
  hide();
  field.focus();
}
