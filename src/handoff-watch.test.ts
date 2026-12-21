import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Session } from "./line.ts";

const home = mkdtempSync(join(tmpdir(), "continuation-watch-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { askToMove, remindToHandOff } = await import("./handoff-watch.ts");
const { handoffRequest: requestText } = await import("./handoff-plugins.ts");
const { installSessionPlugin } = await import("./fixture-session-plugins.ts");
const { messagePath } = await import("./continuation.ts");
const session = (sessionId: string, context: number | undefined = 200_000, extra: Partial<Session> = {}) => ({
  agent: "claude", sessionId, context, address: "source:@1.%1", status: "busy", steps: [], ...extra,
}) as Session;
const sent: unknown[][] = [];
const send = async (session: Session, text: string) => { sent.push([session.address!, text, session.agent]); return { ok: true as const }; };
const remind = (row: Session, limit?: number) => remindToHandOff(row, send, limit);
const turnEnded = (): Partial<Session> => ({ status: "idle", statusUpdatedAt: Date.now() + 1_000 });
const endTurn = (row: Session) => Object.assign(row, turnEnded());

try {
  assert.equal(requestText(), undefined);
  await remindToHandOff(session("no-plugin", 250_000), send);
  assert.equal(sent.length, 0, "without a handoff plugin no session is asked to hand off");
  await assert.rejects(() => askToMove(session("no-plugin-move", 10, { status: "idle" }), new Set(), send), /needs a handoff plugin/);
  installSessionPlugin("handoff");
  assert.doesNotMatch(requestText()!, /log/);
  installSessionPlugin("log");
  const handoffRequest = requestText()!;
  assert.match(handoffRequest, /^Stop the session and hand it over\. Bring your log up to date\. Write a short message/);
  assert.match(handoffRequest, /passe handoff --message <file\.md>/);

  for (const agent of ["claude", "pi"] as const) {
    sent.length = 0;
    const row = session(agent, 199_999, { agent });
    await remind(row);
    assert.equal(sent.length, 0);
    assert.equal(existsSync(dirname(messagePath(row))), false);
    row.context = 200_000;
    await remind(row);
    assert.deepEqual(sent, [[row.address, handoffRequest, agent]]);
    assert.equal(existsSync(messagePath(row)), false);
    await remind({ ...row });
    row.context = 209_999;
    await remind(row);
    assert.equal(sent.length, 1);
    row.context = 210_000;
    await remind(row);
    assert.equal(sent.length, 1, "no repeat while the session is still acting on the reminder");
    endTurn(row);
    await remind(row);
    assert.equal(sent.length, 2);
    row.context = 219_999;
    endTurn(row);
    await remind(row);
    assert.equal(sent.length, 2);
    row.context = 220_000;
    await remind(row);
    assert.equal(sent.length, 3);
    await remind(row);
    row.context = 280_000;
    endTurn(row);
    await remind(row);
    assert.equal(sent.length, 4);
    row.context = 100_000;
    await remind(row);
    row.context = 280_000;
    await remind(row);
    assert.equal(sent.length, 4);
  }

  sent.length = 0;
  const custom = session("custom-limit", 119_999);
  await remind(custom, 120_000);
  assert.equal(sent.length, 0);
  custom.context = 120_000;
  await remind(custom, 120_000);
  assert.equal(sent.length, 1);
  custom.context = 130_000;
  endTurn(custom);
  await remind(custom, 120_000);
  assert.equal(sent.length, 2);
  custom.context = 199_999;
  await remind(custom, 200_000);
  assert.equal(sent.length, 2);
  custom.context = 200_000;
  await remind(custom, 200_000);
  assert.equal(sent.length, 3, "raising the limit reminds cleanly when the new threshold is reached");

  sent.length = 0;
  await remind(session("jump", 285_000));
  assert.equal(sent.length, 1);
  await remind(session("jump", 289_999, turnEnded()));
  assert.equal(sent.length, 1);
  await remind(session("jump", 290_000, turnEnded()));
  assert.equal(sent.length, 2);

  sent.length = 0;
  const handingOver = session("hands-over", 200_000);
  await remind(handingOver);
  for (const status of ["busy", "shell", "idle"]) {
    await remind({ ...handingOver, context: 220_000, status, statusUpdatedAt: 0 });
  }
  assert.equal(sent.length, 1, "a session that has not ended a turn since the reminder is not reminded again");

  const guards: Partial<Session>[] = [
    { request: { onScreen: true, document: "a.md" } },
    { request: { onScreen: false, document: "a.md" } },
    { address: undefined }, { status: "starting" }, { status: "waiting" },
    { handingOff: "pi" }, { moving: "pi" }, { restarting: "high" },
    { parking: true }, { archiving: true },
  ];
  for (const [index, guard] of guards.entries()) {
    const row = session(`held-${index}`, 250_000);
    const before: number = sent.length;
    await remind({ ...row, ...guard });
    assert.equal(sent.length, before, `no reminder while ${JSON.stringify(guard)}`);
  }

  const was = sent.length;
  await remind(session("unknown", 0, { status: "idle", context: undefined }));
  assert.equal(sent.length, was);

  const failed = session("paste-failed");
  await assert.rejects(() => remindToHandOff(failed, async () => ({ ok: false as const, why: "no nvim" })), /no nvim/);
  assert.equal(existsSync(join(dirname(messagePath(failed)), "reminded-at")), false);
  const before = sent.length;
  await remind(failed);
  assert.equal(sent.length, before + 1);
  await remind({ ...failed, ...turnEnded() });
  assert.equal(sent.length, before + 1);

  const corrupt = session("corrupt");
  mkdirSync(dirname(messagePath(corrupt)), { recursive: true });
  writeFileSync(join(dirname(messagePath(corrupt)), "reminded-at"), "not a threshold");
  await assert.rejects(() => remind(corrupt), /invalid continuation reminder state/);

  sent.length = 0;
  const asked = new Set<string>();
  const mover = session("mover", 10, { status: "idle" });
  await askToMove(mover, asked, send);
  assert.deepEqual(sent, [[mover.address, handoffRequest, "claude"]]);
  assert.equal(asked.has("mover"), true);
  await askToMove(mover, asked, send);
  assert.equal(sent.length, 1, "a pick asks once");
  for (const guard of guards.filter((g) => !("moving" in g))) {
    await askToMove({ ...session("moving-held"), ...guard }, asked, send);
  }
  assert.equal(sent.length, 1);
  assert.equal(asked.has("moving-held"), false);
  await assert.rejects(() => askToMove(session("move-failed"), asked, async () => ({ ok: false as const, why: "no pane" })), /no pane/);
  assert.equal(asked.has("move-failed"), false);
} finally { rmSync(home, { recursive: true, force: true }); }
console.log("200k default and custom reminders, 10k repeats only after a turn ends, persisted deduplication, guards, a pick asked once, and failures passed");
