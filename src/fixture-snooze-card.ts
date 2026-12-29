import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

import { cardOf, notDone, underway, type Card } from "./actions.ts";
import type { ActivityUpdate } from "./activity.ts";
import type { Session } from "./line.ts";
import { askToStop } from "./parking.ts";
import { waiting, waitingSteps } from "./waiting.ts";
import { waitingSend } from "./waiting-host.ts";
import { sameParkingSession } from "./parking-target.ts";
import { pasteLater } from "./send.ts";

export async function openSnoozeCard(source: Session, sessions: () => Session[]) {
  const main = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const bodies: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && ["openActions", "endActions", "runAction", "actAside", "parkRow"].includes(node.name?.text ?? "")) bodies.push(node.getText(main));
    if (ts.isCallExpression(node) && node.expression.getText(main) === "ipcMain.handle" && node.arguments[0]?.getText(main) === '"actions:run"') bodies.push(node.getText(main));
    ts.forEachChild(node, visit);
  }
  visit(main);
  const js = ts.transpileModule(bodies.join(";\n") + ";\nopenActions", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let run!: (event: unknown, id: string, act: string, at: number) => Promise<{ ok: boolean; why?: string }>;
  let card!: Card;
  const view = { webContents: { send(channel: string, opened: Card) { assert.equal(channel, "actions:open"); card = opened; } } };
  const updates: ActivityUpdate[] = [];
  let complete!: () => void;
  const finished = new Promise<void>(resolve => { complete = resolve; });
  const open = runInNewContext(js, {
    ipcMain: { handle(_channel: string, handler: typeof run) { run = handler; } },
    win: {}, quitting: false, acting: true, waking: false, wakeSent: "", wakePending: false,
    actionsView: undefined, actionsSource: undefined,
    afterOverlay() {}, renewActionsView() {}, redrawn: async () => {}, refresh() {}, sayActivity() {},
    actingOn: new Map(), cardOf, underway, notDone, randomUUID, process,
    showActions: (show: (v: typeof view) => void) => show(view),
    post(update: ActivityUpdate) { updates.push(update); if (update.state !== "running") complete(); },
    drawnSession: async (id: string) => sessions().find(session => session.sessionId === id),
    sweepLater: async () => ({ sessions: sessions() }), askToStop, waiting, waitingSteps, waitingSend, sameParkingSession,
    acceptOnScreen: async (s: Session) => s,
    sendFromClick: (s: Session, text: string) => pasteLater(s.address!, text),
  });
  await open("snooze", source.sessionId);
  assert.equal(card.sessionId, source.sessionId);
  const snooze = card.actions.find(action => action.act === "snooze");
  assert.ok(snooze);
  return async (at: number) => {
    const accepted = await run({}, card.sessionId, snooze.act, at);
    assert.ok(accepted.ok, accepted.why);
    await finished;
    assert.deepEqual(updates.map(update => update.state), ["running", "success"], updates.at(-1)?.detail);
  };
}
