import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { syncBuiltinESMExports } from 'node:module';
import { performance } from 'node:perf_hooks';

const mode = process.argv[2] ?? 'bound';
const sessions = Number(process.argv[3] ?? 20);
const history = Number(process.argv[4] ?? 1000);
const turns = Number(process.argv[5] ?? 500);
const home = fs.mkdtempSync(join(tmpdir(), 'passe-performance-'));
const root = join(home, 'sessions');
fs.mkdirSync(root);
const panes = [];
const processes = { parents: new Map(), args: new Map(), stopped: new Set(), relays: [] };
const files = [];
const stamp = '2026-10-27T10:00:00.000Z';
try {
  for (let i = 0; i < history + sessions; i++) {
    const active = i < sessions;
    const cwd = join(home, `tree-${i}`);
    fs.mkdirSync(cwd);
    const file = join(root, `${i}.jsonl`);
    const rows = [{ type: 'session', id: `session-${i}`, cwd, timestamp: stamp }];
    if (active) {
      rows.push({ type: 'model_change', id: 'model', parentId: null, provider: 'fixture', modelId: 'fixture' });
      rows.push({ type: 'thinking_level_change', id: 'effort', parentId: 'model', thinkingLevel: 'high' });
      let parentId = 'effort';
      for (let n = 0; n < turns; n++) {
        const id = `a-${n}`;
        rows.push({ type: 'message', id, parentId, timestamp: stamp, message: { role: 'assistant', model: 'fixture', usage: { input: 1000 }, content: [{ type: 'thinking', thinking: 'x'.repeat(4096) }, { type: 'toolCall', id, name: 'read', arguments: { path: `${cwd}/src/file-${n}.ts` } }, { type: 'text', text: `Turn ${n}` }] } });
        parentId = `r-${n}`;
        rows.push({ type: 'message', id: parentId, parentId: id, timestamp: stamp, message: { role: 'toolResult', toolCallId: id, content: [{ type: 'text', text: 'x'.repeat(4096) }] } });
      }
      const pid = i + 100;
      processes.args.set(pid, 'pi');
      panes.push({ pid, target: `fixture:${i}`, cwd, ...(mode === 'bound' ? { piTranscript: file } : {}) });
      files.push({ file, parentId });
    }
    fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  }
  const counts = {};
  const originals = {};
  const mutableFs = (await import('node:fs')).default;
  for (const name of ['statSync', 'realpathSync', 'readdirSync', 'readFileSync', 'readSync']) {
    originals[name] = mutableFs[name];
    mutableFs[name] = (...args) => { counts[name] = (counts[name] ?? 0) + 1; return originals[name](...args); };
  }
  syncBuiltinESMExports();
  const { piSessions } = await import(pathToFileURL(resolve('src/fixture-pi-sessions.ts')));
  const heap = () => { global.gc?.(); return process.memoryUsage().heapUsed; };
  const heapBefore = heap();
  const run = () => piSessions(processes, panes, root);
  const start = performance.now();
  const found = run();
  const coldMs = performance.now() - start;
  if (found.length !== sessions || found.some(s => s.tail.steps.length !== 8 || s.tail.lastWords !== `Turn ${turns - 1}`)) throw new Error('incorrect fixture result');
  const retainedMiB = (heap() - heapBefore) / 1048576;
  for (const key of Object.keys(counts)) counts[key] = 0;
  const durations = [];
  const cpuStart = process.cpuUsage();
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    run();
    durations.push(performance.now() - start);
  }
  const cpu = process.cpuUsage(cpuStart);
  const warmCounts = { ...counts };
  for (const { file, parentId } of files) fs.appendFileSync(file, JSON.stringify({ type: 'message', id: 'new', parentId, timestamp: stamp, message: { role: 'assistant', content: [{ type: 'text', text: 'Updated' }] } }) + '\n');
  const updateStart = performance.now();
  const updated = run();
  const updateMs = performance.now() - updateStart;
  if (updated.some(s => s.tail.lastWords !== 'Updated')) throw new Error('missed append');
  durations.sort((a, b) => a - b);
  console.log(JSON.stringify({ mode, sessions, history, turns, coldMs, warmMedianMs: durations[15], warmP95Ms: durations[28], updateMs, retainedMiB, warmCpuMs: (cpu.user + cpu.system) / 1000, warmCounts }, null, 2));
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
