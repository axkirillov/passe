import "./fixture-session-home.ts";
import "./fixture-workflow-host.ts";
import { fixtureCatalog } from "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify } from "yaml";
import { bug as bugSeed, feature as seed, plantWorkflows } from "./fixture-workflows.ts";
import { configureModels } from "./models.ts";
import { blank, entries, fileOf, find, flags, list, parse, rename, save, snapshot, text } from "../plugins/workflows/workflow.ts";

const home = mkdtempSync(join(tmpdir(), "passe-workflow-"));
const parsed = parse(seed);
assert.ok("phases" in parsed);
const phases = parsed.phases;
try {
  assert.deepEqual(phases.map((p) => p.name), ["research", "architect", "refactor", "implement", "review", "pr", "deploy", "cleanup", "finalize"]);
  assert.deepEqual(phases.map((p) => [p.agent, p.model, p.effort]), [
    ["claude", "opus", "medium"], ["astra", "openai-codex/gpt-6.2-astra", "high"],
    ["claude", "opus", "medium"], ["claude", "opus", "medium"], ["astra", "openai-codex/gpt-6.2-astra", "high"],
    ["claude", "opus", "medium"], ["claude", "opus", "medium"], ["astra", "openai-codex/gpt-6.2-astra", "high"], ["claude", "opus", "medium"],
  ]);
  assert.match(phases[2].instruction, /structure only, never behaviour/);
  const bug = parse(bugSeed);
  assert.ok("phases" in bug);
  assert.deepEqual(bug.phases.map((p) => p.name), ["research", "architect", "implement", "review", "pr", "deploy", "cleanup", "finalize"]);
  assert.match(bug.phases[0].instruction, /Reproduce the bug/);
  for (const flow of [phases, bug.phases]) {
    assert.match(flow[0].instruction, /^First run jira-move <key> in-progress/, "the agent moves the ticket to In Progress, not passe");
    assert.equal(flow.at(-2)!.name, "cleanup", "finalize comes after cleanup");
    assert.deepEqual([flow.at(-1)!.agent, flow.at(-1)!.model, flow.at(-1)!.effort], ["claude", "opus", "medium"]);
    assert.match(flow.at(-1)!.instruction, /jira-move <key> done/, "the agent moves the ticket to Done, not passe");
  }
  assert.match(bug.phases[1].instruction, /docs\/failure_patterns\.md/);
  assert.match(bug.phases[1].instruction, /add a new pattern when the bug fits none/);
  assert.match(bug.phases[2].instruction, /changing the existing\s+architecture/);
  assert.deepEqual(flags(phases[0]), ["--model", "opus", "--effort", "medium"]);
  assert.deepEqual(flags(phases[1]), ["--model", "openai-codex/gpt-6.2-astra", "--thinking", "high"]);
  assert.match(phases[4].instruction, /do not run tests and do not fix/);
  assert.match(phases[5].instruction, /resolve every thread/);
  assert.match(phases[5].instruction, /pi review posts findings/);
  assert.match(phases[6].instruction, /authorized scope/);
  assert.match(phases[6].instruction, /human-run actions/);
  assert.equal("phases" in parse("# comment\n" + seed), true);
  assert.equal("phases" in parse(stringify({ phases })), true);
  assert.ok("settings" in parsed && "settings" in bug);
  assert.deepEqual(Object.keys(parsed.settings).sort(), ["keepsHistory", "requires", "suggestWhen"]);
  assert.equal(parsed.settings.keepsHistory, true);
  assert.equal(parsed.settings.requires!.match, parsed.settings.suggestWhen!.match);
  assert.deepEqual(Object.keys(bug.settings).sort(), ["keepsHistory", "requires"]);
  assert.doesNotMatch(phases.at(-1)!.instruction, /passe (task )?done/, "the last phase is confirmed by passe phase done, not passe task done");
  assert.doesNotMatch(bug.phases.at(-1)!.instruction, /passe (task )?done/);
  const bare = parse(stringify({ phases }));
  assert.ok("settings" in bare);
  assert.deepEqual(bare.settings, { keepsHistory: false }, "a flag left out is false, and a condition left out is absent");
  const slackLike = parse(stringify({ keepsHistory: true, phases }));
  assert.ok("settings" in slackLike);
  assert.deepEqual(slackLike.settings, { keepsHistory: true });
  const notBoolean = parse(stringify({ keepsHistory: "yes", phases }));
  assert.ok("why" in notBoolean && /keepsHistory must be true or false/.test(notBoolean.why));
  const retired = parse(stringify({ movesTicket: true, phases }));
  assert.ok("why" in retired && /unknown workflow key: movesTicket/.test(retired.why), "passe no longer moves tickets, so movesTicket is gone");
  const stray = parse(stringify({ keepHistory: true, phases }));
  assert.ok("why" in stray && /unknown workflow key: keepHistory/.test(stray.why));
  const conditioned = parse(stringify({ suggestWhen: { match: "x", command: "y {match}", output: "z" }, requires: { match: "x" }, phases }));
  assert.ok("settings" in conditioned);
  assert.deepEqual(conditioned.settings, { keepsHistory: false, suggestWhen: { match: "x", command: "y {match}", output: "z" }, requires: { match: "x" } });
  const badCondition = parse(stringify({ requires: { match: "x", type: "Bug" }, phases }));
  assert.ok("why" in badCondition && /line \d+: requires unknown condition key: type/.test(badCondition.why));
  const ticketFlag = parse(stringify({ requiresTicket: true, phases }));
  assert.ok("why" in ticketFlag && /unknown workflow key: requiresTicket/.test(ticketFlag.why), "requiresTicket is replaced by requires");
  const storedFlag = parse(stringify({ requiresTicket: true, keepsHistory: true, phases }), true);
  assert.ok("settings" in storedFlag && storedFlag.settings.keepsHistory, "a stored snapshot of a running task still reads with requiresTicket");
  console.log("ok   keepsHistory is a true or false setting; suggestWhen and requires are conditions");
  for (const key of ["name", "agent", "model", "effort", "instruction"]) {
    const p = { ...phases[0] } as Record<string, unknown>;
    delete p[key];
    const result = parse(stringify({ phases: [p] }));
    assert.ok("why" in result && result.why.includes(key) && result.why.includes("line"));
  }
  const invalid: unknown[] = [null, [], {}, { phases: [] }, { phases, extra: true },
    { phases: [phases[0], phases[0]] }, { phases: [null] }];
  for (const changes of [
    { name: "../x" }, { name: 42 }, { instruction: " " }, { agent: "other" }, { effort: "automatic" },
    { effort: null }, { model: "--danger" }, { model: "model;cmd" }, { model: "x\ny" },
    { agent: "astra", model: "bare" }, { agent: "pi", model: "bare" },
    { agent: "claude", model: "provider/model" }, { unknown: true },
  ]) invalid.push({ phases: [{ ...phases[0], ...changes }] });
  for (const value of invalid) assert.ok("why" in parse(stringify(value)), JSON.stringify(value));
  assert.ok("phases" in parse(stringify({ phases: [{ ...phases[1], model: "other/model" }] })));
  assert.ok("why" in parse(seed.replace("    model: opus", "    model: opus\n    model: sonnet")));
  assert.ok("why" in parse("phases: ["));
  assert.ok("why" in parse("phases: !unknown []"));
  assert.ok("why" in parse("phases:\n  - &x {name: research, agent: claude, model: opus, effort: high, instruction: test}\n  - *x"));
  const literal = parse(stringify({ phases: [{ ...phases[0], instruction: "first line\nsecond: line\nquoted 'text'" }] }));
  assert.ok("phases" in literal);
  assert.equal(literal.phases[0].instruction, "first line\nsecond: line\nquoted 'text'");

  configureModels({ ...fixtureCatalog, aliases: { nerd: { model: "sol", effort: "xhigh" } } });
  const aliased = {
    phases: [{ name: "review", alias: "nerd", instruction: "Check it." }],
  };
  const resolved = parse(stringify(aliased));
  assert.ok("phases" in resolved && resolved.usesAliases);
  assert.deepEqual(flags(resolved.phases[0]), ["--model", "openai-codex/gpt-6.2-sol", "--thinking", "xhigh"]);
  for (const key of ["agent", "model", "effort"]) {
    const mixed = parse(stringify({ phases: [{ ...aliased.phases[0], [key]: null }] }));
    assert.ok("why" in mixed && /line \d+: use alias or agent, model and effort/.test(mixed.why));
  }
  for (const alias of ["", null, 42, ["nerd"]]) {
    const bad = parse(stringify({ phases: [{ ...aliased.phases[0], alias }] }));
    assert.ok("why" in bad && /line \d+: alias must be a model alias name/.test(bad.why));
  }
  configureModels(fixtureCatalog);
  const unknownAlias = parse(stringify(aliased));
  assert.ok("why" in unknownAlias && /line \d+: unknown model alias "nerd"/.test(unknownAlias.why));

  assert.deepEqual(entries(home), []);
  assert.deepEqual(readdirSync(home), []);
  assert.ok("phases" in parse(blank()));
  plantWorkflows(home);
  const original = snapshot("feature", home);
  assert.equal(original.text, seed);
  assert.deepEqual(original.phases, phases);
  assert.equal(save("feature", "bad: yaml", home).ok, false);
  assert.equal(readFileSync(original.file, "utf8"), seed);
  const edited = seed.replace("Investigate the task", "Read the task");
  assert.equal(save("feature", edited.trimEnd(), home).ok, true);
  assert.equal(readFileSync(original.file, "utf8"), edited);
  assert.equal(original.text, seed);
  assert.equal(readFileSync(original.file, "utf8"), edited);
  assert.equal(save("../escape", seed, home).ok, false);
  assert.ok("why" in text("../escape", home));
  assert.equal(find("missing", home), undefined);
  assert.equal(save("new-workflow", seed, home).ok, true);
  assert.deepEqual(rename("new-workflow", "Feature", home), { ok: false, why: "there is already a workflow called feature." });
  assert.equal(rename("new-workflow", "../escape", home).ok, false);
  assert.equal(rename("../escape", "fine", home).ok, false);
  assert.deepEqual(rename("new-workflow", "renamed", home), { ok: true, file: join(home, "renamed.yaml") });
  assert.equal(readFileSync(join(home, "renamed.yaml"), "utf8"), seed);
  assert.equal(find("new-workflow", home), undefined);
  assert.deepEqual(rename("renamed", "Renamed", home), { ok: true, file: join(home, "Renamed.yaml") });
  assert.ok(readdirSync(home).includes("Renamed.yaml"));
  assert.deepEqual(rename("never-saved", "still-unsaved", home), { ok: true, file: join(home, "still-unsaved.yaml") });
  assert.equal(readdirSync(home).some((f) => f.startsWith("still-unsaved")), false);
  writeFileSync(join(home, "short.yml"), seed);
  assert.equal(fileOf("short", home), join(home, "short.yml"));
  assert.equal(fileOf("../escape", home), undefined);
  assert.deepEqual(rename("short", "kept-ending", home), { ok: true, file: join(home, "kept-ending.yml") });
  rmSync(join(home, "kept-ending.yml"));
  rmSync(join(home, "Renamed.yaml"));
  writeFileSync(join(home, "broken.yml"), "phases: []\n");
  assert.ok(entries(home).find((e) => e.name === "broken")?.why);
  assert.equal(list(home).some((e) => e.name === "broken"), false);
  writeFileSync(join(home, "feature.yml"), seed);
  assert.ok(entries(home).filter((e) => e.name === "feature").every((e) => e.why));
  assert.throws(() => snapshot("feature", home), /duplicate/);
  assert.ok(readdirSync(home).every((f) => !f.endsWith(".tmp")));
  const missing = join(home, "absent");
  assert.deepEqual(list(missing), []);
  assert.equal(existsSync(missing), false);
  mkdirSync(join(home, "directory.yaml"));
  assert.ok(entries(home).find((e) => e.name === "directory")?.why);
} finally { rmSync(home, { recursive: true, force: true }); }
console.log("workflow schema, six-phase goals, launch settings, YAML, snapshots, atomic saves and renames passed");
