import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-card-press-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { writeAsk } = await import("./ask.ts");
const { cardOwner } = await import("./card-wake.ts");

const main = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const names = ["cardSession", "completeAskCard"];
const bodies: string[] = [];
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? "")) bodies.push(node.getText(main));
  ts.forEachChild(node, visit);
}
visit(main);
assert.equal(bodies.length, names.length, "exercise the actual functions");
const js = ts.transpileModule(bodies.join("\n") + "\n({ cardSession, completeAskCard })", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const row = { sessionId: "asker", cwd: home, worktree: "w" };
const file = writeAsk("merge", row, "Merge it.");
const card = { sessionId: row.sessionId, file };
const never = () => new Promise<never>(() => {});

function rig(sessions: unknown[], parked: unknown[], request: () => Promise<unknown>) {
  const effects: string[] = [];
  const context = {
    line: { sessions }, cardOwner, settledParks: () => parked,
    lineReads: { request }, sweepLater: never,
    markWorking: () => effects.push("working"), randomUUID: () => "activity",
    post: (update: { state: string; target?: string }) => effects.push(`${update.state}:${update.target}`),
    refresh() {}, writeResult: () => effects.push("result"),
    answerCard: async () => { effects.push("closed"); return { ok: true }; },
  };
  return { effects, context, ...runInNewContext(js, context) };
}

async function promptly<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("the press waited for a line refresh")), 2_000); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

const live = rig([row], [], never);
assert.equal((await promptly(live.cardSession(card)) as typeof row).cwd, home);
assert.ok((await promptly(live.completeAskCard(card, never, { title: "Merging", detail: "", doneTitle: "Merged" })) as { ok: boolean }).ok);
assert.deepEqual(live.effects, ["working", "running:w", "closed"]);

const parked = rig([], [row], never);
assert.equal((await promptly(parked.cardSession(card)) as typeof row).cwd, home);

const appearing: unknown[] = [];
const late = rig(appearing, [], async () => { appearing.push(row); });
assert.equal((await promptly(late.cardSession(card)) as typeof row).cwd, home, "an unknown session is looked up in a fresh line");

console.log("ok   a card press uses the sessions already known and does not wait for a line refresh");
