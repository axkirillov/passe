import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";

const tasks = Number(process.argv[2] ?? 613);
const rounds = Number(process.argv[3] ?? 8134);
const ownership = process.argv[4] === "ownership";
if (![tasks, rounds].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error("task and round counts must be positive integers");
const home = mkdtempSync(join(tmpdir(), "passe-history-performance-"));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { logsSliced } = await import("../src/logs.ts");
const { relaysSliced } = await import("../src/relays.ts");

try {
  const owners = [];
  for (let i = 0; i < tasks; i++) {
    const id = `20261027-100000-task-${i}`;
    const book = join(home, "task", "tasks", id, "log");
    const round = join(home, "task", "tasks", id, "round");
    const tree = join(home, `tree-${i}`);
    mkdirSync(book, { recursive: true });
    mkdirSync(round, { recursive: true });
    writeFileSync(join(book, "SUMMARY.md"), "# A task\n\n- [Prompt](prompt.md)\n- [Goal](goal.md)\n- [Status](status.md)\n");
    for (const logPage of ["prompt", "goal", "status"]) writeFileSync(join(book, `${logPage}.md`), `# ${logPage}\n\n${"Some task text. ".repeat(50)}\n`);
    if (!ownership || i !== 0) writeFileSync(join(round, "worktree"), tree);
    const ledger = join(home, "tasks", `task-${i}`);
    mkdirSync(ledger, { recursive: true });
    writeFileSync(join(ledger, "task"), tree);
    if (ownership) {
      const archive = join(home, "task", "archived");
      mkdirSync(archive, { recursive: true });
      writeFileSync(join(archive, `${id}.json`), JSON.stringify({ key: id, cwd: tree, agent: "pi", worktree: `tree-${i}`,
        main: home, sessionId: `past-${i}`, log: book, head: "head", headRef: `refs/passe/${id}`, archivedAt: i }));
      if (i > 0 && i <= 20) owners.push({ sessionId: `live-${i}`, task: tree });
    }
  }
  for (let i = 0; i < rounds; i++) {
    const id = `20261027-100000-document-${String(i).padStart(5, "0")}`;
    const dir = join(home, id);
    mkdirSync(dir);
    writeFileSync(join(dir, "sent.md"), "# Review this task\n\nSome words.\n");
    writeFileSync(join(dir, "accepted.md"), "# Review this task\n\nChanged words.\n");
    writeFileSync(join(home, "tasks", `task-${i % tasks}`, id), "");
  }
  const results = [];
  for (const [name, run] of [["logs", pause => logsSliced(owners, pause)], ["relays", pause => relaysSliced(pause)]]) {
    for (const cache of ["cold", "warm"]) {
      const start = performance.now();
      let slice = start;
      let longestSliceMs = 0;
      let yields = 0;
      const found = await run(async () => {
        longestSliceMs = Math.max(longestSliceMs, performance.now() - slice);
        yields++;
        await new Promise(resolve => setImmediate(resolve));
        slice = performance.now();
      });
      longestSliceMs = Math.max(longestSliceMs, performance.now() - slice);
      results.push({ name, cache, count: found.length, totalMs: performance.now() - start, longestSliceMs, yields });
    }
  }
  console.log(JSON.stringify({ tasks, rounds, ownership, owners: owners.length, results }, null, 2));
} finally {
  rmSync(home, { recursive: true, force: true });
}
