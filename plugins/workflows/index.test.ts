import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ActivityUpdate } from "../../src/activity.ts";
import type { Block } from "../../src/blocked-workflows.ts";
import type { PluginCliApi } from "../../src/plugins.ts";
import type { WorkflowEngine, WorkflowsApi, WorkflowActivity } from "../../src/workflows-api.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-workflows-plugin-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { cli, phaseArgs, workflows } = await import("./index.ts");
const { listInstalledPlugins } = await import("../../src/plugin-install.ts");
const { cliCommandIn, loadPlugins, pluginsDir, workflowsIn } = await import("../../src/plugins.ts");

function fakeEngine(blocks: Record<string, Block>, retried: { ok: boolean }) {
  const calls: string[] = [];
  const engine = {
    entries: () => [{ name: "review", file: "/w/review.yaml", phases: [] }],
    start: (name: string) => ({ name, first: { agent: "claude" }, requiresText: false, admits: async () => undefined, create: () => {} }),
    starting: (round: string) => round === "/r/run" ? { routed: () => {}, failed: () => {} } : undefined,
    firstLaunch: (round: string) => round === "/r/run" ? { log: "/l" } : undefined,
    activityUpdates: (_input: WorkflowActivity, reported: Map<string, Block>) => {
      for (const [id, block] of Object.entries(blocks)) reported.set(id, block);
      return [];
    },
    dismiss: (block: Block) => { calls.push(`dismiss ${block.round}`); },
    retry: (round: string, target?: string) => {
      calls.push(`retry ${round} ${target}`);
      return retried.ok ? { ok: true as const, note: "retried" } : { ok: false as const, why: "still stuck" };
    },
  } as unknown as WorkflowEngine;
  const posted: ActivityUpdate[] = [];
  const api: WorkflowsApi = {
    taskHome: home,
    engine,
    shown: path => `~${path}`,
    post: update => { posted.push(update); },
    refresh: () => { calls.push("refresh"); },
    resume: async (round, record) => {
      calls.push(`resume ${round} ${record}`);
      return { ok: true };
    },
  };
  return { api, calls, posted };
}

