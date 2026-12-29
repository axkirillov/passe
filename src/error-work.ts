import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { atomic } from "./atomic.ts";
import type { ActivityUpdate, ActivityWorker } from "./plugin-api.ts";

export type OpenError = { key: string; error: string; title: string; target?: string; detail?: string; worker?: ActivityWorker };
export type ErrorClaim = { error: string; worktree: string; at: number; task?: string; sessionId?: string };
export type WorkingSession = { sessionId: string; worktree: string; task?: string; address?: string };

const launchGraceMs = 2 * 60_000;

export function errorKey(error: string): string {
  return createHash("sha256").update(error).digest("hex").slice(0, 8);
}

const directory = (home: string) => join(home, "error-work");
const openFile = (home: string) => join(directory(home), "open.json");
const claimsDir = (home: string) => join(directory(home), "claims");
const claimFile = (home: string, error: string) => join(claimsDir(home), `${errorKey(error)}.json`);

function parsed(file: string): unknown {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; }
}

const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;

function isOpenError(value: unknown): value is OpenError {
  if (!value || typeof value !== "object") return false;
  const { key, error, title } = value as Record<string, unknown>;
  return text(key) && text(error) && typeof title === "string";
}

function isClaim(value: unknown): value is ErrorClaim {
  if (!value || typeof value !== "object") return false;
  const { error, worktree, at, task, sessionId } = value as Record<string, unknown>;
  return text(error) && text(worktree) && typeof at === "number" && (text(task) || text(sessionId));
}

export function readOpenErrors(home: string): OpenError[] {
  const value = parsed(openFile(home));
  return Array.isArray(value) ? value.filter(isOpenError) : [];
}

export function claimError(home: string, claim: ErrorClaim): void {
  atomic(claimFile(home, claim.error), JSON.stringify(claim) + "\n");
}

export function readClaims(home: string): ErrorClaim[] {
  let names: string[];
  try { names = readdirSync(claimsDir(home)); } catch { return []; }
  return names.filter(name => name.endsWith(".json")).map(name => parsed(join(claimsDir(home), name))).filter(isClaim);
}

function workerOf(claim: ErrorClaim, sessions: readonly WorkingSession[], now: number): ActivityWorker | undefined {
  const session = sessions.find(one => claim.task ? one.task === claim.task : one.sessionId === claim.sessionId);
  if (session) return { name: session.worktree, ...(session.address ? { pane: session.address } : {}) };
  return now - claim.at < launchGraceMs ? { name: claim.worktree } : undefined;
}

const sameWorker = (a?: ActivityWorker, b?: ActivityWorker) => a?.name === b?.name && a?.pane === b?.pane;

export function errorWork(home: () => string, send: (update: ActivityUpdate) => void, now: () => number = Date.now) {
  const open = new Map<string, ActivityUpdate & { error: string }>();
  let sessions: readonly WorkingSession[] = [];
  let claims: ErrorClaim[] = [];
  let saved: string | undefined;

  function workerFor(error: string): ActivityWorker | undefined {
    const claim = claims.find(one => one.error === error);
    return claim && workerOf(claim, sessions, now());
  }

  function save() {
    const listed = [...open.values()].map(({ error, title, target, detail, worker }) => ({ key: errorKey(error), error, title, target, detail, worker }));
    const next = JSON.stringify(listed);
    if (next === saved) return;
    try {
      atomic(openFile(home()), next + "\n");
      saved = next;
    } catch (error) {
      process.stderr.write(`passe: the open errors were not saved: ${String(error)}\n`);
    }
  }

  function annotate() {
    for (const [id, item] of open) {
      const worker = workerFor(item.error);
      if (sameWorker(worker, item.worker)) continue;
      const { worker: _, ...rest } = item;
      const next = { ...rest, ...(worker ? { worker } : {}) };
      open.set(id, next);
      send(next);
    }
    save();
  }

  function prune() {
    const errors = new Set([...open.values()].map(item => item.error));
    claims = claims.filter(claim => {
      if (errors.has(claim.error) || workerOf(claim, sessions, now())) return true;
      rmSync(claimFile(home(), claim.error), { force: true });
      return false;
    });
  }

  return {
    show(update: ActivityUpdate) {
      if (update.gone || update.state !== "attention" || !update.error) {
        open.delete(update.id);
        send(update);
      } else {
        const worker = workerFor(update.error);
        const item = { ...update, error: update.error, ...(worker ? { worker } : {}) };
        open.set(update.id, item);
        send(item);
      }
      save();
    },
    dismissed(id: string) {
      open.delete(id);
      save();
    },
    isOpen: (id: string) => open.has(id),
    started(claim: ErrorClaim) {
      claimError(home(), claim);
      claims = [...claims.filter(one => one.error !== claim.error), claim];
      annotate();
    },
    refresh(running: readonly WorkingSession[]) {
      sessions = running;
      claims = readClaims(home());
      prune();
      annotate();
    },
    finished(task: string) {
      for (const claim of readClaims(home())) {
        if (claim.task !== task) continue;
        rmSync(claimFile(home(), claim.error), { force: true });
        claims = claims.filter(one => one.error !== claim.error);
        for (const [id, item] of open) {
          if (item.error !== claim.error || item.action) continue;
          open.delete(id);
          send({ id, state: "attention", title: "", gone: true });
        }
      }
      annotate();
    },
    reset() {
      open.clear();
      claims = readClaims(home());
      save();
    },
  };
}
