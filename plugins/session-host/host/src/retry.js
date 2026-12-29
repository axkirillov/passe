const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 30000;

export function retry(attempt, { attempts = Infinity, finished = () => {} } = {}) {
  let timer;
  function run(wait, left) {
    try { attempt(); }
    catch {
      if (left > 1) {
        timer = setTimeout(run, wait, Math.min(wait * 2, LONGEST_WAIT_MS), left - 1);
        return;
      }
    }
    finished();
  }
  run(FIRST_WAIT_MS, attempts);
  return () => clearTimeout(timer);
}
