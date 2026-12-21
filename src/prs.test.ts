import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { installMachineFixture, machineFolders, placesUnder } from "./fixture-machines.ts";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-prs-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { linksFor, usePullRequests, branchIn, forgetPrs, lookupResult, prLookup, prOf, repr } = await import("./prs.ts");
const { prLinkReporter } = await import("./pr-link-report.ts");
const { badgeRepository } = await import("./machine-prs.ts");

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const calls = join(home, "calls");
const answers = join(home, "answers");
const gh = join(home, "gh");
writeFileSync(
  gh,
  `#!/bin/sh
printf '%s\\n' "$4" >> ${JSON.stringify(calls)}
case "$#" in
  12) [ "$PWD" = / ] && [ -z "$GIT_DIR$GIT_WORK_TREE" ] && (shift 10; [ "$1" = --repo ] && [ "$2" = github.com/x/y ]) || exit 2 ;;
  *) [ "$(git symbolic-ref --short HEAD)" = "$4" ] || exit 2 ;;
esac
if [ -f ${JSON.stringify(answers)}/"$4" ]; then cat ${JSON.stringify(answers)}/"$4"; exit 0; fi
echo 'no pull requests found' >&2
exit 1
`,
);
chmodSync(gh, 0o755);
mkdirSync(answers, { recursive: true });
process.env.PASSE_GH = gh;

function answer(branch: string, prs: { number: number; url: string; createdAt: string }[]) {
  const at = join(answers, branch);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, JSON.stringify(prs));
}

