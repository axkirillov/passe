import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

function linuxProcessHas(pid, entry) {
  try { return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(entry); }
  catch (error) {
    if (['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(error.code)) return false;
    throw error;
  }
}

export function runHasProcess(id) {
  const entry = `SESSION_HOST_RUN=${id}`;
  if (process.platform === 'linux') return readdirSync('/proc').some(pid => /^\d+$/.test(pid) && linuxProcessHas(pid, entry));
  const listed = execFileSync('/bin/ps', ['-A', '-E', '-ww', '-o', 'command='], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 5000 });
  return listed.includes(entry);
}
