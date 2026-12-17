import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const root = mkdtempSync(join(tmpdir(), "passe-takeover-"));
const home = join(root, "home");
const bin = join(root, "bin");
const queue = join(home, ".relay/queue");
const children = join(root, "children.json");
mkdirSync(bin);
mkdirSync(queue, { recursive: true });
const env = { ...process.env, HOME: home, RELAY_QUEUE_DIR: queue, PATH: `${bin}:${process.env.PATH}`, PASSE_LOG: join(root, "log"), PASSE_TAKEOVER_DETACHED: "1" };

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const windowScript = `
const { spawn } = require("node:child_process");
const idle = ["-e", "setInterval(() => {}, 1000)"];
const helper = spawn(process.execPath, idle, { stdio: "ignore" });
const expo = spawn(process.execPath, idle, { stdio: "ignore", detached: true });
require("node:fs").writeFileSync(${JSON.stringify(children)}, JSON.stringify({ helper: helper.pid, expo: expo.pid }));
setInterval(() => {}, 1000);
`;
const launchOrphan = `const w = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(windowScript)}], { stdio: "ignore", detached: true }); w.unref(); console.log(w.pid);`;
const oldWindow = Number(execFileSync(process.execPath, ["-e", launchOrphan], { encoding: "utf8" }));
const marker = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
let pids: { helper: number; expo: number } | undefined;
try {
  assert.ok(oldWindow && marker.pid);
  for (let i = 0; i < 100 && !existsSync(children); i++) await new Promise(resolve => setTimeout(resolve, 50));
  pids = JSON.parse(readFileSync(children, "utf8")) as { helper: number; expo: number };

  writeFileSync(join(home, ".relay/window.json"), JSON.stringify({ pid: oldWindow }));
  copyFileSync(join(repo, "bin/takeover"), join(bin, "takeover"));
  writeFileSync(join(bin, "pkill"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(bin, "launch-window.py"), `import json,os\nfrom pathlib import Path\nPath(os.environ['HOME']+'/.relay/window.json').write_text(json.dumps({'pid':${marker.pid}}))\nprint(${marker.pid})\n`);
  const output = execFileSync("/bin/sh", [join(bin, "takeover")], { env, encoding: "utf8" });

  assert.ok(output.includes("Passe holds the window"), output);
  assert.ok(output.includes("(+1 helpers)"), output);
  assert.equal(alive(oldWindow), false);
  assert.equal(alive(pids.helper), false);
  assert.equal(alive(pids.expo), true);
  console.log("takeover kills the window and its helpers but spares the children it detached");
} finally {
  for (const pid of [oldWindow, marker.pid, pids?.helper, pids?.expo]) {
    try {
      if (pid) process.kill(pid, "SIGKILL");
    } catch {}
  }
  rmSync(root, { recursive: true, force: true });
}
