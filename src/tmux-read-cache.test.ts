import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-tmux-read-cache-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "tmux");
const tmux = join(home, "tmux");
const log = join(home, "calls");
process.env.PASSE_TMUX = tmux;
const { reread, scan, stale } = await import("./line.ts");
const { forgetPanes, paneDetails, panes, repanes, servePanes } = await import("./panes.ts");
const calls = () => readFileSync(log, "utf8").trim().split("\n").length;
const fixture = (body: string) => writeFileSync(tmux, `#!/bin/sh\nprintf 'call\\n' >> ${JSON.stringify(log)}\n${body}\n`, { mode: 0o755 });

try {
  fixture("exit 1");
  await reread();
  assert.equal(calls(), 1);
  scan();
  assert.equal(panes(), undefined);
  assert.deepEqual(paneDetails(), []);
  assert.equal(calls(), 1, "an unavailable tmux result is served without synchronous retries during redraw");

  stale();
  paneDetails();
  assert.equal(calls(), 2, "explicit invalidation still forces a fresh synchronous check");
  fixture("printf 'live:@1.%%1\\t100\\t/work\\t10\\n'");
  await reread();
  assert.equal(calls(), 3);
  assert.deepEqual([...panes() ?? []], ["live:@1.%1"]);
  assert.equal(paneDetails()[0].pid, 100);
  assert.equal(calls(), 3, "a later asynchronous scan recovers and shares its positive result");

  const pending = repanes();
  forgetPanes();
  const discarded = await pending;
  assert.equal(discarded, undefined, "an invalidated reading is distinct from a completed negative reading");
  servePanes(discarded);
  const before = calls();
  assert.deepEqual([...panes() ?? []], ["live:@1.%1"]);
  assert.equal(calls(), before + 1, "discarded results do not suppress a fresh read");

  forgetPanes();
  process.env.PASSE_TMUX = join(home, "missing-tmux");
  const missing = await repanes();
  assert.deepEqual(missing, { live: undefined, panes: [] });
  servePanes(missing);
  process.env.PASSE_TMUX = tmux;
  const had = calls();
  assert.deepEqual(paneDetails(), []);
  assert.equal(calls(), had, "a missing binary is also a completed negative result");
  forgetPanes();
  assert.equal(paneDetails()[0].pid, 100);
  assert.equal(calls(), had + 1);
  console.log("ok   asynchronous pane failures are cached for the scan without weakening invalidation or recovery");
} finally {
  stale();
  rmSync(home, { recursive: true, force: true });
}
