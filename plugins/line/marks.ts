type Shape = { d: string; filled?: boolean };

const ring = "M6 1.3a4.7 4.7 0 1 0 0 9.4a4.7 4.7 0 1 0 0-9.4Z";
const box = "M3 1.5h6a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-6a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5Z";

const dot: Shape[] = [{ d: "M6 3a3 3 0 1 0 0 6a3 3 0 1 0 0-6Z", filled: true }];

const shapes = new Map<string, Shape[]>([
  ["relay", [{ d: "M6 1L11 6L6 11L1 6Z", filled: true }]],
  ["working", [{ d: ring }, { d: "M6 3.2a2.8 2.8 0 0 1 0 5.6Z", filled: true }]],
  ["waiting", [{ d: ring }, { d: "M6 3.4V6.2L7.9 7.3" }]],
  ["scheduled", [{ d: box }, { d: "M2 2h8v3h-8Z", filled: true }]],
  ["parked", [{ d: "M2.5 2h2.5v8h-2.5ZM7 2h2.5v8h-2.5Z", filled: true }]],
  ["promptUp", [{ d: "M2 2.5L5.5 6L2 9.5M6.5 9.8H10.5" }]],
  ["idle", [{ d: "M6 1.3a4.7 4.7 0 0 1 4.7 4.7M10 8.5a4.7 4.7 0 0 1-3 2.1M4.5 10.5a4.7 4.7 0 0 1-3-3M1.4 5a4.7 4.7 0 0 1 2.4-3.1" }]],
  ["expos", [{ d: box }]],
  ["noWindow", [{ d: ring }, { d: "M2.8 9.2L9.2 2.8" }]],
  ["lost", [{ d: "M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5" }]],
]);

export function stateMark(state: string): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "chip-mark");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("aria-hidden", "true");
  for (const { d, filled } of shapes.get(state) ?? dot) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", filled ? "currentColor" : "none");
    path.setAttribute("stroke", filled ? "none" : "currentColor");
    path.setAttribute("stroke-width", "1.5");
    svg.append(path);
  }
  return svg;
}
