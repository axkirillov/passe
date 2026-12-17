import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, resolve } from 'node:path';

export const SPEC_LIMIT = 1024 * 1024;

export async function readSpec(stream) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > SPEC_LIMIT) throw new Error('Spec too large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('Expected a JSON launch spec on stdin'); }
}

export function size(cols, rows) {
  if (!Number.isInteger(cols) || cols < 2 || cols > 320 || !Number.isInteger(rows) || rows < 1 || rows > 150) throw new Error('Size must be 2–320 columns and 1–150 rows');
  return { cols, rows };
}

export function launchOptions(spec) {
  if (!spec || !isAbsolute(spec.cwd) || !statSync(spec.cwd).isDirectory()) throw new Error('Expected an absolute working directory');
  if (!Array.isArray(spec.argv) || !spec.argv.length || !spec.argv.every(arg => typeof arg === 'string' && !arg.includes('\0')) || !spec.argv[0]) throw new Error('Expected an executable and argument vector');
  if (spec.env !== undefined && (!spec.env || typeof spec.env !== 'object' || Array.isArray(spec.env))) throw new Error('Expected an environment map');
  const locale = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
  const env = { ...process.env, LANG: locale, LC_ALL: locale, ...spec.env };
  if (!Object.entries(env).every(([key, val]) => key && !/[=\0]/.test(key) && typeof val === 'string' && !val.includes('\0'))) throw new Error('Invalid environment');
  const [name, ...args] = spec.argv;
  const candidates = name.includes('/') ? [resolve(spec.cwd, name)] : (env.PATH || '').split(delimiter).map(dir => resolve(spec.cwd, dir, name));
  const file = candidates.find(path => {
    try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; }
  });
  if (!file) throw new Error('Executable not found or not executable');
  return { file, args, options: { name: 'xterm-256color', cwd: spec.cwd, env, ...size(spec.cols ?? 80, spec.rows ?? 24) } };
}
