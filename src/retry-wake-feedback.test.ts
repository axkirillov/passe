import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { hostNotice, machineOfPane } from "./guest-host-check.ts";
import { refusedRetry } from "./wake-launch.ts";

const main = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const names = ["retryWake", "offerOutdatedHost"];
const bodies: string[] = [];
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? "")) bodies.push(node.getText(main));
  ts.forEachChild(node, visit);
}
visit(main);
assert.equal(bodies.length, names.length, "exercise the actual functions");
const js = ts.transpileModule(bodies.join("\n") + "\n({ retryWake })", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const wake = { record: "r", pane: "session-host/machine/passe-linux/run", key: "k", worktree: "tree", detail: "lost" };

function rig(support: unknown, failedWakes = [wake]) {
  const posts: any[] = [];
  let refreshes = 0;
  const wakesReported = new Set(["r"]);
  const { retryWake } = runInNewContext(js, {
    line: { failedWakes }, wakesReported, wakingKeys: new Set(), refusedRetries: new Map(), guestHostUpdates: new Set(),
    lifecycle: { retryWake: async () => ({ ok: false, why: "no confirmed exit" }) },
    sessionHostAdapter: () => ({ hostSupport: async () => support }),
    post: (update: unknown) => posts.push(update), refresh: () => { refreshes++; },
    hostNotice, machineOfPane, refusedRetry,
  });
  return { posts, wakesReported, retry: () => retryWake("r") as Promise<void>, refreshes: () => refreshes };
}

const current = rig({ state: "current" });
await current.retry();
await current.retry();
assert.deepEqual(current.posts.map(one => one.title), ["Retrying wake", "Retry did not wake it", "Retrying wake", "Retry did not wake it (2 tries)"], "a second refusal does not look like the first");
assert.equal(current.posts.at(-1).detail, "no confirmed exit");

const outdated = rig({ state: "outdated", why: "cannot settle ended workers" });
await outdated.retry();
assert.deepEqual(outdated.posts.map(one => [one.id, one.action]), [["retry-wake:r", undefined], ["guest-host:passe-linux", "Update"], ["retry-wake:r", "Retry"]], "the update that Retry needs is offered again");
assert.match(outdated.posts.at(-1).detail, /^The session host on passe-linux is outdated.*\nno confirmed exit$/);

const vanished = rig({ state: "current" }, []);
await vanished.retry();
assert.deepEqual(vanished.posts.map(one => [one.id, one.gone]), [["retry-wake:r", true]], "a press on a card with nothing left to retry removes it");
assert.equal(vanished.wakesReported.size, 0);
assert.equal(vanished.refreshes(), 1);

assert.equal(machineOfPane("session-host/local/run"), undefined);
console.log("ok   every press of Retry on a failed wake changes the card");
