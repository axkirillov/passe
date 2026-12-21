import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-requests-"));
const queue = join(home, "queue");
process.env.RELAY_QUEUE_DIR = queue;
const { requestSource } = await import("./request-source.ts");
const { enterCard } = await import("./cards.ts");
const { userQueue, readUserQueue } = await import("./user-queue.ts");
const { history } = await import("./request-history.ts");
const { holdScreen, windowFile } = await import("./presence.ts");
const { installPlugins, listInstalledPlugins, removePlugin } = await import("./plugin-install.ts");
const { recordEnv, plugins } = await import("./agent-launch.ts");

try {
  mkdirSync(queue);
  const ticket = join(queue, "100-" + process.pid + ".json");
  writeFileSync(ticket, JSON.stringify({ id: "external", task: home }));
  const leave = enterCard("done.md", "http://127.0.0.1:23456/", home);
  assert.equal(requestSource(), undefined);
  assert.deepEqual(plugins().extensions, []);
  assert.ok(!("RELAY_SESSION" in recordEnv("20261218-154029-0abc")));
  assert.deepEqual(history(), []);
  assert.deepEqual(userQueue().map(item => item.source), ["done.md"]);
  const release = holdScreen();
  assert.ok(existsSync(windowFile()));
  assert.ok(!existsSync(join(home, "window.json")));
  release();
  assert.ok(!existsSync(windowFile()));

  installPlugins(resolve("fixtures/requests"), ["relay"]);
  const listed = await listInstalledPlugins();
  assert.deepEqual(listed.problems, []);
  assert.deepEqual(listed.plugins[0].provides.sort(), ["lineContribution", "requests", "wakeCondition"]);
  assert.equal(recordEnv("20261218-154029-0abc").RELAY_SESSION, "20261218-154029-0abc");
  assert.ok((await readUserQueue()).some(item => item.id === "external"));
  const stop = holdScreen();
  assert.ok(existsSync(join(home, "window.json")));
  stop();

  removePlugin("relay");
  assert.equal(requestSource(), undefined);
  assert.deepEqual((await readUserQueue()).map(item => item.source), ["done.md"]);
  leave();
  assert.deepEqual(userQueue(), []);
  assert.ok(existsSync(ticket));

  const invalid = join(home, "task", "plugins", "invalid");
  mkdirSync(invalid, { recursive: true });
  writeFileSync(join(invalid, "index.ts"), "export {};");
  writeFileSync(join(invalid, "requests.ts"), "export const requests = { queue: {} };");
  assert.match((await listInstalledPlugins()).problems.join(" "), /requests.queue/);
} finally {
  rmSync(home, { recursive: true, force: true });
}
