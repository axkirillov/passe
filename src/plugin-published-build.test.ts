import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const home = mkdtempSync(join(tmpdir(), "passe-published-build-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
process.env.PASSE_GH = join(home, "gh");
const { readInstallMeta, runPluginCli } = await import("./plugin-install.ts");
const { pluginsDir } = await import("./plugins.ts");

const repo = join(home, "repo");
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
const release = join(home, "release.json");
const installed = (name: string) => join(pluginsDir(), name);
const contents = (name: string) => readFileSync(join(installed(name), "index.ts"), "utf8");

try {
  mkdirSync(join(repo, "plugins", "handoff"), { recursive: true });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  const handoff = join(repo, "plugins", "handoff", "index.ts");
  writeFileSync(handoff, "export const version = 1;");
  git("add", "plugins");
  git("commit", "-qm", "Published plugin");
  const commit = git("rev-parse", "HEAD");
  const tag = "build-" + commit.slice(0, 7);
  git("tag", tag);

  writeFileSync(handoff, "export const version = 2;");
  mkdirSync(join(repo, "plugins", "log"));
  writeFileSync(join(repo, "plugins", "log", "index.ts"), "export {};");
  git("add", "plugins");
  git("commit", "-qm", "Unpublished plugins");

  const url = "https://github.com/axkirillov/passe.git";
  const ssh = "git@github.com:axkirillov/passe.git";
  process.env.GIT_CONFIG_COUNT = "2";
  for (const [index, remote] of [url, ssh].entries()) {
    process.env[`GIT_CONFIG_KEY_${index}`] = `url.${pathToFileURL(repo)}.insteadOf`;
    process.env[`GIT_CONFIG_VALUE_${index}`] = remote;
  }
  writeFileSync(process.env.PASSE_GH, `#!/bin/sh
[ "$1" = api ] && [ "$2" = repos/axkirillov/passe/releases/latest ] || exit 1
cat "${release}"
`, { mode: 0o755 });
  writeFileSync(release, JSON.stringify({ tag, commit }));
  await runPluginCli(["install", "axkirillov/passe/plugins/handoff"]);
  assert.equal(contents("handoff"), "export const version = 1;");
  const meta = readInstallMeta(installed("handoff"));
  assert.equal(meta?.build, tag);
  assert.equal(meta?.source, url);
  assert.equal(meta?.subpath, "plugins/handoff");
  await assert.rejects(runPluginCli(["install", ssh + "#plugins", "handoff", "log"]), /build-.*--dev/);
  assert.equal(existsSync(installed("log")), false);
  console.log("ok Passe plugin installs use the published tag and reject unreleased plugins");

  rmSync(release);
  await assert.rejects(runPluginCli(["install", url + "#plugins/log"]), /Could not read the latest published Passe build/);
  await assert.rejects(runPluginCli(["install", "--dev", "axkirillov/passe-plugins"]), /--dev only applies/);
  await assert.rejects(runPluginCli(["install", repo, "--dev"]), /--dev only applies/);
  await runPluginCli(["install", "--dev", "axkirillov/passe/plugins", "handoff", "log"]);
  assert.equal(contents("handoff"), "export const version = 2;");
  assert.equal(readInstallMeta(installed("handoff"))?.build, undefined);
  assert.equal(contents("log"), "export {};");
  console.log("ok --dev explicitly selects main without looking up a release");

  writeFileSync(release, JSON.stringify({ tag: "main", commit }));
  await assert.rejects(runPluginCli(["update", "handoff"]), /valid published build/);
  writeFileSync(release, JSON.stringify({ tag, commit }));
  await runPluginCli(["update", "handoff"]);
  assert.equal(contents("handoff"), "export const version = 1;");
  assert.equal(readInstallMeta(installed("handoff"))?.build, tag);
  git("tag", "-f", tag);
  await assert.rejects(runPluginCli(["install", "axkirillov/passe/plugins/handoff", "--force"]), /no longer matches/);
  assert.equal(contents("handoff"), "export const version = 1;");
  console.log("ok manual updates use published builds and a moved tag leaves installed plugins intact");
} finally {
  rmSync(home, { recursive: true, force: true });
}
