import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { backendOf, chosen, multiplexer, sessionNameFor, sessionOf } from "./multiplexer.ts";

const home = mkdtempSync(join(tmpdir(), "passe-multiplexer-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "tmux", "zellij", "session-host");
const config = join(home, "config.json");

assert.equal(chosen(config, {}), "tmux", "without a config file, passe stays on tmux");
writeFileSync(config, "{}\n");
assert.equal(chosen(config, {}), "tmux", "a config without the line stays on tmux");
writeFileSync(config, JSON.stringify({ multiplexer: "zellij" }));
assert.equal(chosen(config, {}), "zellij");
writeFileSync(config, JSON.stringify({ multiplexer: "tmux" }));
assert.equal(chosen(config, {}), "tmux");
writeFileSync(config, JSON.stringify({ multiplexer: "screen" }));
assert.throws(() => chosen(config, {}), /"multiplexer" must be one of "tmux", "zellij", "session-host", not "screen"/);
console.log("ok   one line in config.json picks the multiplexer, tmux by default");

assert.notEqual(
  sessionNameFor("/worktrees/billing/nginx-metrics-memory-limits"),
  sessionNameFor("/worktrees/admin-service/nginx-metrics-memory-limits"),
);
assert.equal(sessionNameFor("/worktrees/billing/nginx-metrics-memory-limits"), "billing-nginx-metrics-memory-limits");
console.log("ok   worktrees with one name in two repos get two sessions");

writeFileSync(config, JSON.stringify({ multiplexer: "tmux" }));
assert.equal(chosen(config, { PASSE_MULTIPLEXER: "zellij" }), "zellij", "PASSE_MULTIPLEXER outranks config.json");
assert.equal(chosen(join(home, "absent.json"), { PASSE_MULTIPLEXER: "zellij" }), "zellij");
assert.equal(chosen(config, { PASSE_MULTIPLEXER: "" }), "tmux", "an empty PASSE_MULTIPLEXER falls back to config.json");
assert.throws(() => chosen(config, { PASSE_MULTIPLEXER: "screen" }), /PASSE_MULTIPLEXER must be one of "tmux", "zellij", "session-host", not "screen"/);
console.log("ok   PASSE_MULTIPLEXER picks the multiplexer for one process");

assert.equal(chosen(config, { PASSE_MULTIPLEXER: "session-host" }), "session-host");
assert.equal(backendOf("session-host/local/abc"), "session-host");
assert.equal(backendOf("session-host:@2.%7"), "tmux");
assert.equal(backendOf("task:@2.%7"), "tmux");
assert.equal(backendOf("zellij:@2.%7"), "tmux", "a tmux session named zellij stays tmux");
assert.equal(backendOf("zellij/task/terminal_3"), "zellij");
assert.equal(sessionOf("task:@2.%7"), "task");
assert.equal(sessionOf("task"), "task", "an expo.json from before addresses holds a bare session name");
assert.equal(sessionOf("zellij/task/terminal_3"), "task");
console.log("ok   an address names its backend and its session");


const calls: string[][] = [];
const tmux = multiplexer("tmux", { tmux: (args) => {
  calls.push(args);
  if (args[0] === "list-clients" && args.includes("-t")) return "client-1\n";
  return "next:@4.%9";
} });
assert.equal(tmux.launch({ session: "next", window: "handoff", cwd: "/w", env: { A: "1" }, command: "nvim", alongside: true, sized: true }), "next:@4.%9");
assert.deepEqual(calls.at(-1), ["new-window", "-d", "-t", "next:", "-n", "handoff", "-P", "-F", "#{session_name}:#{window_id}.#{pane_id}", "-c", "/w", "-e", "A=1", "nvim"]);
assert.throws(() => tmux.launch({ session: "other", window: "w", cwd: "/w", env: {}, command: "nvim", alongside: false, sized: false }), /did not return the new pane's identity/);
calls.length = 0;
tmux.bringForward("old:@1.%1", "next:@4.%9");
assert.deepEqual(calls, [
  ["list-clients", "-t", "old", "-F", "#{client_name}"],
  ["switch-client", "-c", "client-1", "-t", "=next"],
  ["select-window", "-t", "next:@4"],
]);
console.log("ok   the tmux backend issues the commands passe issued before");

let listings = 0;
let launches = 0;
const refusal = new Error("launch refused");
const zellij = multiplexer("zellij", { zellij: args => {
  if (args.includes("list-panes")) {
    listings++;
    if (listings === 1) throw new Error("session starting");
    if (listings === 2) return "[]";
    return JSON.stringify([{ id: 2, tab_id: 7 }, { id: 6, tab_id: 9 }]);
  }
  if (args.includes("current-tab-info")) return JSON.stringify({ tab_id: 9 });
  assert.deepEqual(args.slice(0, 5), ["--session", "next", "run", "--tab-id", "9"]);
  launches++;
  throw refusal;
} });
assert.throws(() => zellij.launch({ session: "next", window: "handoff", cwd: "/w", env: {}, command: "nvim", alongside: true, sized: false }), error => error === refusal);
assert.equal(listings, 3);
assert.equal(launches, 1);
console.log("ok   Zellij waits for a live tab, preserves the active tab and never retries a refused launch");