function asked(): string[] {
  try {
    return readFileSync(calls, "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

function forgetCalls() {
  writeFileSync(calls, "");
}

const repos = join(home, "repos");

function checkout(name: string, branch: string, remote = true): string {
  const dir = join(repos, name);
  mkdirSync(join(dir, ".git", "objects"), { recursive: true });
  mkdirSync(join(dir, ".git", "refs"), { recursive: true });
  writeFileSync(join(dir, ".git", "HEAD"), `ref: refs/heads/${branch}\n`);
  writeFileSync(
    join(dir, ".git", "config"),
    remote ? '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = git@github.com:x/y.git\n' : "[core]\n\trepositoryformatversion = 0\n",
  );
  return dir;
}

function worktree(main: string, name: string, branch: string): string {
  const dir = join(home, "worktrees", name);
  const gitdir = join(main, ".git", "worktrees", name);
  mkdirSync(dir, { recursive: true });
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(dir, ".git"), `gitdir: ${gitdir}\n`);
  writeFileSync(join(gitdir, "commondir"), "../..\n");
  writeFileSync(join(gitdir, "HEAD"), `ref: refs/heads/${branch}\n`);
  return dir;
}

function moveTo(tree: string, branch: string) {
  const dot = readFileSync(join(tree, ".git"), "utf8");
  const gitdir = /^gitdir:\s*(.+)$/m.exec(dot)![1].trim();
  writeFileSync(join(gitdir, "HEAD"), `ref: refs/heads/${branch}\n`);
}

check("a missing HEAD has no branch", await branchIn(join(repos, "nothing", "HEAD")), undefined);

{
  const three = JSON.stringify([
    { number: 3439, url: "u/3439", createdAt: "2026-09-03T09:29:58Z" },
    { number: 3445, url: "u/3445", createdAt: "2026-09-03T11:16:26Z" },
    { number: 3433, url: "u/3433", createdAt: "2026-09-03T08:29:45Z" },
  ]);
  check("the newest of three is the tree's PR", lookupResult(three), { status: "found", pr: { number: 3445, url: "u/3445" } });
  check("a successful empty list means no PR", lookupResult("[]"), { status: "no-match" });
  check("empty output is not an empty list", lookupResult(""), { status: "invalid-response" });
  check("unexpected output is not an empty list", lookupResult('{"message":"not found"}'), { status: "invalid-response" });
}

{
  const remotes = "origin\tgit@github.com:x/fork.git (fetch)\nupstream\thttps://github.com/x/y.git (fetch)";
  check("prefer the upstream GitHub remote", badgeRepository(remotes, ""), "github.com/x/y");
  check("honor the configured default remote", badgeRepository(remotes, "remote.origin.gh-resolved base"), "github.com/x/fork");
  check("honor an explicit default repository", badgeRepository(remotes, "remote.origin.gh-resolved org/base"), "github.com/org/base");
  check("do not send lookups to an unrelated host", badgeRepository("origin\thttps://example.invalid/x/y (fetch)", ""), undefined);
}

const main = checkout("cab", "main");
const tree = worktree(main, "cab-reader-cost", "fix/search-engine-idle-timeout");
answer("fix/search-engine-idle-timeout", [{ number: 3451, url: "u/3451", createdAt: "2026-09-01T00:00:00Z" }]);

{
  forgetPrs();
  forgetCalls();
  await repr([join(tree, "src", "deep")]);
  check("diagnostics use the row cwd, including a subdirectory", prLookup(join(tree, "src", "deep")).resolved, 3451);
  check("the PR is found from anywhere under the worktree", prOf(tree), { number: 3451, url: "u/3451" });
  check("a row can use its original directory for the cached PR", prOf(join(tree, "src", "deep")), prOf(tree));
  check("gh was asked once, for the branch", asked(), ["fix/search-engine-idle-timeout"]);

  let handledInput = false;
  setImmediate(() => { handledInput = true; });
  await repr([tree]);
  check("a warm branch refresh yields to the event loop without a gh call", handledInput, true);
  await repr([tree]);
  check("a found PR is never asked for again", asked(), ["fix/search-engine-idle-timeout"]);
}

{
  moveTo(tree, "fix/something-else");
  answer("fix/something-else", [{ number: 3460, url: "u/3460", createdAt: "2026-09-02T00:00:00Z" }]);
  forgetCalls();
  await repr([tree]);
  check("the branch moving voids the answer and asks once", asked(), ["fix/something-else"]);
  check("and the row carries the new branch's PR", prOf(tree), { number: 3460, url: "u/3460" });
}

{
  const bare = worktree(main, "no-pr-yet", "migrate-fake-call-sites");
  answer("migrate-fake-call-sites", []);
  forgetPrs();
  forgetCalls();
  await repr([bare]);
  check("an empty lookup has a distinct diagnostic", prLookup(bare).lookup, "no-match");
  check("a branch with no PR yet has none to show", prOf(bare), undefined);
  check("and gh was asked", asked(), ["migrate-fake-call-sites"]);

  await repr([bare]);
  check("it is not asked again on the next sweep", asked(), ["migrate-fake-call-sites"]);

  answer("migrate-fake-call-sites", [{ number: 3470, url: "u/3470", createdAt: "2026-09-02T00:00:00Z" }]);
  await new Promise((r) => setTimeout(r, 30));
  await repr([bare]);
  check("still not, a moment later", asked(), ["migrate-fake-call-sites"]);
}

{
  const alone = checkout("passe", "line-panel-open-pr", false);
  forgetPrs();
  forgetCalls();
  await repr([alone]);
  check("a skipped remote lookup explains itself", prLookup(alone).lookup, "no-remote");
  check("a checkout with no remote is never asked about", asked(), []);
  check("and shows nothing", prOf(alone), undefined);
}

{
  const loose = join(home, "loose");
  mkdirSync(loose, { recursive: true });
  forgetPrs();
  forgetCalls();
  await repr([loose]);
  check("nor is a directory that is not a checkout", asked(), []);
}

{
  const detached = worktree(main, "detached", "x");
  writeFileSync(join(main, ".git", "worktrees", "detached", "HEAD"), "9f2a1c4e5b7d8a3f6c0e2b1d4a7f9c3e5b8d0a2f\n");
  forgetPrs();
  forgetCalls();
  await repr([detached]);
  check("nor a worktree sitting on no branch at all", asked(), []);
}

{
  forgetPrs();
  forgetCalls();
  process.env.PASSE_GH = join(home, "there-is-no-gh-here");
  await repr([tree]);
  check("with no gh on the machine, nothing is asked", asked(), []);
  check("and the row shows nothing", prOf(tree), undefined);
  process.env.PASSE_GH = gh;
}

{
  forgetPrs();
  forgetCalls();
  answer("fix/something-else", [{ number: 3460, url: "u/3460", createdAt: "2026-09-02T00:00:00Z" }]);
  await Promise.all([repr([tree]), repr([tree]), repr([tree])]);
  check("three sweeps at once are one sweep", asked(), ["fix/something-else"]);
}

{
  forgetPrs();
  forgetCalls();
  await repr([tree]);
  await repr([]);
  await repr([tree]);
  check("a tree that goes away is forgotten, and asked again if it returns", asked().length, 2);
}

{
  const view = join(home, "OrbStack");
  const settings = installMachineFixture(join(home, "task"));
  const box = join(home, "box");
  const batches = join(home, "batches");
  writeFileSync(box, `#!/bin/sh\necho batch >> ${JSON.stringify(batches)}\nexec "$@"\n`, { mode: 0o755 });
  const mount = join(view, "linux");
  writeFileSync(settings, JSON.stringify({ local: placesUnder(home), machines: { linux: { ...machineFolders, run: [box], files: mount } } }));
  const guest = worktree(checkout("vmrepo", "main"), "vm tree", "fix/in-the-vm");
  mkdirSync(join(guest, "src"));
  const vmTree = join(mount, guest);
  const subdir = join(vmTree, "src");
  answer("fix/in-the-vm", [{ number: 3480, url: "u/3480", createdAt: "2026-09-04T00:00:00Z" }]);
  forgetPrs();
  forgetCalls();
  const now = Date.now();
  await repr([vmTree, subdir], now);
  check("machine rows share one guest command and one explicit repository query without a mounted checkout", asked(), ["fix/in-the-vm"]);
  check("the guest root serves rows in subdirectories", prLookup(subdir).resolved, 3480);
  check("and its PR shows", prOf(vmTree), { number: 3480, url: "u/3480" });
  await repr([vmTree, subdir], now + 2_000);
  check("a warm line beat doesn't launch a machine command", readFileSync(batches, "utf8"), "batch\n");
  moveTo(guest, "fix/changed");
  answer("fix/changed", []);
  await repr([vmTree], now + 60_000);
  check("guest branch changes replace a cached PR on the next metadata refresh", prLookup(vmTree).lookup, "no-match");
  moveTo(guest, "fix/in-the-vm");
  await repr([vmTree], now + 120_000);

  const failed = worktree(main, "unavailable", "fix/unavailable");
  await repr([failed, vmTree]);
  const file = join(home, "pr-links.json");
  const report = prLinkReporter(file);
  const line = { sessions: [{ cwd: vmTree }], scheduled: [{ cwd: failed }], parked: [{ cwd: vmTree, pr: prOf(vmTree) }] };
  await report(line);
  const snapshot = readFileSync(file, "utf8");
  check("the report distinguishes the published badge from its lookup without exposing command output", JSON.parse(snapshot).rows, [
    { group: "sessions", cwd: vmTree, displayed: null, branch: "fix/in-the-vm", lookup: "found", resolved: 3480 },
    { group: "parked", cwd: vmTree, displayed: 3480, branch: "fix/in-the-vm", lookup: "found", resolved: 3480 },
    { group: "scheduled", cwd: failed, displayed: null, branch: "fix/unavailable", lookup: "gh-failed", resolved: null, exitCode: 1 },
  ]);
  await report(line);
  check("unchanged rows retain the same snapshot", readFileSync(file, "utf8"), snapshot);
  rmSync(settings);
}

{
  const prs = [7, 9].map(number => ({ number, url: `https://example.test/pull/${number}` }));
  const caller = { cwd: tree, sessionId: "first", taskId: "work" };
  forgetCalls();
  usePullRequests(owner => owner.taskId === "work" ? prs : []);
  await repr([tree]);
  check("a plugin replaces branch polling", asked(), []);
  check("all links and the first for legacy readers", linksFor(caller), { pr: prs[0], prs });
  check("a handoff retains the task's PRs", linksFor({ ...caller, sessionId: "next" }).prs, prs);
  check("reusing a checkout does not inherit links", linksFor({ ...caller, taskId: "other" }).prs, []);
  usePullRequests(() => [{ number: 7, url: "file:///bad" }]);
  check("unsafe plugin URLs are never shown", linksFor(caller).prs, []);
  usePullRequests(undefined);
  check("removing the plugin clears its answers", linksFor(caller).pr, undefined);
}

process.exit(fails === 0 ? 0 : 1);
