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
    el.disabled = true;
    el.setAttribute("aria-busy", "true");
    try {
      const result = await passe.askCard.press(spec.id);
      if (!result.ok && (error === trouble || current === subject.textContent)) error.textContent = result.why;
    } finally {
      el.disabled = !!spec.disabled;
      el.removeAttribute("aria-busy");
    }
  });
  return el;
}

let drawnButtons = "";

function renderButtons(place: HTMLElement, face: AskCardFace, file: string, error: HTMLElement): void {
  const wanted = JSON.stringify([file, place.id, face.buttons]);
  if (wanted === drawnButtons) return;
  drawnButtons = wanted;
  place.replaceChildren(...face.buttons.map(button => renderButton(button, error)));
}

const queue = document.getElementById("queue")!;
const queueButton = queue.querySelector("button")!;
const queueError = document.getElementById("queue-error")!;
let currentFile: string;

queueButton.addEventListener("click", async () => {
  queueError.textContent = "";
  const file = currentFile;
  const result = await passe.askCard.queue(file);
  if (file === currentFile && !result.ok) queueError.textContent = result.why;
});

passe.askCard.onSet((face: AskCardFace, file) => {
  queue.hidden = !face.queueKind || !hasCommandSubtitle(face) || !!face.prompt;
  if (file !== currentFile || queue.hidden) queueError.textContent = "";
  currentFile = file;
  queueButton.textContent = face.queueKind?.label ?? "";
  document.getElementById("queue-description")!.textContent = face.queueKind?.description ?? "";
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
    renderButtons(document.getElementById("choices")!, face, file, warning);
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
  renderButtons(buttons, face, file, trouble);
  trouble.textContent = face.trouble ?? "";
  trouble.title = face.trouble ?? "";
});

passe.askCard.onPlace(({ x, y, width, height }) => {
  Object.assign(card.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
});
