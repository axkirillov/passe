import "./fixture-catalog.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-expiry-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { installSessionPlugins } = await import("./fixture-session-plugins.ts");
installSessionPlugins();
process.env.GIT_AUTHOR_NAME = "passe Test";
process.env.GIT_AUTHOR_EMAIL = "test@passe.invalid";
process.env.GIT_COMMITTER_NAME = "passe Test";
process.env.GIT_COMMITTER_EMAIL = "test@passe.invalid";

const { clearLeftovers, discardArchive, emptyBin, expireCheckouts, saidAboutStash, unarchive } = await import("./archive.ts");
const { retainCheckout } = await import("./archive-checkout.ts");
const { removeCheckout } = await import("./archive-expiry.ts");
const { capture } = await import("./archive-git.ts");
const { binDays, keep, read } = await import("./archived.ts");
const { binary } = await import("./git.ts");
const { onMachine } = await import("./machine.ts");
const { pluginsDir } = await import("./plugins.ts");

import type { Session } from "./line.ts";

const git = binary();
if (!git) {
  console.log("skip  no git on this machine");
  process.exit(0);
}

const at = (cwd: string, ...args: string[]) =>
  execFileSync(git, ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const main = join(home, "repos", "demo");
const day = 24 * 60 * 60 * 1000;
const archivedAt = 1_800_000_000_000;
const due = archivedAt + 14 * day;
const trashed: string[] = [];
const trash = async (path: string) => {
  trashed.push(path);
  rmSync(path, { recursive: true });
};

async function archived(name: string, change: (path: string) => void = () => {}, binned = false) {
  const path = join(home, "trees", name);
  at(main, "worktree", "add", "-b", `feat/${name}`, path);
  writeFileSync(join(path, "work.txt"), `${name}\n`);
  at(path, "add", "work.txt");
  at(path, "commit", "-m", name);
  mkdirSync(join(path, "vendor"));
  writeFileSync(join(path, "vendor", "installed.txt"), "installed\n");
  change(path);
  const held = await capture(path, name);
  assert.ok(held.ok && held.state.admin, "ignored files keep the whole checkout");
  const { admin, ...state } = held.state;
  retainCheckout({ cwd: path, main: state.main, key: name, admin: admin! }, () => {
    keep({ key: name, cwd: path, agent: "claude", worktree: name, sessionId: name, archivedAt, admin: admin!, ...state, ...(binned ? { binned: true as const } : {}) }, "A note.\n");
  });
  return { path, registration: join(state.main, ".git", "worktrees", admin!) };
}

try {
  mkdirSync(main, { recursive: true });
  at(main, "init", "-b", "main");
  at(main, "config", "commit.gpgsign", "false");
  writeFileSync(join(main, ".gitignore"), "vendor/\n");
  writeFileSync(join(main, "tracked.txt"), "one\n");
  at(main, "add", "-A");
  at(main, "commit", "-m", "first");

  const clean = await archived("clean");
  assert.deepEqual(await expireCheckouts(0, trash, due + 1000 * day), { gone: [], failed: [] }, "0 keeps every checkout");
  assert.deepEqual(await expireCheckouts(14, trash, due - 1), { gone: [], failed: [] });
  assert.ok(existsSync(clean.registration));
  console.log("ok   a checkout stays until its days are up, and always when expiry is off");

  const kept = {
    loose: await archived("loose", path => writeFileSync(join(path, "loose.txt"), "loose\n")),
    edited: await archived("edited", path => writeFileSync(join(path, "tracked.txt"), "edited\n")),
    staged: await archived("staged", path => { writeFileSync(join(path, "tracked.txt"), "staged\n"); at(path, "add", "tracked.txt"); }),
    overlooked: await archived("overlooked", path => { at(path, "update-index", "--assume-unchanged", "tracked.txt"); writeFileSync(join(path, "tracked.txt"), "overlooked\n"); }),
    nested: await archived("nested", path => {
      at(path, "-c", "protocol.file.allow=always", "submodule", "add", main, "module");
      at(path, "commit", "-m", "module");
    }),
    binned: await archived("binned", () => {}, true),
  };
  assert.deepEqual(await expireCheckouts(14, trash, due), { gone: ["clean"], failed: [] });
  assert.deepEqual(trashed, [clean.registration]);
  for (const [name, one] of Object.entries(kept)) {
    assert.ok(existsSync(join(one.registration, "passe-checkout")), `${name} keeps its checkout`);
    assert.ok(read(name)?.admin);
  }
  console.log("ok   only clean checkouts expire; changed files, overlooked files, submodules and the bin are left alone");

  const light = read("clean")!;
  assert.equal(light.admin, undefined);
  assert.equal(light.checkoutExpiredAt, due);
  assert.equal(light.note, "A note.");
  assert.equal(at(main, "rev-parse", light.headRef), light.head);
  assert.match(saidAboutStash(light, "none"), /had expired/);
  const back = await unarchive(light, { model: "opus", effort: "high" }, async request => ({ ok: true, session: { cwd: request.cwd } as Session, reused: false }));
  assert.ok(back.ok, back.ok ? "" : back.why);
  assert.equal(readFileSync(join(clean.path, "work.txt"), "utf8"), "clean\n");
  assert.equal(at(clean.path, "rev-parse", "HEAD"), light.head);
  assert.equal(at(clean.path, "branch", "--show-current"), "feat/clean");
  assert.equal(existsSync(join(clean.path, "vendor")), false);
  console.log("ok   an expired checkout restores at its unpushed commit and branch, without the ignored files");

  const stubborn = await archived("stubborn");
  const refused = await expireCheckouts(14, async () => { throw new Error("no trash here"); }, due);
  assert.deepEqual(refused, { gone: [], failed: ["stubborn: no trash here"] });
  assert.ok(read("stubborn")?.admin);
  assert.equal(read("stubborn")?.checkoutExpiredAt, undefined);
  assert.ok(existsSync(stubborn.registration));
  console.log("ok   a checkout that cannot be removed keeps its record and its files");

  const second = await archived("second", () => {}, true);
  const binDue = archivedAt + binDays * day;
  const swept = await emptyBin(binDue, async path => {
    if (path === kept.binned.registration) throw new Error("no trash here");
    await trash(path);
  });
  assert.deepEqual(swept, { gone: ["second"], failed: ["binned: no trash here"] });
  assert.equal(read("second"), undefined);
  assert.equal(existsSync(second.registration), false);
  assert.ok(read("binned"));
  console.log("ok   one checkout the bin cannot remove does not hold up the others");

  rmSync(kept.binned.registration, { recursive: true });
  assert.deepEqual(await emptyBin(binDue, trash), { gone: ["binned"], failed: [] });
  assert.equal(read("binned"), undefined);
  console.log("ok   the bin lets go of a record whose checkout is already gone");

  const provider = join(pluginsDir(), "machines");
  mkdirSync(provider, { recursive: true });
  writeFileSync(join(provider, "package.json"), '{"type":"module"}\n');
  writeFileSync(join(provider, "index.ts"), "export default () => {};\n");
  writeFileSync(join(provider, "machine-provider.ts"), `
const root = ${JSON.stringify(home)};
const unused = () => { throw new Error("not used here"); };
export const machineProvider = {
  onMachine: (path) => path.startsWith(root) ? { machine: "box", inside: path } : undefined,
  gitArgv: (dir, args, git) => [git, ["-C", dir, ...args]],
  macLines: (dir, output) => output,
  runWords: (machine, argv) => [...argv],
  makeFolder: unused, existsThere: () => undefined, onMac: unused, routeFor: () => undefined, places: unused, localPlaces: unused,
  treeFor: unused, cloneOnto: unused, machineRunning: () => undefined, machineOfPidDomain: () => undefined, sessionEnv: () => ({}), initialPrompt: () => undefined,
};
`);
  assert.equal(onMachine(main)?.machine, "box");
  const noTrash = async () => { throw new Error("the volume has no trash"); };
  const dispose = (path: string) => removeCheckout(path, noTrash);
  assert.deepEqual(await expireCheckouts(14, dispose, due), { gone: ["stubborn"], failed: [] });
  assert.equal(existsSync(stubborn.registration), false);
  await discardArchive(read("loose")!, dispose);
  assert.equal(existsSync(kept.loose.registration), false);
  assert.deepEqual(readdirSync(join(main, ".git")).filter(name => name.startsWith("passe-removed-")), []);
  await assert.rejects(removeCheckout(join(tmpdir(), "elsewhere"), noTrash), /no trash/);
  console.log("ok   a checkout on another machine is deleted there, and one on this Mac goes to the Trash");

  mkdirSync(join(main, ".git", "passe-removed-half-gone", "passe-checkout"), { recursive: true });
  await clearLeftovers();
  assert.equal(existsSync(join(main, ".git", "passe-removed-half-gone")), false);
  assert.ok(existsSync(kept.edited.registration));
  console.log("ok   an interrupted removal is finished by the next sweep");

  console.log("\nall ok");
} finally {
  rmSync(home, { recursive: true, force: true });
}
