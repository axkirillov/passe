#!/usr/bin/env node
import { call, connect, inspect, launch, seal } from '../src/client.js';
import { readSpec } from '../src/spec.js';
import { receive, REQUEST_LIMIT, write } from '../src/wire.js';

const [op, suppliedId, flag] = process.argv.slice(2);
const id = suppliedId ?? (op === 'ready' ? process.env.SESSION_HOST_RUN : undefined);
const print = value => write(process.stdout, value);

async function attach() {
  if (flag && flag !== '--control') throw new Error('Expected --control or no flag');
  const client = await connect(id, { onEvent: event => print({ event }), onClose: () => process.stdin.pause() });
  try { print(await client.request('attach', { control: flag === '--control' })); }
  catch (error) { client.close(); throw error; }
  process.stdin.once('end', client.close);
  receive(process.stdin, REQUEST_LIMIT, ({ request, op, args }) => {
    client.request(op, args).then(result => print({ request, result }), error => print({ request, error: error.message, uncertain: error.uncertain }));
  }, () => client.close());
}

process.stdout.on('error', () => process.exit(1));
try {
  if (op === 'capabilities') print({ capabilities: ['launch-trace', 'ready-retry', 'exit-retry', 'seal-ended-worker'] });
  else if (op === 'launch') print(await launch(id, await readSpec(process.stdin)));
  else if (op === 'status') print(await inspect(id));
  else if (op === 'seal') print(await seal(id));
  else if (op === 'ready' || op === 'stop') print(await call(id, op));
  else if (op === 'attach') await attach();
  else throw new Error('Usage: passe-session-host launch|status|seal|stop|attach RUN, ready [RUN] or capabilities');
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
