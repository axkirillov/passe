export type Part = { text: string; hit: boolean };

export function hitsOf(line: string, terms: readonly string[]): Part[] {
  const low = line.toLowerCase();
  const marks: boolean[] = new Array(line.length).fill(false);
  for (const t of terms) {
    for (let from = low.indexOf(t); from >= 0; from = low.indexOf(t, from + t.length)) {
      for (let i = from; i < from + t.length; i++) marks[i] = true;
    }
  }
  const out: Part[] = [];
  for (let i = 0; i < line.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === marks[i]) last.text += line[i];
    else out.push({ text: line[i], hit: marks[i] });
  }
  return out;
}

export function lit(line: string, terms: readonly string[], className: string): HTMLElement {
  const el = document.createElement("span");
  el.className = className;
  for (const part of hitsOf(line, terms)) {
    if (!part.hit) { el.append(part.text); continue; }
    const hit = document.createElement("span");
    hit.className = "hit";
    hit.textContent = part.text;
    el.append(hit);
  }
  return el;
}
