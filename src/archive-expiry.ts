import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, renameSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { heldCheckout, type Checkout } from "./archive-checkout.ts";
import { binary, run, runGit } from "./git.ts";
import { onMachine, runWords } from "./machine.ts";

export type Dispose = (path: string) => Promise<void>;

const removedPrefix = "passe-removed-";
const unfinished = ["modules", "rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"];

export async function whyCheckoutStays(record: Checkout & { head: string; headRef: string }): Promise<string | undefined> {
  const git = binary();
  if (!git) return "no git on this machine that passe can find.";
  const { registration, held } = heldCheckout(record);
  const found = unfinished.find(name => existsSync(join(registration, name)));
  if (found) return `its registration holds ${found}.`;
  if (existsSync(join(held, ".gitmodules"))) return "it has submodules.";

  const pinned = await runGit(git, record.main, ["rev-parse", "--verify", "--quiet", `${record.headRef}^{commit}`]);
  if (!pinned.ok || pinned.out.trim() !== record.head) return "its commit is not held in the repository.";

  const inside = (...args: string[]) => runGit(git, held, ["--no-optional-locks", "-c", "core.fsmonitor=false", "--git-dir", registration, "--work-tree", held, ...args]);
  const head = await inside("rev-parse", "--verify", "HEAD^{commit}");
  if (!head.ok || head.out.trim() !== record.head) return "its HEAD is not the archived commit.";
  const staged = await inside("ls-files", "--stage", "-z");
  if (!staged.ok || staged.out.split("\0").some(entry => entry.startsWith("160000 "))) return "it has nested repositories.";
  const flags = await inside("ls-files", "-v", "-z");
  if (!flags.ok || flags.out.split("\0").some(entry => /^[a-zS]/.test(entry))) return "Git was told to overlook changes in some of its files.";
  const status = await inside("status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none");
  if (!status.ok) return "Git could not read its status.";
  return status.out.trim() ? "it has uncommitted files." : undefined;
}

export async function removeCheckout(registration: string, trash: Dispose): Promise<void> {
  if (!onMachine(registration)) return trash(registration);
  const aside = join(dirname(dirname(registration)), `${removedPrefix}${basename(registration)}-${randomUUID()}`);
  renameSync(registration, aside);
  await removeFolder(aside);
}

export async function clearRemoved(mains: Iterable<string>): Promise<void> {
  for (const main of mains) {
    let names: string[];
    try { names = readdirSync(join(main, ".git")); } catch { continue; }
    for (const name of names) if (name.startsWith(removedPrefix)) await removeFolder(join(main, ".git", name));
  }
}

async function removeFolder(path: string): Promise<void> {
  const at = onMachine(path);
  if (!at) return rm(path, { recursive: true, force: true });
  const [bin, ...args] = runWords(at.machine, ["rm", "-rf", "--", at.inside]);
  const ran = await run(bin!, args);
  if (!ran.ok) process.stderr.write(`passe: ${path} is not fully removed yet: ${ran.err}\n`);
}
