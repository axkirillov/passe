import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Session } from "./line.ts";
import { binary } from "./fixture-tmux.ts";
import { landed, leftTheLine, paste, pasteLater, receipt, receiptMark, rowNow, sizeOf, stillWorking } from "./send.ts";

let fails = 0;

function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const home = mkdtempSync(join(tmpdir(), "passe-send-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi", "tmux");
check("the receipt looks for the first line, JSON-escaped", receiptMark('\n  say "hi"\nsecond line'), 'say \\"hi\\"');

const transcript = join(home, "transcript.jsonl");
writeFileSync(transcript, `${JSON.stringify({ message: { role: "user", content: "old message" } })}\n`);
const from = sizeOf(transcript);
check("a message already in the transcript before the send does not count", landed(transcript, from, "old message"), false);
appendFileSync(transcript, `${JSON.stringify({ type: "queue-operation", operation: "enqueue", content: "new message\nline two" })}\n`);
check("a queued message counts as received", landed(transcript, from, "new message\nline two"), true);

const quick = { quietMs: 60, everMs: 1_000, stepMs: 10 };
check("no receipt once the session has been idle long enough", await receipt({ file: transcript, from: sizeOf(transcript), text: "never sent" }, () => false, quick), false);
let turns = 0;
const late = sizeOf(transcript);
const waited = receipt({ file: transcript, from: late, text: "held while busy" }, () => ++turns < 20, quick);
setTimeout(() => appendFileSync(transcript, `${JSON.stringify({ message: { role: "user", content: "held while busy" } })}\n`), 150);
check("a busy session gets more time", await waited, true);

const unborn = join(home, "unborn.jsonl");
let lookups = 0;
const early = receipt({ file: () => ++lookups > 5 ? unborn : undefined, from: 0, text: "sent while starting" }, () => lookups < 20, quick);
setTimeout(() => writeFileSync(unborn, `${JSON.stringify({ message: { role: "user", content: "sent while starting" } })}\n`), 100);
check("a message sent before the transcript exists is found once it appears", await early, true);
check("a transcript that never appears gives no receipt", await receipt({ file: () => undefined, from: 0, text: "never sent" }, () => false, quick), false);

const row = (extra: Partial<Session>) => ({ sessionId: "s1", status: "busy", ...extra }) as Session;
check("a running tool counts as working, as a pi turn holds a typed message until its tools finish", stillWorking(row({ status: "shell" })), true);
check("a session between turns is not working", stillWorking(row({ status: "idle" })), false);
check("a session no longer on the line has left", leftTheLine([row({ sessionId: "other" })], "s1"), true);
check("a session handing off has left", leftTheLine([row({ handingOff: "pi" })], "s1"), true);
check("a session still running has not left", leftTheLine([row({})], "s1"), false);
check("a line not read yet says nothing about leaving", leftTheLine(undefined, "s1"), false);

const sentTo = row({ sessionId: "record:r1", address: "host/1", pid: 7 });
check("a session that got its real id is still the one the message went to", rowNow([row({ sessionId: "real", address: "host/1", pid: 7 })], sentTo)?.sessionId, "real");
check("another process in the same pane is not", rowNow([row({ sessionId: "real", address: "host/1", pid: 8 })], sentTo), undefined);

delete process.env.TMUX;
delete process.env.TMUX_PANE;
process.env.TMUX_TMPDIR = home;
const out = join(home, "pasted");
const tmux = (...args: string[]) => execFileSync(binary() ?? "tmux", args, { encoding: "utf8", env: process.env }).trim();
try {
  const pane = tmux("new-session", "-d", "-P", "-F", "#{session_name}:#{window_id}.#{pane_id}", "-s", "send", `stty -icanon -echo -icrnl; printf '\\033[?2004h'; cat > ${out}`);
  await new Promise((done) => setTimeout(done, 300));
  check("a tmux pane takes the paste", paste(pane, "first 'line'\nsecond line"), { ok: true });
  await new Promise((done) => setTimeout(done, 300));
  check("the message arrives as one bracketed paste with its newline, then Enter", readFileSync(out, "utf8"), "\x1b[200~first 'line'\nsecond line\x1b[201~\r");
  check("a later paste is taken too", await pasteLater(pane, "third line"), { ok: true });
  await new Promise((done) => setTimeout(done, 300));
  check("the later paste arrives after the first", readFileSync(out, "utf8"), "\x1b[200~first 'line'\nsecond line\x1b[201~\r\x1b[200~third line\x1b[201~\r");
  check("no buffer is left behind", tmux("list-buffers"), "");
  check("a pane that is gone is named", paste("send:@1.%999", "x").ok, false);
  check("a later paste to a pane that is gone is named", (await pasteLater("send:@1.%999", "x")).ok, false);
} finally {
  try { tmux("kill-server"); } catch {}
}

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
