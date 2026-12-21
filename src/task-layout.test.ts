import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-task-layout-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { settleLayout } = await import("./task-layout.ts");
const { artifactsDir, conversationsDir, logAtDir, logDir, logsDir, requestFile, roundDir, roundIds, taskRounds, workflowDir } = await import("./paths.ts");
const { artifacts } = await import("./task-history.ts");
const { openingMessage } = await import("./handoff-context.ts");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
const { idOf } = await import("./log.ts");

const id = "20261001-105757-routed";
const loose = "passe-some-tree-abc123";

try {
  const round = join(taskRounds(), id);
  mkdirSync(round, { recursive: true });
  writeFileSync(join(round, "accepted.md"), "the user's words\n");
  writeFileSync(join(round, "worktree"), "/somewhere/tree\n");
  writeFileSync(join(round, "workflow-state.json"), JSON.stringify({ id, round, log: join(logsDir(), id) }) + "\n");
  const book = join(logsDir(), id);
  mkdirSync(join(book, ".sessions", "claude"), { recursive: true });
  mkdirSync(join(book, ".workflow", id), { recursive: true });
  mkdirSync(join(book, "data"), { recursive: true });
  writeFileSync(join(book, "SUMMARY.md"), "# routed\n");
  writeFileSync(join(book, ".sessions", "claude", "one.json"), "{}\n");
  mkdirSync(join(logsDir(), loose), { recursive: true });
  writeFileSync(join(logsDir(), loose, "SUMMARY.md"), "# loose\n");
  mkdirSync(join(logsDir(), "at"), { recursive: true });
  writeFileSync(join(logsDir(), "at", "tree"), `${id}\n`);

  assert.deepEqual(settleLayout(), []);
  const { useWorkflowsPlugin } = await import("./fixture-workflows.ts");
  useWorkflowsPlugin();
  const { workflowsInUse } = await import("./workflows-use.ts");
  workflowsInUse()!.workflows.migrate();

  assert.equal(lstatSync(roundDir(id)).isDirectory(), true, "the round moves into the task");
  assert.equal(readFileSync(requestFile(id), "utf8"), "the user's words\n", "and its request sits at the top of it");
  assert.equal(readlinkSync(join(roundDir(id), "accepted.md")), "../request.md", "while accepted.md still answers");
  assert.equal(readFileSync(join(round, "accepted.md"), "utf8"), "the user's words\n", "through the old path too");
  assert.equal(realpathSync(round), roundDir(id));
  assert.equal(readFileSync(join(logDir(id), "SUMMARY.md"), "utf8"), "# routed\n", "the log moves in");
  assert.equal(existsSync(join(logDir(id), "data")), true, "with the agent's own folders left inside it");
  assert.equal(readFileSync(join(conversationsDir(id), "claude", "one.json"), "utf8"), "{}\n", "conversations move out of the log");
  assert.equal(existsSync(join(workflowDir(id), id)), true, "and so does the workflow");
  assert.equal(realpathSync(join(book, ".workflow")), workflowDir(id), "and the old latch path still reaches it");
  assert.equal(realpathSync(book), logDir(id), "the old log path is a link");
  assert.equal(readFileSync(join(logAtDir(), "tree"), "utf8"), `${id}\n`, "the claims move beside the tasks");
  assert.equal(existsSync(join(logDir(loose), "SUMMARY.md")), true, "a log keyed by worktree becomes a task too");
  assert.deepEqual(roundIds(), [id], "and only a task with a round is a round");
  const state = JSON.parse(readFileSync(join(roundDir(id), "workflow-state.json"), "utf8"));
  assert.deepEqual([state.round, state.log], [roundDir(id), logDir(id)], "a running workflow is pointed at the new paths");
  assert.equal(idOf(book), id, "a record holding the old path still names the task");
  assert.equal(idOf(logDir(id)), id);
  console.log("ok   the old rounds and logs move into one folder per task, and the old paths keep working");

  assert.deepEqual(settleLayout(), [], "running it again finds nothing to move");
  assert.equal(readFileSync(requestFile(id), "utf8"), "the user's words\n");
  console.log("ok   the move runs once");

  mkdirSync(join(artifactsDir(id), "shots"), { recursive: true });
  writeFileSync(join(artifactsDir(id), "report.html"), "<p>hi</p>");
  writeFileSync(join(artifactsDir(id), ".DS_Store"), "");
  const found = artifacts(id).map(a => [a.name, a.folder, a.size]).sort();
  assert.deepEqual(found, [["report.html", false, 9], ["shots", true, 0]]);
  console.log("ok   a task's artifacts are the files in its artifacts folder");

  installSessionPlugins();
  const prompt = openingMessage({ kind: "handoff", log: book });
  assert.ok(prompt.includes(`go in ${artifactsDir(id)}.`), prompt);
  console.log("ok   a handoff says where the task's artifacts go");
} finally {
  rmSync(home, { recursive: true, force: true });
}
