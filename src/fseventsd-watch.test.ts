import assert from "node:assert/strict";
import { bytesOfTopMem, fseventsdCardId, fseventsdFootprint, watchFseventsd, type Run } from "./fseventsd-watch.ts";

const gb = 1024 ** 3;

assert.equal(bytesOfTopMem("5600K"), 5600 * 1024);
assert.equal(bytesOfTopMem("49G"), 49 * gb);
assert.equal(bytesOfTopMem("1023M+"), 1023 * 1024 ** 2, "top marks a growing size with +");
assert.equal(bytesOfTopMem("1.5G-"), 1.5 * gb);
assert.equal(bytesOfTopMem("12B"), 12);
assert.equal(bytesOfTopMem("N/A"), null);

const topOut = `Processes: 700 total
Load Avg: 3.1

PID   MEM
4726  1100M+
`;
function fake(pgrep: string, top: string): { run: Run; calls: string[][] } {
  const calls: string[][] = [];
  return { calls, run: async (file, args) => { calls.push([file, ...args]); if (file.endsWith("pgrep")) return pgrep; return top; } };
}
const found = fake("4726\n", topOut);
assert.equal(await fseventsdFootprint(found.run), 1100 * 1024 ** 2);
assert.deepEqual(found.calls[1], ["/usr/bin/top", "-l", "1", "-pid", "4726", "-stats", "pid,mem"]);
assert.equal(await fseventsdFootprint(fake("", topOut).run), null, "no fseventsd running, no reading");
assert.equal(await fseventsdFootprint(async () => { throw new Error("gone"); }), null, "a failed command gives no reading");

const small = watchFseventsd(false, 5 * 1024 ** 2);
assert.deepEqual(small, { posted: false }, "under 1 GB nothing is posted");
const over = watchFseventsd(false, 1.4 * gb);
assert.equal(over.posted, true);
assert.equal(over.update?.id, fseventsdCardId);
assert.equal(over.update?.state, "attention");
assert.equal(over.update?.title, "fseventsd uses 1.4 GB");
assert.equal(over.update?.error, "fseventsd", "the same error id every time, so a session fixing it keeps it out of Activity");
assert.match(over.update?.detail ?? "", /sudo killall fseventsd/);
assert.equal(watchFseventsd(false, gb).posted, true, "exactly 1 GB counts");
assert.deepEqual(watchFseventsd(true, 3 * gb), { posted: true }, "a posted card is not posted again while it stays over");
assert.deepEqual(watchFseventsd(true, null), { posted: true }, "a failed reading changes nothing");
const restarted = watchFseventsd(true, 3 * 1024 ** 2);
assert.equal(restarted.posted, false);
assert.equal(restarted.update?.gone, true, "the card goes once it is back under");
assert.equal(watchFseventsd(false, 2 * gb).posted, true, "and comes again if it grows past 1 GB again");

console.log("ok   fseventsd watch");
