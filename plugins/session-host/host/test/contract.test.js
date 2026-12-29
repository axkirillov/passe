import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { fork, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import headless from '@xterm/headless';
import { call, connect, inspect, launch, seal } from '../src/client.js';
import { runHasProcess } from '../src/processes.js';
import { retry } from '../src/retry.js';
import { claim, keptExit, launchTrace, location, mark, recordWorkerEnd, reserve, save, stored } from '../src/store.js';

const root = mkdtempSync(join(tmpdir(), 'session-host-contract-'));
process.env.SESSION_HOST_STATE = root;
const sockets = dirname(location(randomUUID()).socket);
after(() => { rmSync(root, { recursive: true }); rmSync(sockets, { recursive: true }); });
const agent = fileURLToPath(new URL('./agent.js', import.meta.url));
const cli = fileURLToPath(new URL('../bin/session-host.js', import.meta.url));
const worker = fileURLToPath(new URL('../src/worker.js', import.meta.url));
const marks = spec => existsSync(spec.env.MARKS) ? readFileSync(spec.env.MARKS, 'utf8').trim().split('\n') : [];

async function until(read, predicate) {
  const end = Date.now() + 10000;
  do {
    const result = await read();
    if (predicate(result)) return result;
    await delay(20);
  } while (Date.now() < end);
  assert.fail('Timed out waiting for contract condition');
}
function run(t) {
  const id = randomUUID();
  const spec = { argv: [process.execPath, agent], cwd: root, env: { MARKS: join(root, id + '.log') }, cols: 60, rows: 15 };
  t.after(() => call(id, 'stop').catch(() => {}));
  return { id, spec };
}
async function viewer(t, id, control = false) {
  const events = [];
  const client = await connect(id, { onEvent: e => events.push(e) });
  t.after(client.close);
  await client.request('attach', { control });
  return { ...client, events };
}
const ended = id => until(() => inspect(id), state => state.phase === 'ended');
const output = events => events.filter(e => e.screen).at(-1)?.screen;

test('UI death, retry, fullscreen reconnect and independent stop', { timeout: 45000 }, async t => {
  const a = run(t), b = run(t);
  const ui = fork(new URL('./ui.js', import.meta.url), { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  t.after(() => { if (ui.exitCode === null && !ui.signalCode) ui.kill(); });
  const attached = once(ui, 'message', { signal: AbortSignal.timeout(15000) });
  ui.send([a, b]);
  assert.equal((await attached)[0], 'attached');
  const before = await Promise.all([inspect(a.id), inspect(b.id)]);
  const closed = once(ui, 'exit');
  ui.kill('SIGKILL');
  await closed;
  const [first, second] = await Promise.all([launch(a.id, a.spec), launch(b.id, b.spec)]);
  assert.deepEqual([first, second], before);
  assert.notEqual(first.pid, second.pid);
  assert.equal(first.phase, 'started');
  assert.equal(first.ready, false);
  const v = await viewer(t, a.id, true);
  const frozen = await until(() => output(v.events), s => s?.ansi.includes('working'));
  assert.deepEqual(frozen.cursor, { x: 6, y: 4, visible: false });
  assert.equal(frozen.buffer, 'alternate');
  const tty = new headless.Terminal({ allowProposedApi: true, rows: frozen.rows, cols: frozen.cols });
  await new Promise(resolve => tty.write(frozen.ansi, resolve));
  assert.equal(tty.buffer.active.type, 'alternate');
  assert.equal(tty.buffer.active.getLine(2).translateToString(true), '   working 界');
  assert.equal(tty.buffer.active.cursorX, 6);
  assert.equal(tty.buffer.active.cursorY, 4);
  assert.ok(tty.modes.applicationCursorKeysMode && tty.modes.bracketedPasteMode);
  tty.dispose();
  const observer = await viewer(t, a.id);
  await assert.rejects(observer.request('attach', { control: true }), /Another viewer/);
  await assert.rejects(observer.request('input', { data: 'q' }), /control/);
  await assert.rejects(observer.request('resize', { cols: 30, rows: 10 }), /control/);
  await v.request('resize', { cols: 72, rows: 22 });
  await v.request('input', { data: 'ris' });
  await until(() => marks(a.spec), lines => lines.includes('size 72x22'));
  await until(() => output(observer.events), s => s?.cols === 72 && s.rows === 22 && s.ansi.includes('input-ok'));
  await until(() => observer.events, es => es.some(e => e.state?.phase === 'ready'));
  await v.request('release');
  await observer.request('attach', { control: true });
  assert.equal((await call(a.id, 'stop')).phase, 'stopping');
  assert.equal((await ended(a.id)).cleanup, 'unverified');
  assert.deepEqual(await inspect(b.id), second);
  const remaining = await viewer(t, b.id, true);
  await remaining.request('input', { data: 'q' });
  assert.equal((await ended(b.id)).exitCode, 7);
  assert.equal((await launch(a.id, b.spec)).phase, 'ended');
  for (const [r, state] of [[a, first], [b, second]]) assert.deepEqual(marks(r.spec).filter(x => x.startsWith('start ')), [`start ${state.pid}`]);
  for (const [i, e] of v.events.entries()) if (i) assert.equal(e.seq, v.events[i - 1].seq + 1);
});

test('attach reports a lost message reply as uncertain', { timeout: 15000 }, async t => {
  const id = randomUUID();
  const server = createServer(socket => {
    createInterface({ input: socket }).on('line', line => {
      const { request, op } = JSON.parse(line);
      if (op === 'attach') socket.write(JSON.stringify({ v: 1, run: id, request, result: { control: true } }) + '\n');
      else socket.end();
    });
  });
  server.listen(location(id).socket);
  t.after(() => server.close());
  await once(server, 'listening');
  const viewer = spawn(process.execPath, [cli, 'attach', id, '--control'], { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => viewer.kill());
  const lines = createInterface({ input: viewer.stdout })[Symbol.asyncIterator]();
  assert.equal(JSON.parse((await lines.next()).value).control, true);
  viewer.stdin.write(JSON.stringify({ request: 7, op: 'message', args: { id: randomUUID(), text: 'close' } }) + '\n');
  const reply = JSON.parse((await lines.next()).value);
  assert.equal(reply.request, 7);
  assert.equal(reply.uncertain, true);
});

test('lost launch reply, concurrent retry and missing message receipt', { timeout: 35000 }, async t => {
  const { id, spec } = run(t);
  const prompt = join(root, 'prompt with spaces');
  writeFileSync(prompt, 'x'.repeat(100000));
  spec.argv.push(prompt);
  const caller = spawn(process.execPath, [cli, 'launch', id], { stdio: ['pipe', 'ignore', 'inherit'] });
  const closed = once(caller, 'exit');
  caller.stdin.end(JSON.stringify(spec));
  await until(() => marks(spec), lines => lines.length > 0);
  const retries = await Promise.all(Array.from({ length: 5 }, () => launch(id, spec)));
  assert.equal((await closed)[0], 0);
  assert.ok(retries.every(state => state.phase === 'started' && state.pid === retries[0].pid));
  const v = await viewer(t, id, true);
  await until(() => output(v.events), s => s?.modes.bracketedPasteMode);
  const message = { id: randomUUID(), text: 'one message' };
  const lost = v.request('message', message).catch(() => {});
  v.close();
  await lost;
  const next = await viewer(t, id, true);
  assert.deepEqual(await next.request('message', message), { id: message.id, delivery: 'unconfirmed' });
  assert.equal((await next.request('message', message)).delivery, 'unconfirmed');
  await next.request('input', { data: 'p' });
  const lines = await until(() => marks(spec), lines => lines.includes('prompt 100000'));
  assert.deepEqual(lines, [`start ${retries[0].pid}`, 'paste one message', 'prompt 100000']);
  await next.request('input', { data: 'q' });
  await ended(id);
});

test('host loss is not exit, does not recreate a claim, and leaves the other run usable', { timeout: 30000 }, async t => {
  const a = run(t), b = run(t);
  const [first, second] = await Promise.all([launch(a.id, a.spec), launch(b.id, b.spec)]);
  await until(() => marks(a.spec), lines => lines.length === 1);
  const stable = await viewer(t, b.id, true);
  await until(() => output(stable.events), s => s?.modes.bracketedPasteMode);
  process.kill(first.hostPid, 'SIGKILL');
  await until(() => inspect(a.id), state => state.phase === 'outcome-unknown');
  assert.equal((await launch(a.id, a.spec)).phase, 'outcome-unknown');
  assert.deepEqual(marks(a.spec), [`start ${first.pid}`]);
  assert.deepEqual(await inspect(b.id), second);
  await stable.request('input', { data: 'i' });
  await until(() => output(stable.events), s => s?.ansi.includes('input-ok'));
  const wrong = createConnection(location(b.id).socket);
  wrong.on('error', () => {});
  wrong.resume();
  const dropped = once(wrong, 'close');
  wrong.write(JSON.stringify({ v: 1, run: a.id, request: 1, op: 'stop' }) + '\n');
  await dropped;
  assert.deepEqual(await inspect(b.id), second);
  await stable.request('input', { data: 'q' });
  await ended(b.id);
});

test('Retry seals a bare run directory and excludes even a worker that already read the claim', async t => {
  const { id, spec } = run(t);
  const target = location(id);
  assert.equal((await seal(id)).phase, 'unknown-run');
  mkdirSync(target.dir, { mode: 0o700 });
  assert.equal((await inspect(id)).phase, 'outcome-unknown');
  assert.equal(stored(target).phase, 'claimed');
  const sealed = await seal(id);
  assert.equal(sealed.phase, 'launch-error');
  assert.deepEqual(sealed.launch, { stage: 'run-reserved' });
  assert.equal(reserve(target.dir, 'worker'), false);
  const late = spawnSync(process.execPath, [worker, id], { input: JSON.stringify(spec), timeout: 5000 });
  assert.equal(late.status, 1);
  assert.deepEqual(await inspect(id), sealed);
  assert.deepEqual(await launch(id, spec), sealed);
  assert.deepEqual(await seal(id), sealed);
  assert.deepEqual(marks(spec), []);
});

test('Retry seals a run whose worker slot holder died before confirming it', async t => {
  const { id, spec } = run(t);
  const target = location(id);
  assert.ok(claim(target));
  assert.ok(reserve(target.dir, 'worker'));
  const stuck = await inspect(id);
  assert.equal(stuck.phase, 'outcome-unknown');
  assert.deepEqual(stuck.launch, { stage: 'run-reserved' });
  const sealed = await seal(id);
  assert.equal(sealed.phase, 'launch-error');
  assert.equal(sealed.reason, 'Launch interrupted before the worker started');
  const late = spawnSync(process.execPath, [worker, id], { input: JSON.stringify(spec), timeout: 5000 });
  assert.equal(late.status, 1);
  assert.deepEqual(await inspect(id), sealed);
  assert.deepEqual(await launch(id, spec), sealed);
  assert.deepEqual(await seal(id), sealed);
  assert.deepEqual(marks(spec), []);
});

test('a worker that reserves first can still start exactly once after Retry', { timeout: 30000 }, async t => {
  const { id, spec } = run(t);
  const target = location(id);
  assert.ok(claim(target));
  save(target, { phase: 'claimed' });
  const child = spawn(process.execPath, [worker, id], { stdio: ['pipe', 'ignore', 'inherit'] });
  t.after(() => child.stdin.destroy());
  await until(() => existsSync(join(target.dir, 'worker')), Boolean);
  const waiting = await seal(id);
  assert.equal(waiting.phase, 'outcome-unknown');
  assert.deepEqual(waiting.launch, { stage: 'worker-reserved' });
  assert.equal(stored(target).phase, 'claimed');
  child.stdin.end(JSON.stringify(spec));
  const started = await until(() => inspect(id), state => state.phase === 'started');
  assert.deepEqual(await seal(id), started);
  assert.deepEqual(await launch(id, spec), started);
  assert.deepEqual(await until(() => marks(spec), lines => lines.length), [`start ${started.pid}`]);
});

test('unknown address, interrupted claim and known launch error are distinct', async () => {
  const id = randomUUID();
  assert.equal((await inspect(id)).phase, 'unknown-run');
  assert.ok(claim(location(id)));
  assert.equal((await launch(id, {})).phase, 'outcome-unknown');
  const bad = randomUUID();
  assert.equal((await launch(bad, { cwd: root, argv: ['/no/such/executable'] })).phase, 'launch-error');
  assert.equal((await launch(bad, { cwd: root, argv: [process.execPath] })).phase, 'launch-error');
  await assert.rejects(inspect('latest'), /UUID/);
});

test('a failed worker leaves its last stage and exit code, not its stderr', async () => {
  const id = randomUUID();
  const failed = await launch(id, { cwd: root, argv: ['/no/such/executable'], env: { PROMPT: 'secret prompt' } });
  assert.equal(failed.phase, 'launch-error');
  assert.deepEqual(failed.launch, { stage: 'host-loaded', exitCode: 1 });
  assert.doesNotMatch(JSON.stringify(failed), /secret|no\/such/);
  assert.deepEqual(await inspect(id), failed);
});

test('a worker that never reserves its slot keeps the last client stage after Retry', async () => {
  const id = randomUUID();
  const target = location(id);
  assert.ok(claim(target));
  mark(target, 'worker-spawned');
  mark(target, 'spec-sent');
  recordWorkerEnd(target, { exitCode: null, signal: 'SIGKILL' });
  recordWorkerEnd(target, { exitCode: 0, signal: null });
  const sealed = await seal(id);
  assert.equal(sealed.reason, 'Launch interrupted before the worker started');
  assert.deepEqual(sealed.launch, { stage: 'spec-sent', signal: 'SIGKILL' });
});

async function launchRefusingState(id, spec, refused) {
  const preload = `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith('state.json') && ${JSON.stringify(refused)}.includes(JSON.parse(fs.readFileSync(from, 'utf8')).phase)) throw Object.assign(new Error('quota'), { code: 'EDQUOT' });
  return rename(from, to);
};
syncBuiltinESMExports();`;
  const before = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(preload)}`;
  try { return await launch(id, spec); }
  finally { if (before === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = before; }
}

test('a session that could not be recorded is stopped and reported as a failed launch', { timeout: 30000 }, async t => {
  const { id, spec } = run(t);
  const failed = await launchRefusingState(id, spec, ['started']);
  assert.equal(failed.phase, 'launch-error');
  assert.equal(failed.reason, 'Could not record the started session, so it was stopped');
  assert.deepEqual(failed.launch, { stage: 'host-loaded', exitCode: 1 });
  assert.equal(runHasProcess(id), false);
});

test('Retry seals a run whose worker could not record anything after it started the agent', { timeout: 30000 }, async t => {
  const { id, spec } = run(t);
  const stuck = await launchRefusingState(id, spec, ['started', 'launch-error']);
  assert.equal(stuck.phase, 'outcome-unknown');
  assert.deepEqual(stuck.launch, { stage: 'host-loaded', exitCode: 1 });
  assert.equal(runHasProcess(id), false);
  const sealed = await seal(id);
  assert.equal(sealed.phase, 'launch-error');
  assert.equal(sealed.reason, 'The session host stopped before it recorded the session');
  assert.deepEqual(await inspect(id), sealed);
  assert.deepEqual(await launch(id, spec), sealed);
});

test('Retry never seals an ended worker while a process of its run is alive', { timeout: 30000 }, async t => {
  const { id } = run(t);
  const target = location(id);
  assert.ok(claim(target));
  assert.ok(reserve(target.dir, 'worker'));
  mark(target, 'worker-reserved');
  mark(target, 'host-loaded');
  assert.equal((await seal(id)).phase, 'outcome-unknown', 'no recorded worker exit');
  recordWorkerEnd(target, { exitCode: 1, signal: null });
  const survivor = spawn(process.execPath, ['-e', 'console.log("up"); setInterval(() => {}, 1000)'], { env: { ...process.env, SESSION_HOST_RUN: id }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => survivor.kill('SIGKILL'));
  await once(survivor.stdout, 'data');
  assert.equal((await seal(id)).phase, 'outcome-unknown');
  const gone = once(survivor, 'exit');
  survivor.kill('SIGKILL');
  await gone;
  assert.equal((await seal(id)).phase, 'launch-error');
});

test('launch diagnostics keep only sanitized codes', () => {
  const target = location(randomUUID());
  assert.ok(claim(target));
  recordWorkerEnd(target, { exitCode: 'PROMPT=secret', signal: 'secret', error: 'spawn /home/me/secret ENOENT' });
  assert.deepEqual(launchTrace(target), { stage: 'run-reserved', error: 'unknown' });
  assert.throws(() => mark(target, 'anything'), /Unknown launch stage/);
});

function refuseStateWrites(id) {
  const { dir } = location(id);
  const file = join(dir, 'state.json');
  rmSync(file);
  mkdirSync(file);
  return { temporaries: () => readdirSync(dir).filter(name => /^[0-9a-f]{8}-/.test(name)), allow: () => rmSync(file, { recursive: true }) };
}

test('a readiness report that could not be saved is retried for the same run', { timeout: 30000 }, async t => {
  const { id, spec } = run(t);
  const started = await launch(id, spec);
  const writes = refuseStateWrites(id);
  assert.deepEqual(await call(id, 'ready'), started, 'readiness is not claimed before it is saved');
  assert.deepEqual(await inspect(id), started);
  assert.deepEqual(writes.temporaries(), [], 'a failed write leaves no temporary file');
  writes.allow();
  const ready = await until(() => inspect(id), state => state.phase === 'ready');
  assert.deepEqual(ready, { ...started, phase: 'ready', ready: true });
  assert.deepEqual(stored(location(id)), ready);
});

test('a run stopped before its readiness could be saved still records the report', { timeout: 30000 }, async t => {
  const { id, spec } = run(t);
  await launch(id, spec);
  const writes = refuseStateWrites(id);
  assert.equal((await call(id, 'ready')).ready, false);
  writes.allow();
  assert.equal((await call(id, 'stop')).ready, true);
  assert.equal((await ended(id)).ready, true);
});

function keepStaleState(id) {
  const { dir } = location(id);
  chmodSync(dir, 0o500);
  return { temporaries: () => readdirSync(dir).filter(name => /^[0-9a-f]{8}-/.test(name)), allow: () => chmodSync(dir, 0o700) };
}

async function exitWithoutSaving(t, refuse) {
  const { id, spec } = run(t);
  const started = await launch(id, spec);
  const v = await viewer(t, id, true);
  await until(() => output(v.events), s => s?.modes.bracketedPasteMode);
  const writes = refuse(id);
  await v.request('input', { data: 'q' });
  const final = await ended(id);
  assert.deepEqual(final, { ...started, phase: 'ended', exitCode: 7, signal: null, cleanup: 'unverified' });
  assert.deepEqual((await until(() => v.events.find(e => e.state?.phase === 'ended'), Boolean)).state, final);
  assert.deepEqual(writes.temporaries(), []);
  return { id, started, final, writes };
}
const closed = id => until(() => call(id, 'status').then(() => false, () => true), Boolean);

test('an exit during quota exhaustion is reported at once, saved later and then the host closes', { timeout: 30000 }, async t => {
  const { id, final, writes } = await exitWithoutSaving(t, refuseStateWrites);
  writes.allow();
  await until(() => stored(location(id)), state => state.phase === 'ended');
  assert.deepEqual(stored(location(id)), final);
  await closed(id);
  assert.equal(keptExit(location(id)), undefined);
  assert.deepEqual(await inspect(id), final);
});

test('an exit that was never saved is still known once the host is gone', { timeout: 30000 }, async t => {
  const { id, started, final, writes } = await exitWithoutSaving(t, keepStaleState);
  t.after(writes.allow);
  process.kill(started.hostPid, 'SIGKILL');
  await closed(id);
  assert.deepEqual(stored(location(id)), started, 'the saved state is out of date');
  assert.deepEqual(await inspect(id), final);
});

test('a stop that could not be saved still stops the agent and records its exit', { timeout: 30000 }, async t => {
  const { id, spec } = run(t);
  await launch(id, spec);
  const writes = refuseStateWrites(id);
  assert.equal((await call(id, 'stop')).phase, 'stopping');
  const final = await ended(id);
  writes.allow();
  await closed(id);
  assert.deepEqual(stored(location(id)), final);
});

test('a retry with a limit finishes even if every attempt fails', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0, finished = 0;
  retry(() => { attempts++; throw new Error('quota'); }, { attempts: 8, finished: () => finished++ });
  for (const wait of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
    assert.equal(finished, 0);
    t.mock.timers.tick(wait);
  }
  assert.deepEqual([attempts, finished], [8, 1]);
  t.mock.timers.tick(60000);
  assert.deepEqual([attempts, finished], [8, 1]);
});

test('capabilities name launch tracing, readiness and exit retries and sealing ended workers without touching any run', () => {
  const ran = spawnSync(process.execPath, [cli, 'capabilities'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(ran.status, 0);
  assert.deepEqual(JSON.parse(ran.stdout), { capabilities: ['launch-trace', 'ready-retry', 'exit-retry', 'seal-ended-worker'] });
});
