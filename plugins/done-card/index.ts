import type { AskCardFace, EndTarget, PluginAskCard } from "../../src/plugins.ts";

export function doneFace(target: EndTarget): AskCardFace {
  const notDone = { id: "not-done", label: "Not yet" };
  if (target.kind === "ready") return { heading: "Task done?", buttons: [{ id: "done", label: "Done", tone: "primary" }, notDone] };
  if (target.kind === "successor") {
    return { heading: "Task done?", subtitle: target.label, buttons: [{ id: "end", label: "End task", tone: "primary" }, notDone] };
  }
  const moving = target.kind === "moving";
  return {
    heading: moving ? "Move in progress" : "Session unavailable",
    subtitle: moving ? "Waiting for the confirmed successor." : "No live session is confirmed for this card.",
    buttons: [{ id: "end", label: "End task", tone: "primary", disabled: true }, notDone],
  };
}

export const askCard: PluginAskCard = {
  kind: "done",
  open(ctx) {
    let seen = ctx.endTarget();
    return {
      face() {
        seen = ctx.endTarget();
        return doneFace(seen);
      },
      press(buttonId) {
        if (buttonId === "not-done") return ctx.decline();
        if (buttonId !== "done" && buttonId !== "end") return { ok: false, why: `The Done card has no ${buttonId} button.` };
        if (buttonId !== (seen.kind === "ready" ? "done" : "end")) {
          ctx.update();
          return { ok: true };
        }
        return ctx.endTask(seen);
      },
    };
  },
};
