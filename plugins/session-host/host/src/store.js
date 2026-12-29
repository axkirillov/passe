import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export function uuid(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)) throw new Error('Expected a lowercase UUID');
  return value;
}

function privateDirectory(path) {
  mkdirSync(path, { mode: 0o700, recursive: true });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== process.geteuid() || (stat.mode & 0o077)) throw new Error(`Not an owner-only directory: ${path}`);
}

export function location(id) {
  uuid(id);
  const root = resolve(process.env.SESSION_HOST_STATE || join(homedir(), '.local/state/passe-session-host'));
  privateDirectory(root);
  const namespace = createHash('sha256').update(root).digest('hex').slice(0, 16);
  const sockets = `/tmp/psh-${process.geteuid()}-${namespace}`;
  privateDirectory(sockets);
  return { id, dir: join(root, id), socket: join(sockets, id) };
}

function syncDirectory(path) {
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function reserve(dir, name) {
  try { mkdirSync(join(dir, name), { mode: 0o700 }); }
  catch (error) { if (error.code === 'EEXIST') return false; throw error; }
  syncDirectory(dir);
  return true;
}

export function claim(run) {
  return reserve(dirname(run.dir), run.id);
}

export function reserveWorker(run) {
  return stored(run).phase === 'claimed' && reserve(run.dir, 'worker');
}

export function confirmWorker(run) {
  return reserve(run.dir, 'stage-worker-reserved');
}

export function save(run, state) {
  const tmp = join(run.dir, randomUUID());
  try {
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flag: 'wx', flush: true });
    renameSync(tmp, join(run.dir, 'state.json'));
  } catch (error) {
    try { rmSync(tmp, { force: true }); } catch {}
    throw error;
  }
  syncDirectory(run.dir);
}

const EXIT_BYTES = 1024;
const exitFile = run => `${run.socket}.exit`;

export function reserveExit(run) {
  try { writeFileSync(exitFile(run), ' '.repeat(EXIT_BYTES), { mode: 0o600, flag: 'wx', flush: true }); } catch {}
}

export function keepExit(run, state) {
  try { writeFileSync(exitFile(run), JSON.stringify(state).padEnd(EXIT_BYTES), { mode: 0o600, flag: 'r+', flush: true }); } catch {}
}

export function dropExit(run) {
  try { rmSync(exitFile(run), { force: true }); } catch {}
}

export function keptExit(run) {
  try {
    const state = JSON.parse(readFileSync(exitFile(run), 'utf8'));
    return state.phase === 'ended' ? state : undefined;
  } catch {}
}

export function stored(run) {
  try { return JSON.parse(readFileSync(join(run.dir, 'state.json'), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try { lstatSync(run.dir); }
    catch (missing) { if (missing.code === 'ENOENT') return { phase: 'unknown-run' }; throw missing; }
    return { phase: 'claimed' };
  }
}

export const STAGES = ['run-reserved', 'worker-spawned', 'spec-sent', 'worker-reserved', 'spec-read', 'host-loaded'];

export function mark(run, stage) {
  if (!STAGES.includes(stage)) throw new Error('Unknown launch stage');
  try { reserve(run.dir, `stage-${stage}`); } catch {}
}

export function recordWorkerEnd(run, end) {
  const clean = {};
  if (Number.isInteger(end.exitCode)) clean.exitCode = end.exitCode;
  if (typeof end.signal === 'string' && /^SIG[A-Z0-9]+$/.test(end.signal)) clean.signal = end.signal;
  if (end.error !== undefined) clean.error = typeof end.error === 'string' && /^E[A-Z0-9]+$/.test(end.error) ? end.error : 'unknown';
  try { writeFileSync(join(run.dir, 'worker-end.json'), JSON.stringify(clean), { mode: 0o600, flag: 'wx', flush: true }); } catch {}
}

export function launchTrace(run) {
  const done = STAGES.filter(stage => stage === 'run-reserved' || existsSync(join(run.dir, `stage-${stage}`)));
  const trace = { stage: done.at(-1) };
  try {
    const end = JSON.parse(readFileSync(join(run.dir, 'worker-end.json'), 'utf8'));
    if (Number.isInteger(end.exitCode)) trace.exitCode = end.exitCode;
    if (typeof end.signal === 'string' && /^SIG[A-Z0-9]+$/.test(end.signal)) trace.signal = end.signal;
    if (typeof end.error === 'string' && /^(E[A-Z0-9]+|unknown)$/.test(end.error)) trace.error = end.error;
  } catch {}
  return trace;
}

export function offline(state) {
  return ['ended', 'launch-error', 'unknown-run'].includes(state.phase) ? state : { phase: 'outcome-unknown' };
}
