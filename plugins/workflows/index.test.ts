import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ActivityUpdate } from "../../src/activity.ts";
import type { Run } from "./workflow-run.ts";
import { workflowHost } from "../../src/workflow-host.ts";
import { workflowsApi } from "../../src/workflow-services.ts";
import { seedModels } from "../../src/fixture-models.ts";
import type { PluginCliApi } from "../../src/plugins.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-workflows-plugin-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { cli, phaseArgs, workflows } = await import("./index.ts");
const { listInstalledPlugins } = await import("../../src/plugin-install.ts");
const { cliCommandIn, loadPlugins, pluginsDir, workflowsIn } = await import("../../src/plugins.ts");

workflows.bind(workflowHost());
seedModels(join(home, "task"));

{
  const dir = pluginsDir();
  const installed = join(dir, "workflows");
  mkdirSync(installed, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
  cpSync(dirname(fileURLToPath(import.meta.url)), installed, { recursive: true, filter: path => !path.endsWith(".test.ts") });
  const loaded = await loadPlugins();
  assert.deepEqual(loaded.problems, []);
  const runner = workflowsIn(loaded);
  assert.equal(runner?.plugin.name, "workflows", "the installed plugin provides workflows");
  assert.ok(runner);
  runner.workflows.bind(workflowHost());
  const api = workflowsApi();
  assert.deepEqual(runner.workflows.inventory([]), { workflows: [] });
  assert.deepEqual(await runner.workflows.tick({ sessions: [], current: () => true, sessionsReadAt: Infinity }, api), []);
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
  const posted: ActivityUpdate[] = [];
  const calls: string[] = [];
  const api = workflowsApi({
    post: update => { posted.push(update); },
    resume: async (round, record) => { calls.push(`resume ${round} ${record}`); return { ok: true }; },
  });
  const blocked = (id: string) => {
    const round = join(home, id);
    mkdirSync(round);
    return { version: 1, id, round, log: round, name: id, index: 0, phases: [], completed: [], status: "blocked" } as Run;
  };
  const failed = blocked("one");
  const exited = blocked("two");
  const target = "rec-a";
  failed.pending = {
    id: "attempt", index: 0, cwd: home, target, prompt: "working", started: 1,
    source: { agent: "claude", sessionId: "source", pid: 1, cwd: home, address: "source-pane" },
  };
  const first = `workflow:${failed.round}`;
  const second = `workflow:${exited.round}`;
  const input = { runs: [failed, exited], launches: [], first: new Map(), resumable: { two: "rec-c" } };
  workflows.activity(input, api);
  assert.equal(workflows.act("other", false, target, api), false);
  assert.equal(workflows.act(first, true, target, api), true);
  assert.equal(posted.length, 0);
  assert.equal(workflows.act(first, false, target, api), true);
  assert.equal(posted.at(-1)?.title, "Retry failed");
  assert.equal(posted.at(-1)?.error, `workflow-retry:${failed.round}`);
  const retry = workflows.retry;
  try {
    workflows.retry = () => ({ ok: true, note: "retried" });
    workflows.act(first, false, target, api);
    assert.equal(posted.at(-1)?.title, "Workflow retried");
    assert.equal(workflows.act(first, false, target, api), false);
  } finally { workflows.retry = retry; }
  workflows.act(second, false, "rec-c", api);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(posted.slice(-2).map(update => update.title), ["Resuming workflow", "Workflow resumed"]);
  assert.ok(calls.includes(`resume ${exited.round} rec-c`));
  workflows.activity(input, api);
  assert.equal(workflows.dismiss(first, api), true);
  assert.equal(workflows.dismiss("other", api), false);
  workflows.reset?.();
  assert.equal(workflows.dismiss(first, api), false);
  assert.equal(workflows.activity(input, api).some(update => update.id === first), false);
}

{
  const api = workflowsApi();
  workflows.list(api);
  const body = workflows.settings.blank(api);
  assert.ok(workflows.settings.save("review", body, api).ok);
  assert.deepEqual(workflows.list(api).map(entry => entry.name), ["review"]);
  const start = workflows.start("review", api);
  const round = join(home, "task", "tasks", "review");
  start.create(round, join(round, "log"));
  assert.ok(workflows.starting(round, api));
  assert.equal(workflows.starting(join(home, "plain"), api), undefined);
  assert.equal(workflows.firstLaunch(round, api)?.log, join(round, "log"));
  assert.equal(workflows.firstLaunch(join(home, "plain"), api), undefined);
}