{
  const dir = pluginsDir();
  const installed = join(dir, "workflows");
  mkdirSync(installed, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  cpSync(join(dirname(fileURLToPath(import.meta.url)), "index.ts"), join(installed, "index.ts"));
  const loaded = await loadPlugins();
  assert.deepEqual(loaded.problems, []);
  const runner = workflowsIn(loaded);
  assert.equal(runner?.plugin.name, "workflows", "the installed plugin provides workflows");
  assert.equal(cliCommandIn(loaded, "phase").ok, true);
  assert.equal(cliCommandIn(loaded, "workflow").ok, true);
  const listed = await listInstalledPlugins();
  assert.match(listed.plugins.find(p => p.name === "workflows")?.provides.join(", ") ?? "", /cli \(passe phase\), cli \(passe workflow\).*workflows/);
  console.log("ok   installed on its own, the plugin provides workflows and both commands");
}

{
  assert.deepEqual(cli.map(command => command.name), ["phase", "workflow"]);
  assert.deepEqual(phaseArgs(["done", "--message", "m.md"]), { file: "m.md" });
  assert.deepEqual(phaseArgs(["done", "--message=m.md", "--next", "build"]), { file: "m.md", next: "build" });
  assert.deepEqual(phaseArgs(["done", "--next=build", "--message", "m.md"]), { file: "m.md", next: "build" });
  assert.throws(() => phaseArgs(["over", "--message", "m.md"]), /usage: passe phase done/);
  assert.throws(() => phaseArgs(["done"]), /usage: passe phase done/);
  assert.throws(() => phaseArgs(["done", "--message", "m.md", "--next"]), /usage: passe phase done/);
  assert.throws(() => phaseArgs(["done", "--message", "m.md", "--next", "--x"]), /usage: passe phase done/);
  console.log("ok   passe phase done reads --message and --next as the core did");
}

{
  const note = join(home, "note.md");
  writeFileSync(note, "Built it.\n");
  const ended: string[] = [];
  const passe = {
    taskHome: home,
    caller: () => { throw new Error("unused"); },
    ask: async () => 7,
    workflows: {
      endPhase: async (message: string, next?: string) => {
        ended.push(`${message.trim()} ${next}`);
        return next === "last" ? { ok: true as const, note: "", final: true } : { ok: true as const, note: "next phase started", final: false };
      },
      retryTask: async (id: string) => id === "t1" ? { ok: true as const, note: "retried t1" } : { ok: false as const, why: `no task ${id}` },
    },
  } as unknown as PluginCliApi;
  const [phase, workflow] = cli;
  assert.equal(await phase!.run(["done", "--message", note], passe), 0);
  assert.equal(await phase!.run(["done", "--message", note, "--next", "last"], passe), 7, "the final phase asks the user to end the task");
  assert.deepEqual(ended, ["Built it. undefined", "Built it. last"]);
  writeFileSync(note, "  \n");
  await assert.rejects(async () => phase!.run(["done", "--message", note], passe), /is empty/);
  assert.equal(await workflow!.run(["retry", "t1"], passe), 0);
  await assert.rejects(async () => workflow!.run(["retry", "t2"], passe), /no task t2/);
  await assert.rejects(async () => workflow!.run(["retry"], passe), /usage: passe workflow retry/);
  const old = { ...passe, workflows: undefined } as PluginCliApi;
  await assert.rejects(async () => workflow!.run(["retry", "t1"], old), /update passe/);
  console.log("ok   the commands go through the workflow commands passe hands them");
}

{
  const block = { round: "/r/1", target: "rec-a", retry: true, detail: "it stopped" } satisfies Block;
  const resumable = { round: "/r/2", target: "rec-b", resume: "rec-c", retry: false, detail: "it slept" } satisfies Block;
  const retried = { ok: false };
  const { api, calls, posted } = fakeEngine({ "blocked:1": block, "blocked:2": resumable }, retried);
  workflows.activity({ runs: [], launches: [], first: new Map() }, api);
  assert.equal(workflows.act("other", false, "rec-a", api), false, "an id the plugin did not report is passe's");
  assert.equal(workflows.act("blocked:1", true, "rec-a", api), true, "the secondary button is taken and ignored");
  assert.equal(calls.length, 0);
  assert.equal(workflows.act("blocked:1", false, "rec-a", api), true);
  assert.equal(posted.at(-1)?.title, "Retry failed");
  assert.equal(posted.at(-1)?.error, "workflow-retry:/r/1");
  retried.ok = true;
  workflows.act("blocked:1", false, "rec-a", api);
  assert.equal(posted.at(-1)?.title, "Workflow retried");
  assert.equal(workflows.act("blocked:1", false, "rec-a", api), false, "a retried block is no longer the plugin's");
  workflows.act("blocked:2", false, "rec-c", api);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(posted.slice(-2).map(update => update.title), ["Resuming workflow", "Workflow resumed"]);
  assert.ok(calls.includes("resume /r/2 rec-c"));
  workflows.activity({ runs: [], launches: [], first: new Map() }, api);
  assert.equal(workflows.dismiss("blocked:1", api), true);
  assert.ok(calls.includes("dismiss /r/1"));
  assert.equal(workflows.dismiss("other", api), false);
  workflows.reset?.();
  assert.equal(workflows.dismiss("blocked:1", api), false, "reset forgets what was reported");
  console.log("ok   Retry, Resume and dismiss act only on the blocked runs the plugin reported");
}

{
  const { api } = fakeEngine({}, { ok: true });
  assert.deepEqual(workflows.list(api).map(entry => entry.name), ["review"]);
  assert.equal(workflows.settings.says, "New tasks use the saved workflow.");
  console.log("ok   the list and the settings come from the engine");
}

{
  const { api } = fakeEngine({}, { ok: true });
  assert.equal(workflows.start("review", api).name, "review");
  assert.ok(workflows.starting("/r/run", api));
  assert.equal(workflows.starting("/r/plain", api), undefined);
  assert.equal(workflows.firstLaunch("/r/run", api)?.log, "/l");
  assert.equal(workflows.firstLaunch("/r/plain", api), undefined);
  console.log("ok   task start and the first launch come from the engine");
}
