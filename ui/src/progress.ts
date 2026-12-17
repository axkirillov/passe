import { ago } from "./say.ts";

let listening = false;
let current: ((step: string) => void) | null = null;

export function followTeardown(show: (line: string) => void, first = "starting"): () => void {
  if (!listening) {
    passe.onTeardownStep((step) => current?.(step));
    listening = true;
  }
  const since = Date.now();
  let step = first;
  const draw = () => show(teardownLine(step, Date.now() - since));
  const mine = (next: string) => {
    step = next;
    draw();
  };
  current = mine;
  draw();
  const ticking = setInterval(draw, 1000);
  return () => {
    clearInterval(ticking);
    if (current === mine) current = null;
  };
}

export function teardownLine(step: string, ms: number): string {
  return `${step}… ${ago(ms)}`;
}
