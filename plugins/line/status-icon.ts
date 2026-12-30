import type { LineSession } from "passe/plugin-api";
import { backgroundJobDetail, midTurnDetail, shellDetail, startingDetail } from "../../src/line-detail.ts";

export type StatusIcon = "midTurn" | "backgroundJob" | "shell" | "starting" | "prompt" | "document" | "windowGone";

const labels: Record<StatusIcon, string> = {
  midTurn: midTurnDetail,
  backgroundJob: backgroundJobDetail,
  shell: shellDetail,
  starting: startingDetail,
  prompt: "prompt up in its pane",
  document: "has a document for you",
  windowGone: "window gone",
};

const outlines: Record<StatusIcon, string> = {
  midTurn: "M14 8A6 6 0 1 1 2 8A6 6 0 1 1 14 8Z",
  backgroundJob: "M4 2H12M4 14H12M5 2V4.5L8 8L11 4.5V2M5 14V11.5L8 8L11 11.5V14",
  shell: "M3 4L7 8L3 12M9 12H13",
  starting: "M14 8A6 6 0 1 1 2 8A6 6 0 1 1 14 8Z",
  prompt: "M2.5 3H13.5V11H8L5 13.8V11H2.5ZM8 5V7.2M8 9V9.01",
  document: "M4 2H9.5L12.5 5V14H4ZM9.5 2V5H12.5M6.5 8.5H10M6.5 11H10",
  windowGone: "M2 3H14V13H2ZM6 6L10 10M10 6L6 10",
};

const working: [string, StatusIcon][] = [
  [midTurnDetail, "midTurn"],
  [backgroundJobDetail, "backgroundJob"],
  [shellDetail, "shell"],
  [startingDetail, "starting"],
];

export function statusIconOf(session: Pick<LineSession, "bucket" | "detail" | "request">): StatusIcon | undefined {
  if (session.bucket === "noWindow") return "windowGone";
  if (session.bucket === "needsYou") return session.request ? "document" : "prompt";
  if (session.bucket !== "working") return undefined;
  return working.find(([words]) => session.detail === words || session.detail.startsWith(`${words} · `))?.[1];
}

export function iconSaysAll(session: Pick<LineSession, "bucket" | "detail">): boolean {
  return session.bucket === "working" && working.some(([words]) => session.detail === words);
}

export function statusMark(icon: StatusIcon): HTMLElement {
  const el = document.createElement("span");
  el.className = "status-icon";
  el.dataset.status = icon;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", labels[icon]);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.append(stroke(outlines[icon]));
  if (icon === "midTurn") svg.append(filledHalf());
  el.append(svg);
  return el;
}

function stroke(d: string): SVGPathElement {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  return path;
}

function filledHalf(): SVGPathElement {
  const path = stroke("M8 2A6 6 0 0 1 8 14Z");
  path.setAttribute("fill", "currentColor");
  path.setAttribute("stroke", "none");
  return path;
}
