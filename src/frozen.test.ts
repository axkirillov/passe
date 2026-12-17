import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-frozen-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
mkdirSync(join(home, "sessions"), { recursive: true });
mkdirSync(process.env.RELAY_QUEUE_DIR, { recursive: true });

const deaf = join(home, "tmux-deaf");
writeFileSync(deaf, "#!/bin/sh\ntrap '' TERM\nsleep 30\n", { mode: 0o755 });
const onePane = join(home, "tmux-one-pane");
writeFileSync(onePane, "#!/bin/sh\nprintf '%s\\n' 'alive:@1.%1'\n", { mode: 0o755 });

process.env.PASSE_TMUX = onePane;

const { reread, readAge, readOldMs, scan, stale } = await import("./line.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const at = (ms: number) => new Promise((done) => setTimeout(done, ms));

await reread();
check("a scan that came back is not old", readAge(), undefined);
check("it is old once it has been too long", readAge(Date.now() + readOldMs + 500) !== undefined, true);
check("and the line carries that age", scan().readAge, undefined);

stale();
process.env.PASSE_TMUX = deaf;

const started = Date.now();
let beats = 0;
let through = 0;
const timer = setInterval(() => {
  beats++;
  void reread().then(() => { through++; });
}, 2_000);
await at(11_000);
clearInterval(timer);
const spent = Date.now() - started;

check("the beat kept firing against a child that ignores SIGTERM", beats >= 4, true);
check("and it redrew during the run rather than freezing", through > 1, true);

process.env.PASSE_TMUX = onePane;
await reread();
await at(1_000);
check("every beat came back once the child answered", through, beats);
check("it recovers on its own", readAge(), undefined);

console.log(`\n  ${beats} beats, ${through} came back, ${spent}ms`);
console.log(fails === 0 ? "all ok" : `${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
