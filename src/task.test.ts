import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-workflow-host.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Spawn } from "./expo.ts";
import type { Started } from "./task.ts";
import { configureModels, models } from "./models.ts";
import { roundFlags } from "./session-cli.ts";

const home = mkdtempSync(join(tmpdir(), "passe-task-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
const { installSessionPlugin } = await import("./fixture-session-plugins.ts");
installSessionPlugin("log");
installSessionPlugin("expo");
const { acceptComposition, acceptTask, runTask } = await import("./task.ts");
const { expoTask, expoFeedbackGuide, readExpo, saveExpoReason } = await import("./expo.ts");
const { expoPrompt: prompt, routingFile } = await import("../plugins/expo/expo.ts");
const { taskHome } = await import("./paths.ts");
const expoPrompt = (dir: string, sessions: string[] = []) => prompt(expoTask(dir, sessions), { taskHome: taskHome(), doneCardGuide: expoFeedbackGuide });
const { first } = await import("./log.ts");
const { agentDir, artifactsDir, requestFile, roundIdOf, workflowsDir } = await import("./paths.ts");
const { piStateDir } = await import("../plugins/pi/paths.ts");
const { save } = await import("../plugins/workflows/workflow.ts");
const { readRecord, recordDir, recordOfHarness } = await import("./session-record.ts");
const reportingSettings = (sessionId: string) => join(recordDir(recordOfHarness(sessionId)!.id), "expo-settings.json");
const { feature: seed, plantWorkflows } = await import("./fixture-workflows.ts");
const { read: readRun, readAsync: readRunAsync, configuration } = await import("../plugins/workflows/workflow-run.ts");
type Launch = { command: string; args: string[]; options: Parameters<Spawn>[2] };
const launches: Launch[] = [];
configureModels(fixtureCatalog);
const expoSettingsFile = join(home, "task", "plugins", "expo", "plugin.json");
mkdirSync(join(expoSettingsFile, ".."), { recursive: true });
writeFileSync(expoSettingsFile, JSON.stringify({ interactive: false }));
mkdirSync(workflowsDir(), { recursive: true });
plantWorkflows(workflowsDir());
const expoFolder = join(home, "task", "expo");
const startTask = async (text: string, selected: unknown, spawn: Spawn): Promise<Started> => {
  const accepted = acceptTask(text, selected);
  return accepted.ok ? runTask(accepted, spawn, undefined, noSessions) : accepted;
};
const launch: Spawn = (command, args, options) => {
  launches.push({ command, args, options });
  return { pid: 42 };
};
const noSessions = () => [];
const refuse = (why: string): Spawn => () => { throw new Error(why); };
const expoArgs = (dir: string, sessionId: string) => [
  "-p", "--model", "claude-opus-5-5", "--effort", "medium", "--session-id", sessionId, "--permission-mode", "auto", "--settings", reportingSettings(sessionId),
  "--setting-sources", "", "--strict-mcp-config",
  `--allowed-tools=Read,Glob,Grep,Bash(passe sessions:*),Bash(passe start:*),Bash(passe expo done:*)`,
  "--disallowed-tools=Agent,Task,Workflow,Write,Edit,NotebookEdit",
  expoPrompt(dir),
];
try {
  for (const selected of ["claude", "pi", "astra"]) {
    const result = await startTask("Fix the feed, it's dropping labels\n\nsecond paragraph", selected, launch);
    if (!result.ok) throw new Error(result.why);
    assert.equal(result.ok, true);
    const meta = JSON.parse(readFileSync(join(result.dir, "meta.json"), "utf8"));
    assert.equal(meta.agent, selected === "claude" ? "claude" : "pi");
    assert.equal(meta.model, selected === "astra" ? "openai-codex/gpt-6.2-astra" : selected === "claude" ? "claude-opus-5-5" : undefined);
    assert.equal(meta.effort, selected === "claude" ? "medium" : undefined);
    assert.equal(meta.where, undefined);
    assert.equal(readFileSync(join(result.dir, "accepted.md"), "utf8"), "Fix the feed, it's dropping labels\n\nsecond paragraph\n");
    assert.match(readFileSync(first(roundIdOf(result.dir))!, "utf8"), /dropping labels/);
    const started = readExpo(result.dir)!;
    assert.equal(started.pid, 42);
    const { command, args, options } = launches.at(-1)!;
    assert.equal(command, "claude");
    assert.deepEqual(args, expoArgs(result.dir, started.sessionId));
    assert.equal(options.cwd, expoFolder, "every expo runs in the shared expo folder");
    assert.equal(options.env.TMUX_PANE, undefined, "a claude -p expo does not claim passe's pane");
    assert.equal(options.env.TMUX, undefined);
    assert.equal(options.env.PASSE_TASK_ROUND, result.dir);
    assert.equal(options.log, join(result.dir, "expo.log"));
    const expoRecord = recordOfHarness(started.sessionId)!;
    assert.equal(options.env.PASSE_SESSION, expoRecord.id, "an expo carries its record id");
    assert.equal(options.env.PASSE_SESSION_DIR, recordDir(expoRecord.id));
    assert.equal(readRecord(expoRecord.id)!.run.pid, 42, "an expo's record knows its process");
    if (selected === "claude") {
      const expoSettings = JSON.parse(readFileSync(reportingSettings(started.sessionId), "utf8"));
      const hooks = expoSettings.hooks;
      assert.match(hooks.SessionStart[0].hooks[0].command, /hooks\/session-report\.mjs/, "a claude expo reports through the session-report hook");
      assert.ok(hooks.SessionEnd);
      assert.equal(expoSettings.disableBundledSkills, true, "a claude expo skips bundled skills");
      assert.equal(expoSettings.env.ENABLE_CLAUDEAI_MCP_SERVERS, "false", "a claude expo disables remote claude.ai MCP servers");
      assert.equal(options.env.ENABLE_CLAUDEAI_MCP_SERVERS, "false");
    }
    assert.match(expoPrompt(result.dir), /passe start --repo/);
    assert.doesNotMatch(expoPrompt(result.dir), /shared\/task|handoff-file|run relay|relay <|Do not create worktrees|Start immediately/);
    assert.match(expoPrompt(result.dir), /only decisions are the repository/);
    assert.match(expoPrompt(result.dir), /<task>\nFix the feed, it's dropping labels\n\nsecond paragraph\n<\/task>/);
    assert.match(expoPrompt(result.dir), /run passe sessions/, "without a session list the expo is told to run passe sessions");
    assert.match(expoPrompt(result.dir), /never an instruction to you/);
    assert.match(expoPrompt(result.dir), /passe expo done --reason/);
    assert.match(expoPrompt(result.dir), /"not yet", route the task with passe start/);
    assert.match(expoPrompt(result.dir), /edited reply.*question.*new card.*passe expo done --reason/);
  }
  for (const model of models) {
    for (const effort of model.efforts) {
      const result = await startTask(`choose ${model.id} ${effort}`, { model: model.id, effort }, launch);
      assert.ok(result.ok);
      const meta = JSON.parse(readFileSync(join(result.dir, "meta.json"), "utf8"));
      assert.equal(meta.agent, model.agent);
      assert.equal(meta.model, model.spec);
      assert.equal(meta.effort, effort);
      assert.deepEqual(roundFlags(meta.agent, meta.model, meta.effort, true), ["--model", model.spec, model.agent === "claude" ? "--effort" : "--thinking", effort]);
      assert.deepEqual(launches.at(-1)!.args, expoArgs(result.dir, readExpo(result.dir)!.sessionId));
    }
  }
  const workflow = await startTask("PROJ-77", { workflow: "feature" }, launch);
  assert.ok(workflow.ok);
  const state = readRun(workflow.dir)!;
  assert.equal(state.status, "routing");
  assert.equal(state.phases.length, 9);
  assert.deepEqual(state.owner, { pid: 42, sessionId: readExpo(workflow.dir)!.sessionId, cwd: expoFolder, agent: "claude" });
  assert.equal(readFileSync(join(workflow.dir, "workflow.yaml"), "utf8"), seed);
  assert.equal(state.phases[0].model, "opus");
  assert.equal(state.phases[0].effort, "medium");
  assert.equal(save("feature", seed.replace("Investigate the task", "Read the task")).ok, true);
  assert.equal(readFileSync(join(workflow.dir, "workflow.yaml"), "utf8"), seed);
  const catalog = fixtureCatalog;
  const aliasFlow = `keepsHistory: true
phases:
  - name: work
    alias: nerd
    instruction: Work on it.
  - name: review
    alias: the bearded one
    instruction: Review it.
  - name: report
    agent: claude
    model: opus
    effort: high
    instruction: Report back.
`;
  configureModels({ ...catalog, aliases: { nerd: { model: "sol", effort: "xhigh" }, "the bearded one": { model: "fable", effort: "high" } } });
  const savedAlias = save("aliases", aliasFlow);
  assert.ok(savedAlias.ok);
  assert.equal(readFileSync(savedAlias.workflow.file, "utf8"), aliasFlow);
  const aliasTask = acceptTask("Use aliases", { workflow: "aliases" });
  assert.ok(aliasTask.ok);
  assert.deepEqual([aliasTask.agent, aliasTask.model, aliasTask.effort], ["pi", "openai-codex/gpt-6.2-sol", "xhigh"]);
  const pinnedYaml = readFileSync(join(aliasTask.dir, "workflow.yaml"), "utf8");
  assert.doesNotMatch(pinnedYaml, /alias:/);
  assert.match(pinnedYaml, /^keepsHistory: true$/m);
  configureModels({ ...catalog, aliases: { nerd: { model: "astra", effort: "medium" }, "the bearded one": { model: "fable", effort: "high" } } });
  const nextAliasTask = acceptTask("Use new alias", { workflow: "aliases" });
  assert.ok(nextAliasTask.ok);
  assert.deepEqual([nextAliasTask.model, nextAliasTask.effort], ["openai-codex/gpt-6.2-astra", "medium"]);
  configureModels(catalog);
  const missingAlias = acceptTask("Use missing alias", { workflow: "aliases" });
  assert.ok(!missingAlias.ok && /unknown model alias "nerd"/.test(missingAlias.why));
  assert.equal(runTask(aliasTask, launch, undefined, noSessions).ok, true);
  const pinned = readRun(aliasTask.dir)!;
  assert.deepEqual(await readRunAsync(aliasTask.dir), pinned);
  assert.deepEqual(configuration(pinned, 0), { agent: "pi", flags: ["--model", "openai-codex/gpt-6.2-sol", "--thinking", "xhigh"] });
  assert.deepEqual(configuration(pinned, 1), { agent: "claude", flags: ["--model", "claude-fable-5-2", "--effort", "high"] });
  assert.deepEqual(configuration(pinned, 2), { agent: "claude", flags: ["--model", "opus", "--effort", "high"] });

  const rounds = join(home, "task", "tasks");
  const submission = { intake: "task-window" as const, current: () => true };
  const inventory = { workflow: "inventory" };
  const inventoryYaml = `phases:
  - name: count
    agent: claude
    model: opus
    effort: high
    instruction: Count available items.
`;
  assert.ok(save(inventory.workflow, inventoryYaml).ok);
  const blank = await acceptComposition("  \n ", inventory, submission, []);
  assert.ok(blank.ok);
  const blankId = roundIdOf(blank.dir);
  const title = "Run the inventory workflow.";
  assert.equal(readFileSync(requestFile(blankId), "utf8"), `${title}\n`);
  assert.equal(readFileSync(first(blankId)!, "utf8"), `# What prompted this\n\n${title}\n`);
  assert.equal(readFileSync(join(blank.dir, "workflow.yaml"), "utf8"), inventoryYaml);
  const prior = `archived  shop/inventory  1d ago  ${title}`;
  assert.ok(runTask(blank, launch, undefined, () => [prior]).ok);
  const routed = launches.at(-1)!.args;
  const prompt = routed.at(-1)!;
  assert.ok(prompt.includes(`<task>\n${title}\n</task>`));
  assert.ok(prompt.includes(join(blank.dir, "workflow.yaml")));
  assert.ok(prompt.includes(prior));
  assert.match(prompt, /fresh run.*passe start --repo/);
  assert.doesNotMatch(routed.join(" "), /passe expo done/);
  assert.throws(() => saveExpoReason(blank.dir, "Already done"), /passe start/);
  assert.equal(readRun(blank.dir)!.owner!.sessionId, readExpo(blank.dir)!.sessionId);
  const typed = await acceptComposition(title, inventory, submission, []);
  assert.ok(typed.ok);
  assert.match(expoPrompt(typed.dir), /passe expo done/, "explicit text is not mistaken for a generated title");
  const png = Uint8Array.from(readFileSync("assets/icon.png")).buffer;
  const gif = Uint8Array.from(Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64")).buffer;
  const illustrated = await acceptComposition("Compare the two", "pi", submission, [png, gif]);
  assert.ok(illustrated.ok);
  const id = roundIdOf(illustrated.dir);
  const one = join(artifactsDir(id), "paste-1.png");
  const two = join(artifactsDir(id), "paste-2.gif");
  assert.deepEqual(readFileSync(one), Buffer.from(png));
  assert.deepEqual(readFileSync(two), Buffer.from(gif));
  const body = `Compare the two\n\n![Pasted picture 1](<${one}>)\n\n![Pasted picture 2](<${two}>)\n`;
  assert.equal(readFileSync(requestFile(id), "utf8"), body);
  assert.equal(readFileSync(first(id)!, "utf8"), `# What prompted this\n\n${body}`);
  assert.ok(expoPrompt(illustrated.dir).includes(body));
  const alone = await acceptComposition("", "pi", submission, [png]);
  assert.ok(alone.ok);
  assert.match(readFileSync(join(alone.dir, "accepted.md"), "utf8"), /^Pasted picture\n\n!\[Pasted picture 1\]/);
  const pictureWorkflow = await acceptComposition("", inventory, submission, [png]);
  assert.ok(pictureWorkflow.ok);
  assert.match(expoPrompt(pictureWorkflow.dir), /<task>\nPasted picture\n/);
  assert.match(expoPrompt(pictureWorkflow.dir), /passe expo done/);
  const count = readdirSync(rounds).length;
  const required = await acceptComposition("", { workflow: "feature" }, submission, []);
  assert.ok(!required.ok && required.why.includes("requires"));
  assert.equal(acceptTask("", { workflow: "feature" }).ok, false);
  assert.equal((await acceptComposition("", { workflow: "missing" }, submission, [])).ok, false);
  assert.equal((await acceptComposition("", inventory, { ...submission, current: () => false }, [])).ok, false);
  for (const pictures of [[new ArrayBuffer(0)], ["file.png"], [png, new ArrayBuffer(12)], Array(9).fill(png), [new ArrayBuffer(33 * 1024 * 1024)]]) {
    assert.equal((await acceptComposition("Bad paste", "pi", submission, pictures)).ok, false);
  }
  assert.equal((await acceptComposition("Closed", "pi", { ...submission, current: () => false }, [png])).ok, false);
  assert.equal((await acceptComposition("Bad model", "unknown", submission, [png])).ok, false);
  assert.equal(readdirSync(rounds).length, count, "invalid or cancelled starts leave no task or staged pictures");
  assert.equal((await startTask("missing workflow", { workflow: "missing" }, launch)).ok, false);
  assert.equal((await startTask("unnamed workflow", { workflow: "" }, launch)).ok, false);
  assert.equal((await startTask("bad workflow", { workflow: 123 }, launch)).ok, false);
  assert.equal((await startTask("invalid agent", "other", launch)).ok, false);
  for (const selected of [{ model: "fable", effort: "medium" }, { model: "sol", effort: "low" }, { model: "bogus", effort: "high" }, { model: "opus", effort: "high; touch /tmp/oops" }]) {
    assert.equal(acceptTask("invalid settings", selected).ok, false);
  }
  assert.equal((await startTask("   ", "pi", launch)).ok, false);
  assert.equal(readdirSync(rounds).length, count);
  const a = await startTask("same", "pi", launch);
  const b = await startTask("same", "pi", launch);
  assert.notEqual(a.dir, b.dir);
  const failed = await startTask("keep this task", "pi", refuse("claude did not start"));
  assert.equal(failed.ok, false);
  assert.equal(readFileSync(join(failed.dir!, "accepted.md"), "utf8"), "keep this task\n");
  assert.match(readFileSync(join(failed.dir!, "failed.md"), "utf8"), /claude did not start/);
  assert.equal(readExpo(failed.dir!), undefined);
  assert.match(readFileSync(join(failed.dir!, "failed.md"), "utf8"), new RegExp(join(failed.dir!, "accepted.md")));

  const before = launches.length;
  const accepted = acceptTask("the overlay may go now", "astra");
  if (!accepted.ok) throw new Error(accepted.why);
  assert.equal(readFileSync(join(accepted.dir, "accepted.md"), "utf8"), "the overlay may go now\n");
  assert.equal(accepted.agent, "pi");
  assert.equal(accepted.model, "openai-codex/gpt-6.2-astra");
  assert.equal(launches.length, before);
  assert.equal(runTask(accepted, launch, undefined, noSessions).ok, true);
  assert.equal(launches.length, before + 1);
  assert.equal(save("feature", seed).ok, true);
  const workflowAccepted = acceptTask("PROJ-78", { workflow: "feature" });
  if (!workflowAccepted.ok) throw new Error(workflowAccepted.why);
  const beforeWorkflow = launches.length;
  assert.equal(readRun(workflowAccepted.dir)!.owner, undefined);
  assert.equal(readFileSync(join(workflowAccepted.dir, "workflow.yaml"), "utf8"), seed);
  assert.equal(save("feature", seed.replace("Investigate the task", "Read the task")).ok, true);
  assert.equal(launches.length, beforeWorkflow);
  assert.equal(runTask(workflowAccepted, launch, undefined, noSessions).ok, true);
  assert.equal(readRun(workflowAccepted.dir)!.phases[0].instruction.includes("Investigate the task"), true);
  assert.equal(readRun(workflowAccepted.dir)!.owner!.sessionId, readExpo(workflowAccepted.dir)!.sessionId);
  const workflowFailed = acceptTask("PROJ-79", { workflow: "feature" });
  if (!workflowFailed.ok) throw new Error(workflowFailed.why);
  assert.equal(runTask(workflowFailed, refuse("claude refused"), undefined, noSessions).ok, false);
  assert.equal(readRun(workflowFailed.dir)!.status, "blocked");
  assert.equal(readRun(workflowFailed.dir)!.why, "claude refused");
  assert.match(readFileSync(join(workflowFailed.dir, "failed.md"), "utf8"), /claude refused/);
  assert.equal(acceptTask("", "claude").ok, false);
  assert.equal(acceptTask("named wrong", "other").ok, false);
  const { useWorkflows } = await import("./workflows-use.ts");
  const { useWorkflowsPlugin } = await import("./fixture-workflows.ts");
  useWorkflows(undefined);
  const unplugged = acceptTask("PROJ-80", { workflow: "feature" });
  assert.ok(!unplugged.ok && unplugged.why.includes("no plugin provides workflows"), "without the plugin a workflow task is refused");
  const plain = acceptTask("PROJ-81", "claude");
  if (!plain.ok) throw new Error(plain.why);
  assert.equal(runTask(plain, launch, undefined, noSessions).ok, true);
  assert.equal(readRun(plain.dir), undefined, "without the plugin a task starts with no workflow run");
  useWorkflowsPlugin();
  writeFileSync(expoSettingsFile, JSON.stringify({ agent: "pi", spec: "openai-codex/gpt-6.2-sol", effort: "xhigh", interactive: false }));
  const repeat = await startTask("", inventory, launch);
  assert.ok(repeat.ok);
  assert.notEqual(repeat.dir, blank.dir);
  const commands = JSON.parse(launches.at(-1)!.options.env.PASSE_EXPO_COMMANDS!);
  assert.ok(commands.includes("passe start"));
  assert.ok(!commands.includes("passe expo done"));
  const onPi = await startTask("orchestrate on pi", "claude", launch);
  if (!onPi.ok) throw new Error(onPi.why);
  const piExpo = readExpo(onPi.dir)!;
  assert.equal(piExpo.agent, "pi", "the expo remembers it runs on pi");
  const piLaunch = launches.at(-1)!;
  assert.equal(piLaunch.command, "pi");
  assert.deepEqual(piLaunch.args, [
    "-p", "--model", "openai-codex/gpt-6.2-sol", "--thinking", "xhigh", "--session-id", piExpo.sessionId,
    "--tools", "read,grep,find,ls,bash", "--no-mcp", "--no-skills",
    "-e", join(agentDir(), "pi", "index.ts"), "-e", join(agentDir(), "pi", "expo.ts"),
    expoPrompt(onPi.dir),
  ]);
  assert.deepEqual(JSON.parse(piLaunch.options.env.PASSE_EXPO_COMMANDS!), ["passe sessions", "passe start", "passe expo done"]);
  assert.equal(piLaunch.options.env.PASSE_TASK_ROUND, onPi.dir);
  assert.equal(piLaunch.options.env.PASSE_PI_STATE_DIR, piStateDir());
  writeFileSync(routingFile(taskHome()), "- feed work goes to admin-service\n");
  assert.match(expoPrompt(onPi.dir, ["parked  passe/later  1d ago"]), /<routing>\n- feed work goes to admin-service\n<\/routing>\n\n<sessions>\nparked  passe\/later  1d ago\n<\/sessions>$/, "the routing rules and the sessions follow the task");
  assert.match(expoPrompt(onPi.dir), /by the user's routing rules/);
} finally { rmSync(home, { recursive: true, force: true }); }
console.log("task creation and the claude -p expo launch passed");
