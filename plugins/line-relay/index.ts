type OnScreen = { sessionId?: string; document?: string; card?: string; task?: string };

export function lineSender({ sessionId, document, card, task }: OnScreen) {
  const showing = card ? `showing the ${card} card` : document ? `showing ${document}` : "showing a document";
  const folder = !sessionId && task?.split("/").filter(Boolean).pop();
  return { inlineGroup: "relay", label: folder ? `${showing} from ${folder}` : showing };
}
