import { appendFileSync, readFileSync } from 'node:fs';
import { call } from '../src/client.js';

const mark = line => appendFileSync(process.env.MARKS, `${line}\n`);
mark(`start ${process.pid}`);
process.stdin.setRawMode(true).setEncoding('utf8');
process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?2004h\x1b[?1h\x1b[3;4H\x1b[31mworking 界\x1b[0m\x1b[5;7H');
let input = '';
process.stdin.on('data', chunk => {
  input += chunk;
  for (;;) {
    if (input.startsWith('\x1b')) {
      const end = input.indexOf('\x1b[201~\r');
      if (end < 0) return;
      mark(`paste ${input.slice(6, end)}`);
      input = input.slice(end + 7);
      continue;
    }
    if (!input) return;
    const key = input[0];
    input = input.slice(1);
    if (key === 'r') call(process.env.SESSION_HOST_RUN, 'ready').catch(() => process.exit(1));
    if (key === 'i') process.stdout.write('input-ok');
    if (key === 's') mark(`size ${process.stdout.columns}x${process.stdout.rows}`);
    if (key === 'p') mark(`prompt ${readFileSync(process.argv[2], 'utf8').length}`);
    if (key === 'q') process.exit(7);
  }
});
setTimeout(() => process.exit(8), 60000).unref();
