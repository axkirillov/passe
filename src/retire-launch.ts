import { copyFileSync, existsSync, mkdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { slug } from "./about.ts";
import { retainCheckout } from "./archive-checkout.ts";
import { checkFirstLaunch, exitedBeforeReady, taskRound, waitingForFirstLaunch, type FirstLaunch } from "./first-launch.ts";
import type { Runtime } from "./lifecycle.ts";
import { claimed } from "./log.ts";
import { logAtDir } from "./paths.ts";
import { replaces } from "./round-inventory.ts";
import { inspectHost } from "./session-host.ts";
import { recordDir } from "./session-record.ts";
import { lockWorkflow } from "./workflow-lock.ts";
import { completed as phaseDone, read, skipAllPhases } from "./workflow-run.ts";
import { baseBranch, git } from "./worktree.ts";

export type Retirement = { ok: false; why: string } | { ok: true; note: string; trash: string };

export function retireLaunch(first: FirstLaunch, replacement: string, io: Runtime): Retirement {
  let release: (() => void) | undefined;
  let releaseReplacement: (() => void) | undefined;
  try {
    const round = taskRound(first.task);
    const later = taskRound(replacement);
    release = lockWorkflow(round);
    releaseReplacement = lockWorkflow(later);
    const run = read(round);
    const completed = read(later);
    if (!run || !completed || !replaces(run, completed) || run.completed.length || run.retiring || phaseDone(run)) {
      throw new Error("Cannot confirm a later completed workflow with the same request.");
    }
    const { cwd, latest, pane } = checkFirstLaunch(first.task, first.record, attempt => waitingForFirstLaunch(run, attempt), io);
    if (first.round !== round || pane !== first.pane || cwd !== first.cwd || latest.state !== "ended" || !exitedBeforeReady(latest.run.hostExit) ||
        !exitedBeforeReady(inspectHost(pane))) {
      throw new Error("The original host and record must confirm an exit before readiness.");
    }
    const branch = `feat/${basename(cwd)}`;
    const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
    const registration = git(cwd, "rev-parse", "--absolute-git-dir");
    const main = dirname(common);
    if (common !== join(main, ".git") || dirname(registration) !== join(common, "worktrees") ||
        git(cwd, "symbolic-ref", "HEAD") !== `refs/heads/${branch}` ||
        git(cwd, "status", "--porcelain", "--ignored", "--untracked-files=all", "--ignore-submodules=none")) {
      throw new Error("The checkout must be clean, including ignored files, and on its original branch.");
    }
    const head = git(cwd, "rev-parse", "HEAD");
    if (git(cwd, "merge-base", head, baseBranch(main)) !== head) throw new Error("The branch has commits outside the default branch.");
    const trash = join(common, `passe-retired-${latest.id}`);
    const archive = join(round, "superseded");
    const ended = join(round, "ended.md");
    const note = `Superseded by ${replacement}. The first session at ${pane} exited before readiness.`;
    if (existsSync(trash) || claimed(cwd) !== first.task || existsSync(join(recordDir(latest.id), "report.json")) ||
        (latest.transcript && existsSync(latest.transcript)) || existsSync(join(round, "worktree"))) {
      throw new Error("The checkout is no longer available for retirement.");
    }
    retainCheckout({ cwd, main, key: latest.id, admin: basename(registration) }, () => {
      const moved: [string, string][] = [];
      function move(from: string, to: string) {
        renameSync(from, to);
        moved.push([from, to]);
      }
      mkdirSync(archive);
      let marked = false;
      try {
        const state = join(round, "workflow-state.json");
        const saved = join(archive, "workflow-state.json");
        copyFileSync(state, saved);
        moved.push([state, saved]);
        writeFileSync(ended, `# Superseded launch\n\n${note}\n\nWorktree: ${cwd}\nBranch: ${branch} at ${head}\n`, { flag: "wx" });
        marked = true;
        skipAllPhases(run);
        move(join(round, "failed.md"), join(archive, "failed.md"));
        const handoff = join(round, "handoff-failed");
        if (existsSync(handoff)) move(handoff, join(archive, "handoff-failed"));
        move(join(logAtDir(), slug(cwd)), join(archive, "claim"));
        move(registration, trash);
        if (git(main, "rev-parse", `refs/heads/${branch}`) !== head) throw new Error("The branch changed during retirement.");
        git(main, "branch", "-d", "--", branch);
      } catch (error) {
        for (const [from, to] of moved.reverse()) renameSync(to, from);
        if (marked) unlinkSync(ended);
        rmdirSync(archive);
        throw error;
      }
    });
    return { ok: true, note, trash };
  } catch (error) {
    return { ok: false, why: error instanceof Error ? error.message : String(error) };
  } finally {
    releaseReplacement?.();
    release?.();
  }
}
