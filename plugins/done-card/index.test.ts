import assert from "node:assert/strict";

import type { AskCardContext, AskCardResult, EndTarget } from "../../src/plugins.ts";
import { bundledAskCards, keyed } from "../../src/plugins.ts";
import { askCard, doneFace } from "./index.ts";

{
  assert.deepEqual(doneFace({ kind: "ready" }), {
    heading: "Task done?",
    buttons: [{ id: "done", label: "Done", tone: "primary" }, { id: "not-done", label: "Not yet" }],
  });
  const successor = doneFace({ kind: "successor", id: "r2", label: "tree · pi" });
  assert.equal(successor.subtitle, "tree · pi");
  assert.equal(successor.buttons[0]?.id, "end");
  assert.equal(doneFace({ kind: "moving" }).heading, "Move in progress");
  assert.equal(doneFace({ kind: "unavailable" }).buttons[0]?.disabled, true);
  assert.ok(doneFace({ kind: "ready" }).buttons.every(button => !("key" in button)), "the plugin's code names no letters");
  console.log("ok   the Done card's face follows the end target, and its code carries no letters");
}

{
  const bundled = bundledAskCards().find(plugin => plugin.askCard?.kind === "done")!;
  assert.deepEqual(bundled.keys, { done: "d", end: "d", "not-done": "y" });
  assert.deepEqual(keyed(doneFace({ kind: "ready" }), bundled.keys).buttons.map(button => button.key), ["d", "y"]);
  assert.deepEqual(keyed(doneFace({ kind: "moving" }), bundled.keys).buttons.map(button => button.key), ["d", "y"]);
  console.log("ok   passe ships the Done card with its letters in plugin.json");
}

{
  let target: EndTarget = { kind: "ready" };
  const calls: string[] = [];
  const ctx = {
    endTarget: () => target,
    endTask: async (seen: EndTarget): Promise<AskCardResult> => { calls.push(`end:${seen.kind}`); return { ok: true }; },
    decline: async (): Promise<AskCardResult> => { calls.push("decline"); return { ok: true }; },
    update: () => calls.push("update"),
  } as unknown as AskCardContext;
  const card = askCard.open(ctx);
  card.face();
  await card.press("done");
  await card.press("not-done");
  target = { kind: "successor", id: "r2", label: "tree · pi" };
  card.face();
  await card.press("done");
  await card.press("end");
  assert.deepEqual(calls, ["end:ready", "decline", "update", "end:successor"], "a press for a face no longer drawn only redraws");
  assert.deepEqual(await card.press("merge"), { ok: false, why: "The Done card has no merge button." });
  console.log("ok   the Done card ends the task it drew, declines on Not yet, and redraws on a stale press");
}
