import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { ActivityUpdate } from "./activity.ts";
import { installMachineFixture, machineFolders, placesUnder } from "./fixture-machines.ts";
import { checkGuestHosts, guestMachines } from "./guest-host-check.ts";
import type { RunAdapter } from "./multiplexer-api.ts";
import { loadMultiplexers } from "./multiplexer-plugins.ts";
import { taskHome } from "./paths.ts";
import { installPlugins } from "./plugin-install.ts";
import { pluginsDir } from "./plugins.ts";

const older = process.env.PASSE_CONTRACT_OLD_HOST;
if (!older) {
  console.log("SKIP guest host contract: set PASSE_CONTRACT_OLD_HOST to an older host's bin/session-host.js");
  process.exit(0);
}

const root = realpathSync(mkdtempSync(join(tmpdir(), "passe-guest-host-")));
process.env.HOME = root;
const guestHome = join(root, "guest-home");
const runner = join(root, "guest-runner");
const bin = join(guestHome, ".local/bin");
const link = join(bin, "passe-session-host");
const releases = join(guestHome, ".local/share/passe/session-host");
mkdirSync(bin, { recursive: true });
mkdirSync(taskHome(), { recursive: true });
symlinkSync(realpathSync(older), link);
installPlugins(resolve("plugins"), ["session-host"]);
const guestPath = [dirname(process.execPath), "/usr/bin", "/bin"].join(":");
writeFileSync(runner, `#!/bin/sh\nexport HOME=${JSON.stringify(guestHome)} PATH=${JSON.stringify(guestPath)}\nexec "$@"\n`, { mode: 0o755 });
writeFileSync(installMachineFixture(taskHome()), JSON.stringify({ local: placesUnder(root), machines: { box: { ...machineFolders, run: [runner], files: join(root, "files"), shared: [root] } } }));

const host = loadMultiplexers(pluginsDir()).get("session-host") as RunAdapter;
assert.ok(host.hostSupport && host.updateHost);

assert.deepEqual(await host.hostSupport("box"), { state: "outdated", why: "predates launch tracing" });
console.log("ok an older guest host is reported as missing launch tracing");

const posted: ActivityUpdate[] = [];
const machines = guestMachines([{ run: { pane: "session-host/machine/box/00000000-0000-4000-8000-000000000001", machine: "box" } }]);
const checked = await checkGuestHosts({ machines, checked: [], support: host.hostSupport, post: u => posted.push(u) });
await checkGuestHosts({ machines, checked, support: host.hostSupport, post: u => posted.push(u) });
assert.equal(posted.length, 1, "one notice for the older guest");
assert.equal(posted[0]!.action, "Update");
console.log("ok the older guest gets one actionable update notice");

const source = resolve("plugins/session-host/host");
assert.deepEqual(await host.updateHost("box", source, "contract-first"), { ok: true });
assert.equal(realpathSync(link), join(releases, "contract-first/bin/session-host.js"));
assert.ok(existsSync(realpathSync(older)), "the old release stays for its running workers");
assert.ok(!existsSync(join(releases, "contract-first/test")), "test files are not installed");
assert.deepEqual(await host.hostSupport("box"), { state: "current" });
console.log("ok Update installs this passe's host beside the old one and the guest reports launch tracing");

assert.deepEqual(await host.updateHost("box", source, "contract-first"), { ok: true }, "a repeated update is harmless");
assert.deepEqual(await host.updateHost("box", source, "contract-second"), { ok: true });
assert.equal(realpathSync(link), join(releases, "contract-second/bin/session-host.js"));
assert.ok(existsSync(join(releases, "contract-second/build/Release/peer.node")), "matching native inputs reuse the built binding");
console.log("ok a later update switches the link and reuses matching dependencies");

renameSync(runner, `${runner}.online`);
writeFileSync(runner, "#!/bin/sh\nexit 255\n", { mode: 0o755 });
assert.equal((await host.hostSupport("box")).state, "unreachable", "an unreachable guest is not called outdated");
rmSync(runner);
renameSync(`${runner}.online`, runner);

rmSync(link);
writeFileSync(link, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
const refused = await host.updateHost("box", source, "contract-third");
assert.equal(refused.ok, false);
assert.match(refused.ok ? "" : refused.why, /not a symbolic link/);
console.log("ok Update leaves a host that is not a link alone");
