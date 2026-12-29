import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { dirname } from 'node:path';
import { setPriority } from 'node:os';
import pty from 'node-pty';
import { retry } from './retry.js';
import { Screen } from './screen.js';
import { launchOptions, size } from './spec.js';
import { dropExit, keepExit, reserve, reserveExit, save, uuid } from './store.js';
import { REQUEST_LIMIT, receive, verifyPeer, write } from './wire.js';

const EXIT_SAVE_ATTEMPTS = 8;

const { stopGroup } = createRequire(import.meta.url)('../build/Release/peer.node');

export async function host(run, spec, spawned) {
  const { file, args, options } = launchOptions(spec);
  options.env.SESSION_HOST_RUN = run.id;
  options.env.SESSION_HOST_STATE = dirname(run.dir);
  setPriority(0, 0);
  const sockets = new Set();
  const viewers = new Set();
  let controller, renderTimer, child, state;
  let exiting = false;
  let readyReported = false;
  let cancelReady;
  const screen = await Screen.create(options, bytes => { if (!exiting) child?.write(bytes); });
  let seq = 0;
  const envelope = { v: 1, run: run.id };
  const event = (socket, value) => write(socket, { ...envelope, event: value });
  function broadcast(value) {
    seq++;
    for (const socket of viewers) event(socket, { ...value, seq });
  }
  function show(next) {
    state = next;
    broadcast({ type: 'state', state });
  }
  function transition(next) {
    save(run, next);
    show(next);
  }
  function saveReady() {
    if (exiting || state.ready || state.phase !== 'started') return;
    transition({ ...state, phase: 'ready', ready: true });
  }
  function saveExit() {
    try { save(run, state); }
    catch (error) { keepExit(run, state); throw error; }
    dropExit(run);
  }
  function close() {
    server.close();
    for (const socket of sockets) { socket.end(); socket.setTimeout(1000, () => socket.destroy()); }
    screen.dispose();
  }
  function render() {
    clearTimeout(renderTimer);
    renderTimer = undefined;
    if (viewers.size) broadcast({ type: 'screen', screen: screen.snapshot() });
  }
  function changed() {
    if (viewers.size && !renderTimer) renderTimer = setTimeout(render, 32);
  }
  function dispatch(socket, op, args) {
    if (op === 'status') return state;
    if (op === 'attach') {
      if (args.control && controller && !controller.destroyed && controller !== socket) throw new Error('Another viewer has control');
      if (args.control) controller = socket;
      if (renderTimer) render();
      viewers.add(socket);
      event(socket, { type: 'snapshot', seq, screen: screen.snapshot(), state });
      return { control: controller === socket };
    }
    if (op === 'release') {
      if (controller === socket) controller = undefined;
      return { control: false };
    }
    if (exiting) throw new Error('Process is exiting');
    if (op === 'stop') {
      if (state.phase === 'stopping') return state;
      if (!stopGroup(child.fd, child.pid)) return { ...state, stop: 'unverified', cleanup: 'unverified' };
      show({ ...state, phase: 'stopping', ready: readyReported, cleanup: 'unverified' });
      try { save(run, state); } catch {}
      return state;
    }
    if (state.phase === 'stopping') throw new Error('Stop requested');
    if (op === 'ready') {
      readyReported = true;
      cancelReady ??= retry(saveReady);
      return state;
    }
    if (!controller || socket !== controller) throw new Error('Viewer does not control this run');
    if (op === 'resize') {
      const { cols, rows } = size(args.cols, args.rows);
      child.resize(cols, rows);
      screen.term.resize(cols, rows);
      changed();
      return { cols, rows };
    }
    if (op === 'input') {
      if (typeof args.data !== 'string') throw new Error('Expected input text');
      child.write(args.data);
      return { written: true };
    }
    if (op === 'message') {
      const id = uuid(args.id);
      if (typeof args.text !== 'string' || !args.text.length || /[\x00-\x09\x0b-\x1f\x7f-\x9f]/u.test(args.text)) throw new Error('Expected plain message text');
      if (!screen.term.hasBracketedPaste()) throw new Error('Agent has not enabled bracketed paste');
      if (reserve(run.dir, `message-${id}`)) child.write(`\x1b[200~${args.text}\x1b[201~\r`);
      return { id, delivery: 'unconfirmed' };
    }
    throw new Error('Unsupported request');
  }
  const server = createServer(socket => {
    socket.on('error', () => {});
    try { verifyPeer(socket); } catch { socket.destroy(); return; }
    sockets.add(socket);
    socket.once('close', () => {
      sockets.delete(socket);
      viewers.delete(socket);
      if (controller === socket) controller = undefined;
    });
    receive(socket, REQUEST_LIMIT, frame => {
      if (frame.v !== 1 || frame.run !== run.id || !Number.isSafeInteger(frame.request)) throw new Error('Wrong address, version or request');
      const reply = { ...envelope, request: frame.request };
      let result;
      try { result = dispatch(socket, frame.op, frame.args ?? {}); }
      catch (error) { write(socket, { ...reply, error: error.message }); return; }
      write(socket, { ...reply, result });
    }, () => socket.destroy());
  });
  server.listen(run.socket);
  await once(server, 'listening');
  child = pty.spawn(file, args, options);
  spawned();
  child.onData(data => {
    screen.term.write(data);
    changed();
  });
  try { transition({ phase: 'started', ready: false, hostPid: process.pid, pid: child.pid }); }
  catch (error) {
    exiting = true;
    state = { phase: 'outcome-unknown', reason: 'Stopping a session that could not be recorded' };
    const exited = new Promise(resolve => child.onExit(resolve));
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    await exited;
    throw error;
  }
  reserveExit(run);
  child.onExit(({ exitCode, signal }) => {
    exiting = true;
    cancelReady?.();
    if (renderTimer) render();
    show({ ...state, phase: 'ended', ready: readyReported, exitCode, signal: signal || null, cleanup: 'unverified' });
    retry(saveExit, { attempts: EXIT_SAVE_ATTEMPTS, finished: close });
  });
}
