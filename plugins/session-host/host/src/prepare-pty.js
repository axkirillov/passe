import { chmodSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

if (process.platform === 'darwin') {
  const root = dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  const path = join(root, 'prebuilds', `darwin-${process.arch}`, 'spawn-helper');
  const helper = statSync(path, { throwIfNoEntry: false });
  if (helper && !(helper.mode & 0o100)) chmodSync(path, helper.mode | 0o100);
}
