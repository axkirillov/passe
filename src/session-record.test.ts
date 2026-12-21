import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-session-record-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");

const { allRecords, changeState, createRecord, handoffSuccessor, newRecordId, note, readJournal, readRecord, readReport, recordDir, recordOfHarness, recordsAt, updateRecord } = await import("./session-record.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const at = new Date(2026, 10, 24, 15, 3, 12).getTime();
const launch = { cause: "launched", by: "window" as const };

check("an id is the local launch time and four random characters",
  newRecordId(new Date(at), () => 1_679_615), "20261124-150312-zzzz");
check("a short random part is padded", newRecordId(new Date(at), () => 35), "20261124-150312-000z");

const fresh = createRecord({ origin: "launched", agent: "claude", harnessId: "h-1", task: "t-1", run: { worktree: "/w/a", pane: "a:1.1", startedAt: at } }, launch, at);
check("a new record starts as starting, with one run and no step in progress",
  [fresh.state, fresh.since, fresh.runs, fresh.leaving, fresh.version], ["starting", at, 1, null, 1]);
check("the record is in its own folder under the task home",
  readdirSync(recordDir(fresh.id)).sort(), ["journal.jsonl", "record.json"]);
check("creating it writes the first journal line",
  readJournal(fresh.id), [{ at, from: null, to: "starting", cause: "launched", by: "window" }]);
check("it reads back as written", readRecord(fresh.id), fresh);

const live = changeState(fresh.id, "live", { cause: "reported", by: "session" }, { run: { ...fresh.run, pid: 42 } }, at + 1);
check("an allowed change moves the state, applies the patch and stamps since",
  live.ok && [live.record.state, live.record.since, live.record.run.pid], ["live", at + 1, 42]);
check("the change is in the journal with its cause and who made it",
  readJournal(fresh.id).at(-1), { at: at + 1, from: "starting", to: "live", cause: "reported", by: "session" });

const refused = changeState(fresh.id, "parked", { cause: "parked by hand", by: "command" }, {}, at + 2);
check("a change the table does not allow is refused", refused, { ok: false, why: `session record ${fresh.id}: live cannot become parked.` });
check("the refusal is written to the journal and the state is kept",
  [readJournal(fresh.id).at(-1), readRecord(fresh.id)!.state],
  [{ at: at + 2, from: "live", to: "live", cause: "parked by hand", by: "command", refused: "live cannot become parked" }, "live"]);

const leaving = { intent: "park" as const, step: "asked" as const, askedAt: at + 3, deadline: at + 600_000, by: "window" as const };
changeState(fresh.id, "leaving", { cause: "park asked", by: "window" }, { leaving }, at + 3);
check("leaving holds the step in progress", readRecord(fresh.id)!.leaving, leaving);
for (const intent of ["handoff", "move"] as const) {
  const source = { ...fresh, state: "leaving" as const, leaving: { ...leaving, intent, detail: { successor: "next" } } };
  check(`${intent} alone does not confirm the source can retire`, handoffSuccessor(source), undefined);
  check(`a ready ${intent} successor is known before the source is marked ended`,
    handoffSuccessor({ ...source, leaving: { ...source.leaving, step: "successor-ready" } }), "next");
}
changeState(fresh.id, "live", { cause: "step-overdue", by: "check" }, {}, at + 4);
check("leaving for another state clears the step", readRecord(fresh.id)!.leaving, null);

check("the same state again changes no state and journals the patch",
  [changeState(fresh.id, "live", { cause: "pane seen", by: "check" }, { reason: "x" }, at + 5).ok, readRecord(fresh.id)!.since, readJournal(fresh.id).at(-1)!.to],
  [true, at + 4, "live"]);

check("updating fields keeps the state",
  (() => { const changed = updateRecord(fresh.id, { state: "ended", transcript: "/t.jsonl" }, { cause: "found transcript", by: "check" }, at + 6); return changed.ok && [changed.record.state, changed.record.transcript]; })(),
  ["live", "/t.jsonl"]);

note(fresh.id, { cause: "pane-gone", by: "check", detail: { pane: "a:1.1" } }, at + 7);
check("a note adds a journal line without changing the record",
  [readJournal(fresh.id).at(-1), readRecord(fresh.id)!.since],
  [{ at: at + 7, from: "live", to: "live", cause: "pane-gone", by: "check", detail: { pane: "a:1.1" } }, at + 4]);

check("a missing record cannot change", changeState("20990101-000000-0000", "live", launch).ok, false);
check("an id that is not a record id is refused before any path is built",
  (() => { try { recordDir("../x"); return "built"; } catch (e) { return (e as Error).message; } })(), "../x is not a session record id.");

const other = createRecord({ origin: "found", agent: "pi", run: { worktree: "/w/b", startedAt: at + 10 }, state: "live" }, { cause: "found by check", by: "check" }, at + 10);
const later = createRecord({ origin: "launched", agent: "claude", harnessId: "h-1", previous: fresh.id, run: { worktree: "/w/a", startedAt: at + 20 } }, launch, at + 20);
check("two records made in the same second get different ids", new Set([fresh.id, other.id, later.id]).size, 3);
check("a found record can start as live", other.state, "live");
check("all records are listed", allRecords().length, 3);
check("a harness id finds its newest record", recordOfHarness("h-1")!.id, later.id);
check("a worktree lists its records oldest first", recordsAt("/w/a").map((r) => r.id), [fresh.id, later.id]);

check("no report reads as none", readReport(fresh.id), undefined);
writeFileSync(join(recordDir(fresh.id), "report.json"), JSON.stringify({ pid: 42, harnessId: "h-1", at }));
check("a report reads back", readReport(fresh.id), { pid: 42, harnessId: "h-1", at });

check("no lock folder is left behind", existsSync(join(recordDir(fresh.id), "record.lock")), false);

if (fails) process.exit(1);
