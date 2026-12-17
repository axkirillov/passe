import { intentOf } from "./keys.ts";
import { offerFix } from "./fix-line.ts";

const field = document.getElementById("text") as HTMLTextAreaElement;
const label = document.getElementById("label")!;
const waiting = document.getElementById("waiting")!;
const trouble = document.getElementById("trouble")!;
offerFix(trouble, "Ask editor");
const scrim = document.getElementById("scrim")!;

let asking = false;

passe.ask.onOpen((open) => {
  asking = false;
  label.textContent = `ask editor · ${open.editor} · ${open.title}`;
  field.value = "";
  field.disabled = false;
  waiting.setAttribute("data-hidden", "");
  trouble.setAttribute("data-hidden", "");
  grow();
  field.focus();
});

scrim.addEventListener("mousedown", () => passe.ask.cancel());

field.addEventListener("input", () => {
  grow();
  trouble.setAttribute("data-hidden", "");
});

field.addEventListener("keydown", (e) => {
  const intent = intentOf(e);
  if (intent === "newline" || intent === "ignore") return;
  e.preventDefault();
  if (intent === "cancel") return passe.ask.cancel();
  if (intent === "accept") void send();
});

async function send(): Promise<void> {
  const text = field.value.trim();
  if (!text) return passe.ask.cancel();
  if (asking) return;
  asking = true;
  field.disabled = true;
  waiting.removeAttribute("data-hidden");
  const result = await passe.ask.send(text);
  if (result.ok) return;
  asking = false;
  field.disabled = false;
  waiting.setAttribute("data-hidden", "");
  trouble.textContent = result.why;
  trouble.removeAttribute("data-hidden");
  field.focus();
}

function grow(): void {
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight}px`;
}
