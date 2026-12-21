import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { installPlugins, listInstalledPlugins, removePlugin } from "./plugin-install.ts";
import { adapterFor, loadMultiplexers } from "./multiplexer-plugins.ts";
import { chosen, focus, killSession, sessionOf } from "./multiplexer.ts";
import { listed, paneGone, paneSnapshot, readPaneSnapshot } from "./panes.ts";
import { inspectHost, isHost } from "./session-host.ts";
import { pluginsDir } from "./plugins.ts";

const root = mkdtempSync(join(tmpdir(), "passe-adapters-"));
process.env.RELAY_QUEUE_DIR = join(root, "queue");
process.env.PASSE_TMUX = join(root, "tmux");
writeFileSync(process.env.PASSE_TMUX, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
const dir = pluginsDir();
const address = "sample/project/7";
function fixture(name: string, id: string) {
  const folder = join(dir, name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), '{"type":"module"}');
  writeFileSync(join(folder, "index.ts"), 'export { multiplexerPlugin } from "./multiplexer.ts";');
  writeFileSync(join(folder, "multiplexer.ts"), `
const address = ${JSON.stringify(address)};
function read() { return { live: new Set([address]), panes: [{ target: address }] }; }
export const multiplexerPlugin = { id: ${JSON.stringify(id)}, version: 1, create: () => ({
  kind: "pane", guest: false, panes() {}, respawn() {}, paste() {}, session: target => target.split("/")[1],
  read, readAsync: async () => read(), stop: target => target === address, focus() {},
}) };`);
}
try {
  assert.equal(loadMultiplexers(dir).size, 0);
  assert.throws(() => chosen(undefined, {}), /No terminal plugin/);
  installPlugins(resolve("plugins"), ["tmux", "zellij", "session-host"]);
  const installed = loadMultiplexers(dir);
  assert.deepEqual([...installed].map(([id, a]) => [id, a.kind]), [["session-host", "run"], ["tmux", "pane"], ["zellij", "pane"]]);
  const listing = await listInstalledPlugins(dir);
  assert.deepEqual(listing.problems, []);
  assert.ok(listing.plugins.every(p => p.provides.includes("multiplexer")));
  assert.equal(chosen(undefined, {}), "session-host");
  fixture("extra", "sample");
  assert.equal(chosen(undefined, { PASSE_MULTIPLEXER: "sample" }), "sample");
  assert.equal(sessionOf(address), "project");
  assert.ok(killSession(address));
  for (const reading of [paneSnapshot(), (await readPaneSnapshot()).reading]) {
    assert.equal(listed(reading, address), true);
    assert.equal(listed(reading, "sample/project/8"), false);
    assert.equal(listed(reading, "project:@1.%3"), undefined);
  }
  assert.equal(paneGone("project:@1.%3"), undefined);
  assert.equal(paneGone("sample/project/8"), true);
  const saved = "session-host/machine/box/00000000-0000-4000-8000-000000000001";
  focus(saved, received => assert.equal(received, saved));
  removePlugin("extra", dir);
  assert.throws(() => adapterFor("sample"), /Install the sample multiplexer plugin/);
  assert.equal(inspectHost(address).phase, "outcome-unknown");
  assert.ok(isHost(address), "unknown addresses keep the exact-run safeguards, never local PID fallback");
  assert.equal(killSession(address), false);
  fixture("first", "collision");
  fixture("second", "collision");
  assert.throws(() => loadMultiplexers(dir), /Both first and second provide the collision multiplexer/);
  console.log("ok installed adapters dispatch by saved address; one backend cannot report another backend's pane gone");
} finally { rmSync(root, { recursive: true, force: true }); }
