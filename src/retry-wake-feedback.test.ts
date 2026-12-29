import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { machineOfPane } from "./guest-host-check.ts";
import { refusedRetry } from "./wake-launch.ts";

const main = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const names = ["retryWake", "outdatedHost", "updateHostAndRetry"];
const bodies: string[] = [];
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? "")) bodies.push(node.getText(main));
  ts.forEachChild(node, visit);
}
visit(main);
assert.equal(bodies.length, names.length, "exercise the actual functions");
const js = ts.transpileModule(bodies.join("\n") + "\n({ retryWake, updateHostAndRetry })", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const wake = { record: "r", pane: "session-host/machine/passe-linux/run", key: "k", worktree: "tree", detail: "lost" };

type Updated = { ok: true } | { ok: false; why: string };

function rig(support: unknown, failedWakes = [wake], update: () => Promise<Updated> = async () => ({ ok: true })) {
  const posts: any[] = [];
  let refreshes = 0;
  const wakesReported = new Set(["r"]);
  const updates: string[] = [];
  let hostUpdated = false;
  const { retryWake, updateHostAndRetry } = runInNewContext(js, {
    line: { failedWakes }, wakesReported, wakingKeys: new Set(), refusedRetries: new Map(),
    lifecycle: { retryWake: async () => hostUpdated ? { ok: true, note: "tree is waking." } : { ok: false, why: "no confirmed exit" } },
    sessionHostAdapter: () => ({ hostSupport: async () => support }),
    updateGuestHost: async (machine: string) => {
      updates.push(machine);
      const done = await update();
      hostUpdated = done.ok;
      return done;
    },
    post: (update: unknown) => posts.push(update), refresh: () => { refreshes++; },
    machineOfPane, refusedRetry,
  });
  return { posts, wakesReported, updates, retry: () => retryWake("r") as Promise<void>, updateAndRetry: () => updateHostAndRetry("r") as Promise<void>, refreshes: () => refreshes };
}

const current = rig({ state: "current" });
await current.retry();
await current.retry();
assert.deepEqual(current.posts.map(one => one.title), ["Retrying wake", "Retry did not wake it", "Retrying wake", "Retry did not wake it (2 tries)"], "a second refusal does not look like the first");
assert.equal(current.posts.at(-1).detail, "no confirmed exit");
assert.equal(current.posts.at(-1).secondaryAction, undefined, "a current host needs no update");

const outdated = rig({ state: "outdated", why: "cannot settle ended workers" });
await outdated.retry();
assert.deepEqual(outdated.posts.map(one => [one.id, one.action]), [["retry-wake:r", undefined], ["retry-wake:r", "Retry"]]);
assert.equal(outdated.posts.at(-1).secondaryAction, "Update host and retry", "the wake card itself offers the update that Retry needs");
assert.match(outdated.posts.at(-1).detail, /^The session host on passe-linux is outdated.*\nno confirmed exit$/);

outdated.posts.length = 0;
await outdated.updateAndRetry();
assert.deepEqual(outdated.updates, ["passe-linux"]);
assert.deepEqual(outdated.posts.map(one => [one.id, one.state, one.title]), [
  ["retry-wake:r", "running", "Updating passe-session-host on passe-linux"],
  ["retry-wake:r", "running", "Retrying wake"],
  ["retry-wake:r", "success", "Waking"],
], "one press updates the host and then retries");

const stuck = rig({ state: "outdated", why: "cannot settle ended workers" }, [wake], async () => ({ ok: false, why: "npm ci failed" }));
await stuck.updateAndRetry();
assert.deepEqual(stuck.posts.map(one => one.state), ["running", "attention"], "a failed update does not retry");
assert.match(stuck.posts.at(-1).detail, /The update failed: npm ci failed$/);
assert.equal(stuck.posts.at(-1).secondaryAction, "Update host and retry");

const broken = rig({ state: "outdated", why: "cannot settle ended workers" }, [wake], async () => { throw new Error("no runner"); });
await broken.updateAndRetry();
assert.match(broken.posts.at(-1).detail, /The update failed: .*no runner$/);

const vanished = rig({ state: "current" }, []);
await vanished.retry();
assert.deepEqual(vanished.posts.map(one => [one.id, one.gone]), [["retry-wake:r", true]], "a press on a card with nothing left to retry removes it");
assert.equal(vanished.wakesReported.size, 0);
assert.equal(vanished.refreshes(), 1);

assert.equal(machineOfPane("session-host/local/run"), undefined);
console.log("ok   every press of Retry on a failed wake changes the card");
