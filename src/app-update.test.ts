import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtCommit, installerBin, startDetached, newerBuild, updateOffer, type Gh } from "./app-update.ts";

const built = "a".repeat(40);
const latest = "b".repeat(40);

function fakeGh(replies: Record<string, { ok: boolean; out: string }>): Gh & { asked: string[][] } {
  const asked: string[][] = [];
  const gh = (async (args: string[]) => {
    asked.push(args);
    const reply = Object.entries(replies).find(([path]) => args[1]?.includes(path))?.[1];
    return reply ? { ...reply, err: "" } : { ok: false, out: "", err: "not found" };
  }) as Gh & { asked: string[][] };
  gh.asked = asked;
  return gh;
}

const release = { ok: true, out: JSON.stringify({ tag: "build-bbbbbbb", commit: latest }) };

for (const out of [JSON.stringify({ tag: "build-x", commit: "main" }), "not json"]) {
  assert.equal((await newerBuild(fakeGh({ "releases/latest": { ok: true, out } }), built)).state, "failed");
}
assert.equal((await newerBuild(fakeGh({}), built)).state, "failed");
assert.equal((await newerBuild(async () => { throw new Error("offline"); }, built)).state, "failed");

const ahead = fakeGh({
  "releases/latest": release,
  [`compare/${built}...${latest}`]: { ok: true, out: JSON.stringify({ status: "ahead", messages: ["Older change\n\nbody", "Newer change"] }) },
});
assert.deepEqual(await newerBuild(ahead, built), { state: "available", build: { tag: "build-bbbbbbb", commit: latest, subjects: ["Newer change", "Older change"] } });
assert.equal(ahead.asked[1][0], "api");
console.log("ok   a newer build lists its commit subjects, newest first");

const same = fakeGh({ "releases/latest": { ok: true, out: JSON.stringify({ tag: "build-aaaaaaa", commit: built }) } });
assert.deepEqual(await newerBuild(same, built), { state: "current" });
assert.equal(same.asked.length, 1);
console.log("ok   the running build is current when the latest release is its commit");

for (const status of ["behind", "diverged", "identical"]) {
  const gh = fakeGh({ "releases/latest": release, compare: { ok: true, out: JSON.stringify({ status, messages: [] }) } });
  assert.equal((await newerBuild(gh, built)).state, status === "diverged" ? "failed" : "current", status);
}
assert.equal((await newerBuild(fakeGh({ "releases/latest": release }), built)).state, "failed");
console.log("ok   no offer when the latest release is not ahead of the running build, or the compare fails");

const unknown = fakeGh({ "releases/latest": release });
assert.equal((await newerBuild(unknown, undefined)).state, "failed");
assert.equal(unknown.asked.length, 0);
console.log("ok   a window without a build commit does not ask GitHub");

const many = { tag: "build-bbbbbbb", commit: latest, subjects: ["one", "two", "three", "four", "five"] };
assert.deepEqual(updateOffer(many), {
  id: `build-${latest}`,
  state: "offer",
  title: "A new passe build has 5 new commits",
  detail: "one\ntwo\nthree\nand 2 more",
  action: "Install",
});
assert.equal(updateOffer({ ...many, subjects: ["only"] }).title, "A new passe build has 1 new commit");
assert.deepEqual(updateOffer({ ...many, subjects: [] }), { id: `build-${latest}`, state: "offer", title: "A new passe build is out", action: "Install" });
console.log("ok   the offer names the count, shows three subjects and says Install");

const dist = mkdtempSync(join(tmpdir(), "passe-app-update-"));
assert.equal(builtCommit(dist), undefined);
writeFileSync(join(dist, "build.json"), JSON.stringify({ commit: built }));
assert.equal(builtCommit(dist), built);
writeFileSync(join(dist, "build.json"), JSON.stringify({ commit: "" }));
assert.equal(builtCommit(dist), undefined);
console.log("ok   the running build's commit comes from dist/build.json");

assert.equal(installerBin("/Applications/Passe.app/Contents/Resources/passe/dist"), "/Applications/Passe.app/Contents/Resources/passe/bin/install-build");
console.log("ok   the installer is the bin/install-build beside the running dist");

process.env.PASSE_LOG = join(dist, "update.log");
const keepAlive = setInterval(() => {}, 1000);
try {
  await assert.rejects(startDetached(join(dist, "absent"), []), /ENOENT/);
  await assert.rejects(startDetached(process.execPath, ["-e", "process.exit(1)"]), /exit code 1/);
  await startDetached(process.execPath, ["-e", "process.exit(0)"]);
} finally { clearInterval(keepAlive); }
