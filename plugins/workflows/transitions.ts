import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Session, Ticked, Result, WorkflowTransitions, WorkflowsApi } from "passe/plugin-api";
import { host } from "./host.ts";
import { wokenOwner } from "./workflow-heir.ts";
import { forgetRetired } from "./workflow-launch.ts";
import * as workflows from "./workflow-run.ts";

type LaunchApi = WorkflowsApi["sessions"];

export async function finishPhase(source: Session, note: string, next: string | undefined, io: LaunchApi): Promise<workflows.PhaseEnd> {
  if (workflows.advancesOnEnd(source, next)) {
    const missing = missingWorktreeForNextPhase(source.cwd, io);
    if (missing) return { ok: false, why: missing };
  }
  const ended = workflows.phaseDone(source, note, next);
  if (!ended.ok || ended.final || ended.deferred) return ended;
  if (host.heldByRequest(source)) return { ...ended, note: `${ended.note} A request window is open, so the next phase starts once it is answered and this session ends its turn.` };
  const moved = await io.handoff(source, { advance: true, retireAfterTurn: true });
  return moved.ok ? { ok: true, final: false, note: moved.note } : { ok: false, why: `the phase is done, but the next phase did not start: ${moved.why}` };
}

function missingWorktreeForNextPhase(cwd: string, io: LaunchApi): string | undefined {
  if (!existsSync(cwd)) {
    return `the worktree ${cwd} is gone, so the next phase cannot start. If the task is finished, run \`passe task done --message <file.md>\` in the background instead.`;
  }
  try {
    io.validate(cwd);
  } catch (e) {
    return `the next phase cannot start in ${cwd}: ${error(e)} If the task is finished, run \`passe task done --message <file.md>\` in the background instead.`;
  }
  return undefined;
}

export function canRetire(round: string, source: workflows.Identity, successor: Session, io: LaunchApi): boolean {
  const run = workflows.read(round);
  return run?.status === "running" && io.sameRun(successor, run.owner) && (!source.address || io.sameRun(source, run.retiring));
}

export async function tickRuns(sessions: Session[], io: LaunchApi, current: () => boolean = () => true, candidates?: readonly workflows.Run[], sessionsReadAt = Infinity, transitions?: WorkflowTransitions): Promise<Ticked[]> {
  const results: Ticked[] = [];
  let awayByCwd: Map<string, workflows.Away> | undefined;
  for (const found of candidates ?? workflows.runs()) {
    if (!current()) break;
    if (!found.phases.length || found.status === "completed" || found.status === "routing") continue;
    if (found.status === "parked" && !found.pending && !sessions.some(s => workflows.woken(found, s))) {
      if (await workflows.lockedSince(found) === undefined) continue;
      if (!current()) break;
    }
    let release: (() => Promise<void>) | undefined;
    let run: workflows.Run | undefined;
    let advance: Session | undefined;
    try {
      try { release = await workflows.lockAsync(found); }
      catch (e) {
        const since = await workflows.lockedSince(found);
        if (since !== undefined && Date.now() - since > io.timeout + 60_000) results.push({ ok: false, why: `${found.name}: ${error(e)}`, stuck: { round: found.round, since } });
        continue;
      }
      if (!current()) break;
      run = await workflows.readAsync(found.round);
      if (!run) continue;
      if (!current()) break;
      if (run.pending) {
        const p = run.pending;
        const source = sessions.find((s) => workflows.matches(s, p.source));
        if (source && host.heldForHandoff(source)) continue;
        if (!p.target) {
          const target = io.window(p);
          if (!target) {
            if (run.status === "blocked") {
              workflows.abandon(run);
              continue;
            }
            throw new Error("the interrupted workflow launch has no identifiable target; inspect the source session.");
          }
          workflows.targeted(run, target);
        }
        const target = sessions.find((s) => s.address === p.target && s.cwd === p.cwd && s.agent === workflows.successor(run!, p).agent &&
          s.status !== "starting" && (p.ready ? workflows.matches(s, run!.owner) : host.isHost(p.target) ? s.host?.phase === "ready" && !s.sessionId.startsWith("record:") : io.received(s, p.prompt)));
        if (!target && p.ready) {
          workflows.settled(run, source || host.isHost(p.source.address) ? p.source : undefined);
          results.push({ ok: true, note: `${run.name}: the handoff to ${p.target} had finished; the workflow is running again.` });
          continue;
        }
        if (!target && run.status === "blocked" && run.why && host.isHost(p.target)) continue;
        if (!target) throw new Error(`workflow successor ${p.target} is not ready; the source is kept and no duplicate will be launched.`);
        if (!p.ready) workflows.ready(run, target);
        io.recordSuccessor(run.round, run.log, p.source, target);
        workflows.settled(run, p.source.address ? p.source : undefined);
        await release();
        release = undefined;
        const result = transitions ? await transitions.retire(run.round, p.source, target, true) : io.retire(p.source, target);
        if (result.ok) io.recordRetired(run.log, p.source, target);
        if (result.ok && p.source.address) forgetRetired(run, p.source);
        results.push(result.ok ? result : io.leftOpen(target, result.why));
      } else if (run.status === "running" || run.status === "parked" || (run.status === "blocked" && run.orphaned)) {
        const owner = sessions.find((s) => workflows.matches(s, run!.owner));
        const away = owner || run.status === "parked" || !run.owner ? undefined : (awayByCwd ??= io.awayWorktrees()).get(run.owner.cwd);
        const listCurrent = !owner && (run.status === "parked" || !await workflows.writtenSince(run, sessionsReadAt));
        const source = owner ?? (!away && listCurrent ? sessions.find((s) => s.status !== "starting" && workflows.woken(run!, s)) : undefined);
        if (!source) {
          if (away) workflows.park(run, away);
          else if (run.status === "running" && listCurrent) workflows.orphan(run);
          continue;
        }
        if (run.status === "running" && owner) workflows.repin(run, source);
        else workflows.adopt(run, source);
        if (run.retiring) {
          const retiring = run.retiring;
          const busy = run.retireAfterTurn && sessions.find((s) => workflows.matches(s, retiring));
          if (busy && !host.betweenTurns(busy)) continue;
          const forward = !!run.retireAfterTurn;
          if (forward) workflows.turnEnded(run);
          await release();
          release = undefined;
          const result = transitions ? await transitions.retire(run.round, retiring, source, forward) : io.retire(retiring, source, forward);
          if (result.ok) {
            io.recordRetired(run.log, retiring, source);
            forgetRetired(run, retiring);
          }
          continue;
        }
        if (host.heldForAnswer(source) || !workflows.completed(run) || !host.betweenTurns(source)) continue;
        if (run.index === run.phases.length - 1 && run.next === undefined) {
          workflows.finish(run);
          results.push({ ok: true, note: `workflow ${run.name} completed.` });
        } else advance = source;
      }
    } catch (e) {
      if (run && release) workflows.block(run, error(e));
      results.push({ ok: false, why: error(e) });
    } finally { await release?.(); }
    if (advance && run && current()) results.push(await (transitions ? transitions.advance(run.round, run.index, advance) : io.handoff(advance, { advance: true })));
  }
  return results;
}

