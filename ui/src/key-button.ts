import type { Chord } from "./keys.ts";

export function pressesKey(button: HTMLElement, chord: Partial<Chord>): void {
  button.addEventListener("mousedown", (e) => e.preventDefault());
  button.addEventListener("click", (e) => {
    const doubled = e.detail > 1;
    if (!doubled) document.dispatchEvent(new KeyboardEvent("keydown", { ...chord, cancelable: true }));
  });
}
