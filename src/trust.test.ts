import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-harness-host.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { trustClaude, trustClaudeFolder } from "../plugins/claude/harness.ts";
import { trustPi } from "../plugins/pi/harness.ts";
import { trust } from "./trust.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "passe-trust-")));
const main = join(root, "repo");
mkdirSync(main);

const git = (...args: string[]): string =>
  execFileSync("git", ["-C", main, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

git("init", "-q", "-b", "main");
git("config", "user.email", "passe@example.com");
git("config", "user.name", "passe");
writeFileSync(join(main, "README.md"), "x\n");
git("add", "-A");
git("commit", "-qm", "first");

const tree = join(root, "tree");
git("worktree", "add", "-q", "-b", "feat/x", tree, "main");

const config = join(root, "config.json");
const other = join(root, "elsewhere");
writeFileSync(config, JSON.stringify({ numStartups: 3, projects: { [other]: { allowedTools: ["Bash"] } } }, null, 2));

assert.equal(trustClaude(tree, config), main, "a linked worktree is trusted through its main checkout");

const after = JSON.parse(readFileSync(config, "utf8"));
assert.equal(after.projects[main].hasTrustDialogAccepted, true);
assert.equal(after.projects[tree], undefined, "the worktree itself is never keyed");
assert.equal(after.numStartups, 3, "unrelated settings survive");
assert.deepEqual(after.projects[other], { allowedTools: ["Bash"] }, "other projects survive");

assert.equal(trustClaude(tree, config), undefined, "an already trusted checkout is not rewritten");
assert.equal(trustClaude(main, config), undefined, "the main checkout resolves to itself");

writeFileSync(config, JSON.stringify({ projects: { [main]: { allowedTools: ["Bash"], hasTrustDialogAccepted: false } } }, null, 2));
assert.equal(trustClaude(tree, config), main);
assert.deepEqual(
  JSON.parse(readFileSync(config, "utf8")).projects[main],
  { allowedTools: ["Bash"], hasTrustDialogAccepted: true },
  "an existing entry keeps its fields",
);

assert.throws(() => trustClaude(root, config), /not a git repository/, "a directory that is not a repository is refused");
assert.equal(JSON.parse(readFileSync(config, "utf8")).projects[root], undefined, "a refusal writes nothing");
assert.equal(trustClaudeFolder(root, config), root, "the expo's folder is trusted although it is not a repository");
assert.equal(JSON.parse(readFileSync(config, "utf8")).projects[root].hasTrustDialogAccepted, true);
assert.equal(trustClaudeFolder(root, config), undefined);

const store = join(root, "pi", "trust.json");

assert.equal(trustPi(tree, store), tree, "pi is trusted at the worktree, not the main checkout");
assert.equal(readFileSync(store, "utf8"), JSON.stringify({ [tree]: true }, null, 2) + "\n", "pi's own format: sorted keys, two spaces, a trailing newline");
assert.equal(existsSync(`${store}.lock`), false, "the lock is released");
assert.equal(trustPi(tree, store), undefined, "an already trusted worktree is not rewritten");

writeFileSync(store, JSON.stringify({ [root]: true }, null, 2) + "\n");
assert.equal(trustPi(tree, store), undefined, "an ancestor that is trusted is enough");

writeFileSync(store, JSON.stringify({ [root]: false }, null, 2) + "\n");
assert.equal(trustPi(tree, store), undefined, "an ancestor that refuses is never overridden");
assert.deepEqual(JSON.parse(readFileSync(store, "utf8")), { [root]: false }, "and nothing is written");

const kept = join(root, "aaa-kept");
writeFileSync(store, JSON.stringify({ [kept]: true, [join(root, "zzz-null")]: null }, null, 2) + "\n");
assert.equal(trustPi(tree, store), tree);
assert.deepEqual(
  JSON.parse(readFileSync(store, "utf8")),
  { [kept]: true, [tree]: true, [join(root, "zzz-null")]: null },
  "other decisions, including a cleared one, survive",
);
assert.deepEqual(Object.keys(JSON.parse(readFileSync(store, "utf8"))), [kept, tree, join(root, "zzz-null")], "keys stay sorted");

rmSync(store);
mkdirSync(`${store}.lock`, { recursive: true });
assert.throws(() => trustPi(tree, store), /EEXIST/, "a held lock is waited on and then reported");
rmSync(`${store}.lock`, { recursive: true });

writeFileSync(store, "{ not json");
assert.throws(() => trustPi(tree, store), /JSON/, "an unreadable store is reported, not replaced");
writeFileSync(store, JSON.stringify({ [tree]: "yes" }));
assert.throws(() => trustPi(tree, store), /true, false or null/, "an unexpected value is reported");

process.env.RELAY_QUEUE_DIR = join(root, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");
const { claudeConfigFile } = await import("../plugins/claude/paths.ts");
const { piTrustFile } = await import("../plugins/pi/paths.ts");
writeFileSync(claudeConfigFile(), JSON.stringify({ projects: {} }, null, 2));
assert.equal(trust("pi", tree), tree, "the dispatcher sends pi to pi's store");
assert.equal(trust("claude", tree), main, "and Claude to the main checkout");
assert.deepEqual(JSON.parse(readFileSync(piTrustFile(), "utf8")), { [tree]: true });
assert.equal(JSON.parse(readFileSync(claudeConfigFile(), "utf8")).projects[main].hasTrustDialogAccepted, true);

console.log("trust records what each harness reads: Claude's main checkout, pi's worktree, neither twice");
