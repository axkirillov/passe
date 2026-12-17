import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { CommandWindow } from "./sync-commands.ts";

const window = new CommandWindow();
window.add("git", [[2, 4]], 90);
window.add("git", [[2, 4]], 95);
window.add("ps", [[1, 3]], 30);
assert.deepEqual(window.report(), { calls: 3, ms: 215, top: [
  { tool: "git", calls: 2, ms: 185, longestMs: 95, sites: ["passe.cjs:2:4"] },
  { tool: "ps", calls: 1, ms: 30, longestMs: 30, sites: ["passe.cjs:1:3"] },
] });
window.clear();
assert.deepEqual(window.report(), { calls: 0, ms: 0, top: [] });
for (let i = 0; i < 100; i++) window.add("other", [[1, i + 1]], 5);
assert.equal(window.report().calls, 100);
assert.equal(window.report().ms, 500);
assert.equal(window.report().top.length, 6);

const home = mkdtempSync(join(tmpdir(), "passe-command-sites-"));
try {
  const src = join(home, "src");
  mkdirSync(src);
  const outfile = join(home, "dist", "passe.cjs");
  const module = fileURLToPath(new URL("./sync-commands.ts", import.meta.url));
  const probe = join(src, "probe.ts");
  writeFileSync(probe, `
      import cp, { execFileSync, execSync, spawnSync } from 'node:child_process';
      import { commandSourceMap, CommandWindow, observeSyncCommands } from ${JSON.stringify(module)};
      async function run() {
        const map = await commandSourceMap(__filename);
        const before = cp.spawnSync;
        const window = new CommandWindow();
        const restore = observeSyncCommands(__filename, window);
        const value = execFileSync(process.execPath, ['-e', 'process.stdout.write("result")', 'private-argument'], { encoding: 'utf8' });
        const missing = spawnSync('private-program-name');
        let status;
        try { execSync('exit 7 # private-shell-text'); } catch (error) { status = error.status; }
        restore();
        cp.spawnSync(process.execPath, ['--version']);
        console.log(JSON.stringify({ value, missing: missing.error.code, status, restored: cp.spawnSync === before, report: window.report(map) }));
      }
      run();`);
  buildSync({
    entryPoints: [probe], bundle: true, minify: true, platform: "node", format: "cjs", target: "node22", outfile, sourcemap: "external", sourcesContent: false,
  });
  const output = execFileSync(process.execPath, [outfile], { encoding: "utf8" });
  const { value, missing, status, restored, report } = JSON.parse(output);
  assert.deepEqual([value, missing, status, restored], ["result", "ENOENT", 7, true]);
  assert.equal(report.calls, 3);
  assert.ok(report.ms > 0);
  assert.deepEqual(report.top.map((g: { tool: string }) => g.tool).sort(), ["node", "other", "shell"]);
  assert.ok(report.top.every((g: { sites: string[] }) => /^src\/probe\.ts:\d+$/.test(g.sites[0])));
  assert.doesNotMatch(output, /private-|passe-command-sites-/);
} finally { rmSync(home, { recursive: true, force: true }); }
console.log("ok   a delayed heartbeat can name cumulative synchronous commands and their bundled callers without recording command payloads");
