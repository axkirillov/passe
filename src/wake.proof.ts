import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beatMs, staleMs, touch } from "@axkirillov/relay-contract/live";
import { line as queue } from "@axkirillov/relay-contract/queue";

const pollMs = 120;
const freezeMs = staleMs + 3_000;

const dir = mkdtempSync(join(tmpdir(), "wake-proof-"));
const relay = spawn("sleep", ["120"], { stdio: "ignore" });
const name = `${Date.now()}-${relay.pid}.json`;
const file = join(dir, name);
writeFileSync(file, JSON.stringify({ id: "proof", source: dir, url: "http://127.0.0.1:1/" }));

setInterval(() => touch(file), beatMs).unref();

let last = Date.now();
let settled = false;
const poll = setInterval(() => {
  const now = Date.now();
  const gap = now - last;
  last = now;
  if (!existsSync(file) || settled) return;
  const age = now - statSync(file).mtimeMs;
  queue(dir);
  const kept = existsSync(file);
  if (gap < staleMs) return;
  settled = true;
  clearInterval(poll);
  console.log(`first poll back after a ${(gap / 1000).toFixed(1)}s freeze`);
  console.log(`  the ticket's writer last touched it ${(age / 1000).toFixed(1)}s ago and is still running`);
  console.log(kept ? "ok   the ticket kept its place" : "FAIL the ticket was deleted — a live relay just lost the screen");
  done(kept ? 0 : 1);
}, pollMs);

function done(code: number): never {
  relay.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
  process.exit(code);
}

setTimeout(() => {
  spawn("sh", ["-c", `sleep ${Math.ceil(freezeMs / 1000)}; kill -CONT ${process.pid}`], {
    detached: true,
    stdio: "ignore",
  }).unref();
  console.log(`freezing for ${(freezeMs / 1000).toFixed(0)}s…`);
  process.kill(process.pid, "SIGSTOP");
}, 3_000);

setTimeout(() => {
  console.log("FAIL the freeze never landed, so nothing was proved");
  done(2);
}, 60_000);
