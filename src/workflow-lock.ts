import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, type Stats } from "node:fs";
import { link, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
type Step = { method: "mkdir" | "read" | "stat" | "remove"; path: string } |
  { method: "write"; path: string; text: string } | { method: "rename"; path: string; to: string } | { method: "birth"; pid: number };
type Steps<T> = Generator<Step, T, unknown>;
type Lease = { dir: string; owner: string; token: string };
let ownBirth = "";

function remembered(pid: number, birth: string): string {
  if (pid === process.pid) ownBirth = birth;
  return birth;
}

function* stale(owner: string, observed: Stats): Steps<boolean> {
  let previous;
  try { previous = JSON.parse((yield { method: "read", path: owner }) as string); }
  catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return Date.now() - observed.mtimeMs > 60_000;
  }
  if (!Number.isInteger(previous?.pid) || previous.pid <= 0) return Date.now() - observed.mtimeMs > 60_000;
  const born = yield { method: "birth", pid: previous.pid };
  return !born || (typeof previous.birth === "string" && !!previous.birth && born !== previous.birth);
}

function* acquire(folder: string, name = "workflow.lock", what = "a workflow transition"): Steps<Lease> {
  const dir = join(folder, name);
  const owner = join(dir, "owner.json");
  const reaping = join(dir, "reaping");
  try { yield { method: "mkdir", path: dir }; }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    const observed = (yield { method: "stat", path: dir }) as Stats;
    if (!(yield* stale(owner, observed))) throw new Error(`${what} is already running.`);
    yield* clearAbandoned(reaping, dir);
    yield* reserve(reaping, dir);
    const current = (yield { method: "stat", path: dir }) as Stats;
    if (current.ino !== observed.ino || current.dev !== observed.dev) throw new Error(`${what} acquired the lock during recovery.`);
    if (!(yield* stale(owner, observed))) throw new Error(`${what} is already running.`);
    yield { method: "remove", path: dir };
    yield { method: "mkdir", path: dir };
  }
  yield* reserve(reaping, dir);
  try {
    const token = randomUUID();
    const birth = yield { method: "birth", pid: process.pid };
    if (!birth) throw new Error("the workflow lock owner's process could not be identified.");
    yield { method: "write", path: owner, text: JSON.stringify({ pid: process.pid, birth, token }) };
    return { dir, owner, token };
  } finally { try { yield { method: "remove", path: reaping }; } catch {} }
}

function* clearAbandoned(reaping: string, dir: string): Steps<void> {
  let marker: Stats;
  try { marker = (yield { method: "stat", path: reaping }) as Stats; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  if (Date.now() - marker.mtimeMs <= 60_000) return;
  const aside = `${reaping}.${randomUUID()}.abandoned`;
  try { yield { method: "rename", path: reaping, to: aside }; } catch { return; }
  const moved = (yield { method: "stat", path: aside }) as Stats;
  if (moved.ino !== marker.ino || moved.dev !== marker.dev) throw new Error(`workflow lock recovery raced another recoverer; inspect ${dir}.`);
  yield { method: "remove", path: aside };
}

function* reserve(path: string, dir: string): Steps<void> {
  try { yield { method: "mkdir", path }; }
  catch { throw new Error(`workflow lock recovery or publication is already in progress; inspect ${dir}.`); }
}

function* release(lease: Lease): Steps<void> {
  try {
    const owner = JSON.parse((yield { method: "read", path: lease.owner }) as string);
    if (owner.token === lease.token) yield { method: "remove", path: lease.dir };
  } catch {}
}

function absent(pid: number): string {
  try { process.kill(pid, 0); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return ""; }
  throw new Error(`the workflow lock owner's process ${pid} could not be identified.`);
}

function syncStep(step: Step): unknown {
  switch (step.method) {
    case "mkdir": return mkdirSync(step.path);
    case "stat": return statSync(step.path);
    case "read": return readFileSync(step.path, "utf8");
    case "remove": return rmSync(step.path, { recursive: true, force: true });
    case "rename": return renameSync(step.path, step.to);
    case "birth": {
      if (step.pid === process.pid && ownBirth) return ownBirth;
      try {
        const birth = execFileSync("/bin/ps", ["-p", String(step.pid), "-o", "lstart="], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim();
        if (birth) return remembered(step.pid, birth);
      } catch {}
      return absent(step.pid);
    }
    case "write": {
      const temporary = `${step.path}.${randomUUID()}.tmp`;
      try { writeFileSync(temporary, step.text, { flag: "wx", mode: 0o600 }); linkSync(temporary, step.path); }
      finally { try { rmSync(temporary, { force: true }); } catch {} }
    }
  }
}

async function asyncStep(step: Step): Promise<unknown> {
  switch (step.method) {
    case "mkdir": return mkdir(step.path);
    case "stat": return stat(step.path);
    case "read": return readFile(step.path, "utf8");
    case "remove": return rm(step.path, { recursive: true, force: true });
    case "rename": return rename(step.path, step.to);
    case "birth": {
      if (step.pid === process.pid && ownBirth) return ownBirth;
      try {
        const birth = (await execute("/bin/ps", ["-p", String(step.pid), "-o", "lstart="], { encoding: "utf8", timeout: 5000 })).stdout.trim();
        if (birth) return remembered(step.pid, birth);
      } catch {}
      return absent(step.pid);
    }
    case "write": {
      const temporary = `${step.path}.${randomUUID()}.tmp`;
      try { await writeFile(temporary, step.text, { flag: "wx", mode: 0o600 }); await link(temporary, step.path); }
      finally { try { await rm(temporary, { force: true }); } catch {} }
    }
  }
}

function runSync<T>(steps: Steps<T>): T {
  let state = steps.next();
  while (!state.done) {
    let value: unknown;
    try { value = syncStep(state.value); }
    catch (error) { state = steps.throw(error); continue; }
    state = steps.next(value);
  }
  return state.value;
}

async function runAsync<T>(steps: Steps<T>): Promise<T> {
  let state = steps.next();
  while (!state.done) {
    let value: unknown;
    try { value = await asyncStep(state.value); }
    catch (error) { state = steps.throw(error); continue; }
    state = steps.next(value);
  }
  return state.value;
}

export function lockWorkflow(round: string): () => void {
  return lockFolder(round, "workflow.lock", "a workflow transition");
}

export function lockFolder(folder: string, name: string, what: string): () => void {
  const lease = runSync(acquire(folder, name, what));
  let released = false;
  return () => { if (!released) { released = true; runSync(release(lease)); } };
}

export async function lockWorkflowAsync(round: string): Promise<() => Promise<void>> {
  const lease = await runAsync(acquire(round));
  let released: Promise<void> | undefined;
  return () => released ??= runAsync(release(lease));
}
