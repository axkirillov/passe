import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bundledIdleCheckPlugin, idleCheckIn, loadPlugins } from "../../src/plugins.ts";
import { idleCheck, settingsFile, settingsOf } from "./index.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-idle-check-")));
const row = { sessionId: "s1", worktree: "tree" };
const phase = { ...row, workflow: { name: "review", phase: "build", status: "running" } };

{
  const nudge = idleCheck.nudge(row, { taskHome: home })!;
  assert.equal(nudge.after, 20_000);
  assert.match(nudge.message, /passe task done --message <file\.md>/);
  const inPhase = idleCheck.nudge(phase, { taskHome: home })!.message;
  assert.match(inPhase, /build phase of the review workflow/);
  assert.match(inPhase, /passe phase done --message <file\.md>/);
  assert.doesNotMatch(inPhase, /\{phase\}|\{workflow\}/);
  assert.match(idleCheck.nudge({ ...phase, workflow: { ...phase.workflow, status: "completed" } }, { taskHome: home })!.message, /passe task done/);
  console.log("ok   without settings the idle check asks after 20 seconds");
}

{
  const file = settingsFile(home);
  mkdirSync(join(home, "plugins", "idle-check"), { recursive: true });
  writeFileSync(file, JSON.stringify({ after: 90, message: "Done yet?", phaseMessage: "{workflow}/{phase} done yet?" }));
  utimesSync(file, 1, 1);
  assert.deepEqual(idleCheck.nudge(row, { taskHome: home }), { after: 90_000, message: "Done yet?" });
  assert.deepEqual(idleCheck.nudge(phase, { taskHome: home }), { after: 90_000, message: "review/build done yet?" });
  writeFileSync(file, JSON.stringify({ enabled: false }));
  utimesSync(file, 2, 2);
  assert.equal(idleCheck.nudge(row, { taskHome: home }), undefined, "enabled false turns the check off");
  console.log("ok   plugin.json sets the wait and the messages, or turns the check off");
}

{
  assert.throws(() => settingsOf({ after: "soon" }), /after/);
  assert.throws(() => settingsOf({ enabled: "no" }), /enabled/);
  assert.throws(() => settingsOf({ message: " " }), /message/);
  assert.throws(() => settingsOf([]), /object/);
  console.log("ok   bad settings are refused with the setting's name");
}

{
  assert.equal(idleCheckIn({ plugins: [], problems: [] })?.plugin, bundledIdleCheckPlugin);
  const dir = join(home, "installed");
  for (const name of ["mine", "theirs"]) {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, "index.ts"), `export const idleCheck = { nudge: () => ({ after: 1, message: "${name}" }) };\n`);
  }
  mkdirSync(join(dir, "idle-check"), { recursive: true });
  writeFileSync(join(dir, "idle-check", "plugin.json"), "{}");
  const both = await loadPlugins(dir);
  assert.equal(idleCheckIn(both), undefined, "two providers turn the check off");
  assert.ok(both.problems.some(problem => /more than one plugin provides idleCheck: mine, theirs/.test(problem)));
  writeFileSync(join(dir, "theirs", "index.ts"), "export const idleCheck = {};\n");
  utimesSync(join(dir, "theirs", "index.ts"), 3, 3);
  const one = await loadPlugins(dir);
  assert.equal(idleCheckIn(one)?.plugin.name, "mine", "an installed plugin replaces the bundled one");
  assert.ok(one.problems.some(problem => /theirs: idleCheck needs a nudge function/.test(problem)));
  console.log("ok   an installed idleCheck replaces the bundled one, and two are a problem");
}
