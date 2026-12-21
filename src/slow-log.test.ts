import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.RELAY_QUEUE_DIR = join(mkdtempSync(join(tmpdir(), "passe-slow-")), "queue");

const { hogs, pressureName, recordSlow, slowLine, slowLog, stallWatcher, swapUsedMb, timed, phase } = await import("./slow-log.ts");

mkdirSync(dirname(slowLog()), { recursive: true });
let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

check("level 1 is normal", pressureName("1\n"), "normal");
check("level 2 is a warning", pressureName("2"), "warn");
check("level 4 is critical", pressureName("4"), "critical");
check("an unknown level names nothing", pressureName(""), undefined);

check("swap used is read in whole megabytes", swapUsedMb("total = 25600.00M  used = 24004.44M  free = 1595.56M  (encrypted)"), 24004);
check("no swap line, no number", swapUsedMb(""), undefined);

const ps = [
  "  400 8374576   0.4 /System/Library/fseventsd",
  "45555 1975376  67.3 /nix/store/php",
  "    1   12000   0.0 /sbin/launchd",
  "garbage",
  "89767  415280   2.6 /Users/x/.local/bin/claude",
].join("\n");
check("the biggest processes come first", hogs(ps, 2), [
  { pid: 400, rssMb: 8178, cpu: 0.4, command: "/System/Library/fseventsd" },
  { pid: 45555, rssMb: 1929, cpu: 67.3, command: "/nix/store/php" },
]);

check(
  "a line is one JSON object stamped with the local offset",
  slowLine({ what: "stall", ms: 640 }, { pressure: "warn", swapUsedMb: 1, hogs: [] }, new Date(Date.UTC(2026, 10, 20, 14, 0, 0))).replace(/"at":"[^"]+"/, '"at":"T"'),
  '{"at":"T","what":"stall","ms":640,"pressure":"warn","swapUsedMb":1,"hogs":[]}\n',
);

{
  let t = 0;
  const seen: number[] = [];
  const check100 = stallWatcher(() => t, 200, ms => seen.push(ms));
  t = 100; check100(100);
  t = 350; check100(100);
  t = 750; check100(100);
  check("only a wait more than 200 ms past the beat is a stall", seen, [300]);
}

{
  writeFileSync(slowLog(), "");
  let t = 0;
  const quick = timed("quick", () => 7);
  check("a timed job returns what it returned", quick(), 7);
  const slow = timed("slow", () => { const end = Date.now() + 250; while (Date.now() < end) t++; return t > 0; });
  check("a slow job still returns", slow(), true);
  await recordSlow({ what: "document", loadMs: 1500, queuedMs: 1600, url: "http://127.0.0.1:1/" });
  const lines = readFileSync(slowLog(), "utf8").trim().split("\n").map(line => JSON.parse(line));
  check("only the slow job and the document were written", lines.map(line => line.what + (line.job ? `:${line.job}` : "")), ["busy:slow", "document"]);
  check("each line carries the machine's hogs", lines.every(line => Array.isArray(line.hogs) && line.hogs.length > 0), true);
}

{
  writeFileSync(slowLog(), "");
  const spin = (ms: number) => { const end = Date.now() + ms; while (Date.now() < end); };
  const job = timed("phased", () => {
    spin(60); phase("read");
    spin(170); phase("draw");
  });
  job();
  await recordSlow({ what: "stall", ms: 1 });
  const [line] = readFileSync(slowLog(), "utf8").trim().split("\n").map(row => JSON.parse(row));
  check("a slow job names its phases", Object.keys(line.phases ?? {}), ["read", "draw"]);
  check("each phase is timed from the end of the one before", [Math.round(line.phases.read / 10) * 10, Math.round(line.phases.draw / 10) * 10], [60, 170]);
}

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
