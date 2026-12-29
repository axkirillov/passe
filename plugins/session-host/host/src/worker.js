import { confirmWorker, location, mark, reserveWorker, save } from './store.js';
import { readSpec } from './spec.js';

const run = location(process.argv[2]);
if (!reserveWorker(run) || !confirmWorker(run)) process.exit(1);
let stage = 'Invalid launch spec';
try {
  const spec = await readSpec(process.stdin);
  mark(run, 'spec-read');
  stage = 'Host dependencies unavailable';
  const { host } = await import('./host.js');
  mark(run, 'host-loaded');
  stage = 'Could not prepare the executable, cwd, environment or terminal';
  await host(run, spec, () => { stage = 'Could not record the started session, so it was stopped'; });
} catch {
  save(run, { phase: 'launch-error', reason: stage });
  process.exit(1);
}
process.stdout.on('error', () => {}).end('started\n');
