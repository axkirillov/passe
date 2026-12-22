import type { AskCardFace } from "./plugins.ts";

type CardSubtitle = Pick<AskCardFace, "subtitle" | "subtitleKind">;

export function hasCommandSubtitle(face: CardSubtitle | null): boolean {
  return face?.subtitleKind === "command" && !!face.subtitle;
}

export type Size = { width: number; height: number };
export type Rect = Size & { x: number; y: number };

export const askCardEdges = { header: 52, footer: 60, frame: 2, widest: 760, widthShare: 0.88, topShare: 0.07, heightShare: 0.8, leastText: 96 };

export function documentStage(now: { card: boolean; closedCardOnPage: boolean; reading: boolean; editing: boolean }): "card" | "aside" | "full" {
  if (now.card && !now.reading && !now.editing) return "card";
  return now.card || now.closedCardOnPage ? "aside" : "full";
}

export const relayTextHeight = `(() => {
  const content = document.querySelector(".cm-content");
  const scroller = document.querySelector(".cm-scroller");
  const first = content?.firstElementChild;
  const last = content?.lastElementChild;
  if (!first || !last || !scroller) return null;
  const top = first.getBoundingClientRect().top + scroller.scrollTop;
  const bottom = last.getBoundingClientRect().bottom + scroller.scrollTop;
  return Math.ceil(bottom + top + window.innerHeight - scroller.getBoundingClientRect().height);
})()`;

export function askCardLayout(window: Size, textHeight: number | null, commandHeaderHeight: number | null = null): { card: Rect; text: Rect } {
  const { footer, frame, widest, widthShare, topShare, heightShare, leastText } = askCardEdges;
  const header = commandHeaderHeight === null ? askCardEdges.header : frame + commandHeaderHeight;
  const width = Math.max(0, Math.round(Math.min(widest, window.width * widthShare)));
  const room = Math.max(0, Math.floor(window.height * heightShare));
  const wanted = header + Math.max(leastText, textHeight ?? room) + footer;
  const card = {
    x: Math.round((window.width - width) / 2),
    y: Math.round(window.height * topShare),
    width,
    height: Math.min(room, wanted),
  };
  const text = {
    x: card.x + frame,
    y: card.y + header,
    width: Math.max(0, card.width - 2 * frame),
    height: Math.max(0, card.height - header - footer),
  };
  return { card, text };
}
