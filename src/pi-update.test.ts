import assert from "node:assert/strict";
import { isNewer, offerOf, piBehind, updatePi, updatedDetail, type RunPi } from "../plugins/pi/update.ts";

const calls: string[][] = [];
let version = "1.3.0";
const run: RunPi = async (args) => {
  calls.push(args);
  if (args[0] === "update") version = "1.4.0";
  return `${version}\n`;
};
assert.deepEqual(await updatePi(run), { ok: true, detail: updatedDetail("1.3.0", "1.4.0") });
assert.deepEqual(calls, [["--version"], ["update", "--all", "--no-approve"], ["--version"]]);
console.log("ok   Update Pi updates pi and every extension, and reads the version on both sides");

assert.match(updatedDetail("1.3.0", "1.4.0"), /^pi 1\.3\.0 → 1\.4\.0, extensions updated\. Running pi sessions keep the old version until you restart them\.$/);
assert.match(updatedDetail("1.3.0", "1.3.0"), /^pi 1\.3\.0 was already the latest\. Extensions are updated\. Running pi sessions/);
console.log("ok   the done card names both versions and says running sessions keep the old one");

const failed = await updatePi(async (args) => {
  if (args[0] !== "update") return "1.3.0";
  throw Object.assign(new Error("Command failed: pi update --all"), { stderr: "npm ERR! network\n", stdout: "Updating pi-web-access\n" });
});
assert.deepEqual(failed, { ok: false, why: "Command failed: pi update --all\n\nnpm ERR! network\nUpdating pi-web-access" });
console.log("ok   a failed update carries pi's own output to the card");

assert.equal(isNewer("1.5.0", "1.4.0"), true);
assert.equal(isNewer("1.4.0", "1.4.0"), false);
assert.equal(isNewer("1.4.0", "1.10.0"), false);
assert.equal(isNewer("1.10.0", "1.9.9"), true);
assert.equal(isNewer("1.5.0", "1.5.0-beta.2"), true);
assert.equal(isNewer("1.5.0-beta.10", "1.5.0-beta.9"), true);
assert.equal(isNewer("1.5.0-beta.1", "1.5.0"), false);
console.log("ok   versions compare as numbers, and a release beats its prerelease");

const installed: RunPi = async () => "1.4.0\n";
assert.deepEqual(await piBehind(installed, async () => "1.5.0", {}), { installed: "1.4.0", latest: "1.5.0" });
assert.equal(await piBehind(installed, async () => "1.4.0", {}), undefined);
assert.equal(await piBehind(installed, async () => undefined, {}), undefined);
assert.equal(await piBehind(installed, async () => { throw new Error("fetch failed"); }, {}), undefined);
assert.equal(await piBehind(async () => { throw new Error("pi: not found"); }, async () => "1.5.0", {}), undefined);
console.log("ok   pi is behind only when pi.dev names a newer version; any failure stays quiet");

let asked = false;
const latest = async () => { asked = true; return "1.5.0"; };
assert.equal(await piBehind(installed, latest, { PI_OFFLINE: "1" }), undefined);
assert.equal(await piBehind(installed, latest, { PI_SKIP_VERSION_CHECK: "1" }), undefined);
assert.equal(asked, false);
console.log("ok   PI_OFFLINE and PI_SKIP_VERSION_CHECK stop the check, as they stop pi's own");

assert.deepEqual(offerOf({ installed: "1.4.0", latest: "1.5.0" }), { id: "pi-1.5.0", state: "offer", title: "pi 1.5.0 is available", detail: "You have 1.4.0.", action: "Update" });
console.log("ok   the card names the new version and the installed one, and offers Update");
