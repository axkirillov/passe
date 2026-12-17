import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
execFileSync("python3", ["-B", join(repo, "src/launch-policy.test.py")], { stdio: "inherit" });
for (const script of ["daemon", "takeover", "passe", "install-build"]) execFileSync("/bin/sh", ["-n", join(repo, "bin", script)]);

const root = mkdtempSync(join(tmpdir(), "passe-launch-policy-"));
const home = join(root, "home");
const bin = join(root, "bin");
const calls = join(root, "calls.jsonl");
const queue = join(home, ".relay/queue");
mkdirSync(bin);
mkdirSync(queue, { recursive: true });
const env = { ...process.env, HOME: home, RELAY_QUEUE_DIR: queue, PATH: `${bin}:${process.env.PATH}`, CALLS: calls, PASSE_LOG: join(root, "log"), PASSE_TAKEOVER_DETACHED: "1" };
const marker = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
try {
  assert.ok(marker.pid);
  writeFileSync(join(bin, "launchctl"), `#!${process.execPath}\nrequire('node:fs').appendFileSync(process.env.CALLS, JSON.stringify(process.argv.slice(2))+'\\n');\n`, { mode: 0o755 });
  execFileSync("/bin/sh", [join(repo, "bin/daemon"), "install"], { env });
  const plist = join(home, "Library/LaunchAgents/com.axkirillov.passe.plist");
  const config = JSON.parse(execFileSync("python3", ["-c", "import json,plistlib,sys;print(json.dumps(plistlib.load(open(sys.argv[1],'rb'))))", plist], { encoding: "utf8" }));
  assert.equal(config.ProcessType, "Interactive");
  assert.deepEqual(config.ProgramArguments, [join(repo, "bin/passe"), "--guard"]);
  assert.equal(config.KeepAlive, true);
  assert.deepEqual(readFileSync(calls, "utf8").trim().split("\n").map(line => JSON.parse(line)).map(call => call[0]), ["bootout", "bootstrap"]);

  copyFileSync(join(repo, "bin/takeover"), join(bin, "takeover"));
  const argumentsFile = join(root, "arguments.json");
  writeFileSync(join(bin, "launch-window.py"), `import json,os,sys\nfrom pathlib import Path\nPath(${JSON.stringify(argumentsFile)}).write_text(json.dumps(sys.argv[1:]))\nPath(os.environ['HOME']+'/.relay/window.json').write_text(json.dumps({'pid':${marker.pid}}))\nprint(${marker.pid})\n`);
  const args = ["argument with spaces", "literal '$HOME'; value"];
  const output = execFileSync("/bin/sh", [join(bin, "takeover"), ...args], { env, encoding: "utf8" });
  assert.ok(output.includes("Passe holds the window"));
  assert.deepEqual(JSON.parse(readFileSync(argumentsFile, "utf8")), [env.PASSE_LOG, join(bin, "passe"), ...args]);
  assert.ok(!readFileSync(join(repo, "bin/takeover"), "utf8").includes("launchctl submit"));

  rmSync(join(home, ".relay/window.json"));
  writeFileSync(join(bin, "launch-window.py"), "import sys\nsys.exit(1)\n");
  writeFileSync(join(bin, "relay"), "#!/bin/sh\nprintf '%s' \"$1\" > \"$HOME/failure-document\"\n", { mode: 0o755 });
  execFileSync("/bin/sh", [join(bin, "takeover")], { env });
  assert.ok(existsSync(join(home, "failure-document")));
  assert.ok(readFileSync(join(home, ".relay/takeover-failed.md"), "utf8").includes("launchd did not start passe"));
  console.log("guard and takeover use interactive launch policy with isolated cleanup");
} finally {
  marker.kill("SIGTERM");
  await new Promise<void>(resolve => marker.exitCode !== null || marker.signalCode !== null ? resolve() : marker.once("exit", () => resolve()));
  rmSync(root, { recursive: true, force: true });
}
