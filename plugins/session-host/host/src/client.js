import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claim, confirmWorker, keptExit, launchTrace, location, mark, offline, recordWorkerEnd, reserveWorker, save, stored } from './store.js';
import { SPEC_LIMIT } from './spec.js';
import { runHasProcess } from './processes.js';
import { FRAME_LIMIT, receive, verifyPeer, write } from './wire.js';

const worker = fileURLToPath(new URL('./worker.js', import.meta.url));
const deadline = 8000;

export function connect(id, { onEvent = () => {}, onClose = () => {} } = {}) {
  const run = location(id);
  return new Promise((resolve, reject) => {
    const socket = createConnection(run.socket);
    const timer = setTimeout(() => socket.destroy(new Error('Connection timed out')), deadline);
    const pending = new Map();
    let next = 0;
    socket.on('error', reject);
    socket.once('close', () => {
      clearTimeout(timer);
      reject(new Error('Connection closed before the session host connected'));
      const error = Object.assign(new Error('Connection closed; operation outcome unknown'), { uncertain: true });
      for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
      pending.clear();
      onClose();
    });
    socket.once('connect', () => {
      try { verifyPeer(socket); } catch (error) { socket.destroy(error); return; }
      clearTimeout(timer);
      receive(socket, FRAME_LIMIT, frame => {
        if (frame.v !== 1 || frame.run !== id) throw new Error('Unexpected response address or version');
        if (frame.event) { onEvent(frame.event); return; }
        const entry = pending.get(frame.request);
        if (!entry) throw new Error('Unexpected response');
        pending.delete(frame.request);
        clearTimeout(entry.timer);
        if (frame.error) entry.reject(new Error(frame.error)); else entry.resolve(frame.result);
      }, error => socket.destroy(error));
      resolve({
        close: () => socket.destroy(),
        request(op, args = {}) {
          return new Promise((resolve, reject) => {
            if (socket.destroyed) throw new Error('Connection closed');
            const request = ++next;
            const timer = setTimeout(() => socket.destroy(new Error('Request timed out')), deadline);
            pending.set(request, { resolve, reject, timer });
            try { write(socket, { v: 1, run: id, request, op, args }); }
            catch (error) { clearTimeout(timer); pending.delete(request); reject(error); }
          });
        }
      });
    });
  });
}

export async function call(id, op, args) {
  const client = await connect(id);
  try { return await client.request(op, args); } finally { client.close(); }
}

function traced(run, state) {
  return ['launch-error', 'outcome-unknown'].includes(state.phase) ? { ...state, launch: launchTrace(run) } : state;
}

export async function inspect(id) {
  const run = location(id);
  try { return await call(id, 'status'); } catch { return keptExit(run) ?? traced(run, offline(stored(run))); }
}

function failBeforeWorker(run, reason) {
  if (!reserveWorker(run)) return;
  const failure = { phase: 'launch-error', reason };
  save(run, failure);
  return traced(run, failure);
}

function failAbandonedWorker(run, reason) {
  if (stored(run).phase !== 'claimed' || !confirmWorker(run)) return;
  const failure = { phase: 'launch-error', reason };
  save(run, failure);
  return traced(run, failure);
}

function failEndedWorker(run) {
  if (stored(run).phase !== 'claimed') return;
  const { exitCode, signal } = launchTrace(run);
  if (exitCode === undefined && signal === undefined) return;
  if (runHasProcess(run.id)) return;
  const failure = { phase: 'launch-error', reason: 'The session host stopped before it recorded the session' };
  save(run, failure);
  return traced(run, failure);
}

export async function seal(id) {
  const run = location(id);
  const reason = 'Launch interrupted before the worker started';
  return failBeforeWorker(run, reason) ?? failAbandonedWorker(run, reason) ?? failEndedWorker(run) ?? inspect(id);
}

function startWorker(run, input) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [worker, run.id], {
      detached: true, env: { ...process.env, SESSION_HOST_STATE: dirname(run.dir) }, stdio: ['pipe', 'pipe', 'ignore']
    });
    if (child.pid) mark(run, 'worker-spawned');
    const timer = setTimeout(finish, deadline);
    function finish() {
      clearTimeout(timer);
      child.stdout.destroy();
      child.stdin.destroy();
      resolve();
    }
    child.once('error', error => { recordWorkerEnd(run, { error: error.code }); failBeforeWorker(run, 'Worker did not start'); finish(); });
    child.once('exit', (exitCode, signal) => {
      try { if (['claimed', 'launch-error'].includes(stored(run).phase)) recordWorkerEnd(run, { exitCode, signal }); }
      finally { finish(); }
    });
    child.stdin.on('error', () => {});
    child.stdout.on('error', finish).once('data', finish);
    child.stdin.end(input, error => { if (!error) mark(run, 'spec-sent'); });
    child.unref();
  });
}

export async function launch(id, spec) {
  const run = location(id);
  if (stored(run).phase !== 'unknown-run') return inspect(id);
  const input = JSON.stringify(spec);
  if (!input || Buffer.byteLength(input) > SPEC_LIMIT) throw new Error('Invalid or oversized spec; pass large prompts via an agent-supported file');
  if (!claim(run)) return inspect(id);
  try { await startWorker(run, input); }
  catch (error) {
    recordWorkerEnd(run, { error: error?.code });
    failBeforeWorker(run, 'Worker did not start');
  }
  return inspect(id);
}
