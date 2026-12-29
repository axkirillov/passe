import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActivityUpdate } from "./activity.ts";
import { checkGuestHosts, guestMachines, hostSource, readChecked, writeChecked } from "./guest-host-check.ts";
import type { HostSupport } from "./plugin-api.ts";
import { supportFailure, supportFrom } from "../plugins/session-host/multiplexer.ts";

assert.deepEqual(guestMachines([
  { run: { pane: "session-host/machine/passe-linux/00000000-0000-4000-8000-000000000001", machine: "passe-linux" } },
  { run: { pane: "session-host/machine/passe-linux/00000000-0000-4000-8000-000000000002", machine: "passe-linux" } },
  { run: { pane: "session-host/local/00000000-0000-4000-8000-000000000003" } },
  { run: { pane: "passe:1.0", machine: "box" } },
  {},
]), ["passe-linux"], "only guests that run session-host runs are checked, once each");

assert.deepEqual(supportFrom('{"capabilities":["launch-trace","ready-retry","seal-ended-worker","exit-retry"]}\n'), { state: "current" });
assert.deepEqual(supportFrom('{"capabilities":["launch-trace","ready-retry","seal-ended-worker"]}\n'), { state: "outdated", why: "does not retry an exit it could not save" });
assert.deepEqual(supportFrom('{"capabilities":["launch-trace","ready-retry"]}\n'), { state: "outdated", why: "cannot confirm a launch that failed after its agent started, so Retry is refused" });
assert.deepEqual(supportFrom('{"capabilities":["launch-trace"]}\n'), { state: "outdated", why: "does not retry a readiness report it could not save" });
assert.equal(supportFrom('{"capabilities":[]}').state, "outdated");
assert.deepEqual(supportFailure({ code: 1, stderr: "Usage: passe-session-host launch|status|seal|stop|attach RUN or ready [RUN]\n" }), { state: "outdated", why: "predates launch tracing" });
assert.deepEqual(supportFailure({ code: 127, stderr: "" }), { state: "outdated", why: "is not installed" });
assert.deepEqual(supportFailure({ code: 127, stderr: "env: 'node': No such file or directory\n" }), { state: "unreachable", why: "could not find Node on its PATH" }, "an installed host without Node does not ask for a host update");
assert.equal(supportFailure({ code: null, signal: "SIGKILL", stderr: "" }).state, "unreachable", "a timed-out guest is not reported as outdated");
assert.equal(supportFailure({ code: 255, stderr: "ssh: connect to host" }).state, "unreachable");

const home = mkdtempSync(join(tmpdir(), "guest-host-check-"));
const file = join(home, "guest-host-check.json");
assert.deepEqual(readChecked(file, "a"), []);
writeChecked(file, "a", ["passe-linux"]);
assert.deepEqual(readChecked(file, "a"), ["passe-linux"]);
assert.deepEqual(readChecked(file, "b"), [], "a new build checks every guest again");

const posted: ActivityUpdate[] = [];
const answers: Record<string, HostSupport> = {
  old: { state: "outdated", why: "predates launch tracing" },
  fresh: { state: "current" },
  away: { state: "unreachable", why: "did not answer" },
};
const asked: string[] = [];
const support = async (machine: string) => { asked.push(machine); return answers[machine]!; };
const checked = await checkGuestHosts({ machines: ["away", "fresh", "old"], checked: [], support, post: u => posted.push(u) });
assert.deepEqual(checked, ["fresh", "old"], "an unreachable guest is checked again on the next start");
assert.equal(posted.length, 1);
assert.equal(posted[0]!.id, "guest-host:old");
assert.equal(posted[0]!.action, "Update");
assert.match(posted[0]!.detail!, /predates launch tracing/);

asked.length = 0;
const again = await checkGuestHosts({ machines: ["away", "fresh", "old"], checked, support, post: u => posted.push(u) });
assert.deepEqual(asked, ["away"], "a guest already checked for this build is not asked again");
assert.deepEqual(again, checked);
assert.equal(posted.length, 1, "the notice is shown once per build");

const app = join(home, "app");
mkdirSync(join(app, "dist"), { recursive: true });
assert.equal(hostSource(join(app, "dist")), undefined);
mkdirSync(join(app, "plugins/session-host/host/bin"), { recursive: true });
writeFileSync(join(app, "plugins/session-host/host/bin/session-host.js"), "");
assert.equal(hostSource(join(app, "dist")), join(app, "plugins/session-host/host"), "a checkout installs its own host sources");
mkdirSync(join(app, "session-host/bin"), { recursive: true });
writeFileSync(join(app, "session-host/bin/session-host.js"), "");
assert.equal(hostSource(join(app, "dist")), join(app, "session-host"), "the app bundle installs the host it ships");

console.log("ok guest host check");
