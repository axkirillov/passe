type OfferedAction = import("../../src/plugins.ts").OfferedAction;

let offered: OfferedAction | undefined;

export function fixTitle(where: string, detail: string): string {
  const first = detail.trim().split("\n")[0] ?? "";
  const line = first.length > 80 ? `${first.slice(0, 79)}…` : first;
  return line ? `${where}: ${line}` : `${where} failed`;
}

function capitalized(label: string): string {
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function markedLabel(button: HTMLButtonElement, action: OfferedAction): void {
  if (!action.key) {
    button.textContent = capitalized(action.label);
    return;
  }
  const mark = document.createElement("span");
  mark.className = "mark";
  mark.textContent = action.key;
  button.replaceChildren(mark, capitalized(action.label));
}

export function isActionKey(key: string): boolean {
  return !!offered?.key && key.toLowerCase() === offered.key;
}

export function showAction(button: HTMLElement): void {
  button.toggleAttribute("data-hidden", !offered);
}

export function failedKey(frame: HTMLElement, e: KeyboardEvent, back: () => void): boolean {
  if (!frame.hasAttribute("data-failed")) return false;
  if (e.metaKey || e.ctrlKey || e.altKey) return true;
  e.preventDefault();
  if (e.key === "Escape") back();
  else if (isActionKey(e.key) && !e.repeat) (document.getElementById("fix") as HTMLButtonElement).click();
  return true;
}

export function offerFix(trouble: HTMLElement, where: string, label: (button: HTMLButtonElement, action: OfferedAction) => void = (button, action) => { button.textContent = action.label; }): void {
  const button = document.getElementById("fix") as HTMLButtonElement;
  const reset = () => {
    showAction(button);
    if (!offered) return;
    button.disabled = false;
    label(button, offered);
  };
  reset();
  void passe.errors.action().then((action) => {
    offered = action;
    reset();
  });
  new MutationObserver(reset).observe(trouble, { attributes: true, attributeFilter: ["data-hidden"], childList: true, characterData: true, subtree: true });
  button.addEventListener("mousedown", (e) => e.preventDefault());
  button.addEventListener("click", () => {
    if (button.disabled || !offered) return;
    const detail = trouble.textContent ?? "";
    passe.errors.act({ title: fixTitle(where, detail), detail, where });
    button.disabled = true;
    button.textContent = "Starting — see Activity";
  });
}
