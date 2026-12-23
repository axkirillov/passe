import { hasCommandSubtitle } from "../../src/ask-card.ts";
import type { AskCardButton, AskCardFace } from "../../src/plugins.ts";
import { commandParts } from "./command-parts.ts";

const card = document.getElementById("card")!;
const heading = document.getElementById("heading")!;
const subtitle = document.getElementById("subtitle")!;
const buttons = document.getElementById("buttons")!;
const trouble = document.getElementById("trouble")!;
const prompt = document.getElementById("prompt")!;
const subject = document.getElementById("subject")!;
const requester = document.getElementById("requester")!;
const warning = prompt.querySelector<HTMLElement>(".warning")!;

const header = card.querySelector("header")!;
new ResizeObserver(() => {
  if (card.hidden) return;
  passe.askCard.headerHeight(Math.ceil(header.getBoundingClientRect().height));
}).observe(header, { box: "border-box" });

function commandNodes(command: string): Node[] {
  return commandParts(command).map(({ text, role }) => {
    if (!role) return document.createTextNode(text);
    const span = document.createElement("span");
    span.className = role;
    span.textContent = text;
    return span;
  });
}

document.addEventListener("copy", (event) => {
  const selection = window.getSelection();
  if (!card.classList.contains("with-command") || !selection?.rangeCount || !event.clipboardData) return;
  const range = selection.getRangeAt(0);
  if (range.collapsed || !subtitle.contains(range.commonAncestorContainer)) return;
  event.clipboardData.setData("text/plain", range.toString());
  event.preventDefault();
});

function keyText(key: string): string {
  return key.startsWith("⌘") ? key : `⌘${key.toUpperCase()}`;
}

function renderButton(spec: AskCardButton, error: HTMLElement): HTMLButtonElement {
  const el = document.createElement("button");
  el.className = "button end";
  el.type = "button";
  if (spec.tone === "primary") el.dataset.tone = "primary";
  el.disabled = !!spec.disabled;
  const label = document.createElement("span");
  if (!card.hidden) label.className = "label";
  label.textContent = spec.label;
  el.append(label);
  if (spec.key) {
    const kbd = document.createElement("kbd");
    kbd.textContent = keyText(spec.key);
    el.append(kbd);
  }
  el.addEventListener("click", async () => {
    error.textContent = "";
    const current = subject.textContent;
    const result = await passe.askCard.press(spec.id);
    if (!result.ok && (error === trouble || current === subject.textContent)) error.textContent = result.why;
  });
  return el;
}

const pause = document.querySelector<HTMLDetailsElement>("#pause")!;
const until = document.querySelector<HTMLInputElement>("#until")!;
const pauseError = document.getElementById("pause-error")!;
const pauseForm = pause.querySelector("form")!;
let currentFile: string;

function localMinute(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

pause.addEventListener("toggle", () => {
  pauseError.textContent = "";
  if (!pause.open) return;
  until.min = localMinute(new Date(Date.now() + 60000));
  until.value = "";
  document.getElementById("zone")!.textContent = Intl.DateTimeFormat().resolvedOptions().timeZone;
  until.focus();
});

document.getElementById("cancel-pause")!.addEventListener("click", () => {
  pause.open = false;
  pause.querySelector("summary")!.focus();
});

pauseForm.addEventListener("submit", async event => {
  event.preventDefault();
  const date = new Date(until.value);
  if (!Number.isFinite(date.getTime()) || localMinute(date) !== until.value || date.getTime() <= Date.now()) {
    pauseError.textContent = "Choose a valid future time in the displayed time zone.";
    return;
  }
  const file = currentFile;
  const result = await passe.askCard.pause(file, date.getTime());
  if (file === currentFile && !result.ok) pauseError.textContent = result.why;
});

passe.askCard.onSet((face: AskCardFace, file) => {
  pause.hidden = !face.pauseKind || !hasCommandSubtitle(face) || !!face.prompt;
  if (file !== currentFile || pause.hidden) pause.open = false;
  currentFile = file;
  pause.querySelector("summary")!.textContent = face.pauseKind?.label ?? "";
  document.getElementById("pause-description")!.textContent = face.pauseKind?.description ?? "";
  card.hidden = !!face.prompt;
  prompt.hidden = !face.prompt;
  if (face.prompt) {
    const { icon, label, requester: task, message, note } = face.prompt;
    prompt.dataset.icon = icon;
    document.getElementById("prompt-label")!.textContent = label;
    subject.textContent = face.heading;
    requester.hidden = !task;
    requester.querySelector("strong")!.textContent = task ?? "";
    document.getElementById("message")!.textContent = message;
    document.getElementById("note")!.textContent = note ?? "";
    warning.textContent = face.trouble ?? "";
    document.getElementById("choices")!.replaceChildren(...face.buttons.map(button => renderButton(button, warning)));
    return;
  }
  heading.textContent = face.heading;
  heading.title = face.heading;
  const command = hasCommandSubtitle(face);
  const text = face.subtitle ?? "";
  if (command !== card.classList.contains("with-command") || text !== subtitle.textContent) {
    if (command) subtitle.replaceChildren(...commandNodes(text));
    else subtitle.textContent = text;
  }
  card.classList.toggle("with-command", command);
  if (command) subtitle.tabIndex = 0;
  else subtitle.removeAttribute("tabindex");
  subtitle.title = text;
  buttons.replaceChildren(...face.buttons.map(button => renderButton(button, trouble)));
  trouble.textContent = face.trouble ?? "";
  trouble.title = face.trouble ?? "";
});

passe.askCard.onPlace(({ x, y, width, height }) => {
  Object.assign(card.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
});