export function retryRun(round: string, io: LaunchApi, expectedAddress?: string): Result {
  const found = workflows.read(round);
  if (!found) return { ok: false, why: `there is no workflow in ${round}.` };
  let release: () => void;
  try { release = workflows.lock(found); } catch (e) { return { ok: false, why: error(e) }; }
  try {
    const run = workflows.read(round)!;
    const p = run.pending;
    if (expectedAddress && expectedAddress !== p?.target) return { ok: false, why: "The pending successor has changed." };
    const next = workflows.retryPhaseBeforeLaunch(run);
    if (run.status !== "blocked" || (!p && !next) || p?.ready) return { ok: false, why: `workflow ${run.name} has no stuck handoff to retry; it is ${run.status}.` };
    if (!existsSync(join(run.round, "worktree"))) return { ok: false, why: `workflow ${run.name} never started its first session; inspect the task before starting it again.` };
    const sessions = io.sessions();
    const owner = sessions.find((s) => workflows.matches(s, run.owner)) ?? wokenOwner(run.owner, sessions, host.allRecords());
    if (!owner) return { ok: false, why: `the session that owns workflow ${run.name} is not running; nothing was retried.` };
    if (!p) {
      if (!owner.address || host.leftPaneOf(owner) || sessions.some(s => s !== owner && s.cwd === owner.cwd)) return { ok: false, why: "Cannot confirm the owner is the only session in the worktree; nothing was retried." };
      io.validate(owner.cwd);
      workflows.adopt(run, owner);
      return { ok: true, note: `workflow ${run.name}: passe will start phase ${next} from the completed phase.` };
    }
    const target = p.target ?? io.window(p);
    if (target) io.closeUnstarted(target, () => workflows.successor(run, p).agent);
    delete run.pending;
    workflows.adopt(run, owner);
    const moving = workflows.completed(run) ? `passe starts phase ${run.phases[p.index].name} again` : `phase ${run.phases[run.index].name} continues in its session`;
    return { ok: true, note: `workflow ${run.name}: the stuck handoff was cleared; ${moving}.` };
  } catch (e) { return { ok: false, why: error(e) }; }
  finally { release(); }
}

function error(e: unknown): string {
  const stderr = (e as { stderr?: Buffer })?.stderr?.toString().trim();
  return stderr || (e instanceof Error ? e.message : String(e));
}
