import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installPlacesFixture } from "./fixture-machines.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-log-browser-")));
process.env.HOME = home;
process.env.RELAY_QUEUE_DIR = join(home, "queue");
installPlacesFixture(join(home, "task"), home);

const { logs } = await import("./logs.ts");
const { logList, logTexts } = await import("./log-browser.ts");
const { open, save } = await import("./log.ts");
const { slug } = await import("./about.ts");
const { archivedDir, logDir, requestFile, roundDir } = await import("./paths.ts");

const physical = join(home, "development", "worktrees");
mkdirSync(physical, { recursive: true });

function wrote(id: string, text: string, at: number): string {
  const parts = text.split(/\n(?=## )/);
  const dir = logDir(id);
  mkdirSync(dir, { recursive: true });
  const listed: string[] = [];
  parts.forEach((part, i) => {
    const file = `${i}.md`;
    listed.push(`- [${/^#+\s+(.*)$/m.exec(part)?.[1] ?? file}](${file})`);
    writeFileSync(join(dir, file), part);
    utimesSync(join(dir, file), at, at);
  });
  const summary = join(dir, "SUMMARY.md");
  writeFileSync(summary, `# ${/^#\s+(.*)$/m.exec(text)?.[1] ?? id}\n\n${listed.join("\n")}\n`);
  utimesSync(summary, at, at);
  return dir;
}

function aged(id: string, at: number) {
  for (const entry of readdirSync(logDir(id))) {
    utimesSync(join(logDir(id), entry), at, at);
  }
}

function ranRound(id: string, worktree: string) {
  const dir = roundDir(id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "worktree"), worktree + "\n");
}

function archived(key: string, id: string, archivedAt: number, binned = false) {
  mkdirSync(archivedDir(), { recursive: true });
  const record = { key, cwd: "/gone", worktree: "gone", main: "main", head: "h", headRef: "refs/h", archivedAt, log: logDir(id), ...(binned ? { binned: true } : {}) };
  writeFileSync(join(archivedDir(), `${key}.json`), JSON.stringify(record, null, 2) + "\n");
}

const held = join(physical, "passe", "log-search-open");
mkdirSync(held, { recursive: true });
writeFileSync(join(held, ".git"), "gitdir: /somewhere/.git/worktrees/log-search-open\n");
open(held);
save(join(logDir(slug(held)), "prompted.md"), "# The card on screen\n\nIt has never been rendered.\n");
save(join(logDir(slug(held)), "SUMMARY.md"), "# The card on screen\n\n- [The card on screen](prompted.md)\n");
aged(slug(held), 4000);

const through = join(physical, "billing", "proj-101-refund-fix");
mkdirSync(through, { recursive: true });
wrote(slug(through), "# Refund fix\n\nthe amount goes back.\n\n## Second page\n\nwith more words.\n", 3000);

const roundId = "20260908-143748-make-all-logs-searchable-and-openable-from";
ranRound(roundId, join(physical, "passe", "torn-down"));
wrote(roundId, "# Make all logs searchable\n\nthirteen of them today.\n", 2000);

const orphan = "api-backend-webhook-cart-selection-bfa7d3";
wrote(orphan, "# Webhook cart selection\n\nno round ever ran.\n", 1000);

archived("kept-round", roundId, 5000);
archived("binned-orphan", orphan, 6000, true);
archived("binned-orphan-again", orphan, 7000, true);

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const owners = [{ sessionId: "s-held", task: held }];
const signal = new AbortController().signal;

const full = logs(owners);
assert.equal(full.length, 4, "the fixture lists four logs");
const listed = await logList(owners, signal);
assert.deepEqual(plain(listed), plain(full.map(book => ({ ...book, text: "" }))), "the metadata listing matches the full read with its text dropped");
assert.deepEqual(listed.map(book => [book.id, book.archived, book.binnedAt]), [
  [slug(held), undefined, undefined],
  [slug(through), undefined, undefined],
  [roundId, true, undefined],
  [orphan, undefined, 7000],
], "archived and binned shelves ride in with the metadata");
assert.equal(listed[0].session, "s-held", "the live owner is on its log");
assert.equal(listed[1].parts, 2, "pages are counted");
console.log("ok   log browser: metadata parity with the full read");

assert.deepEqual(plain(await logList(owners, signal, roundId)), plain([{ ...full.find(book => book.id === roundId)!, text: "" }]), "one task reads with the same metadata as the list");
assert.deepEqual(await logList(owners, signal, "20260101-000000-never-started"), [], "an unknown task reads as nothing");
await assert.rejects(logList(owners, signal, "../etc"), /Invalid task ID/);
await assert.rejects(logList(owners, signal, ""), /Invalid task ID/);
console.log("ok   log browser: a single task reads directly");

const texts = await logTexts(full.map(book => book.id), signal);
assert.deepEqual(texts, full.map(book => ({ id: book.id, text: book.text })), "page text matches the full read");
await assert.rejects(logTexts(Array.from({ length: 17 }, (_, i) => `id-${i}`), signal), /Invalid log text request/);
await assert.rejects(logTexts(["../x"], signal), /Invalid log text request/);
console.log("ok   log browser: page text parity and bounded requests");

const cancelled = new AbortController();
cancelled.abort();
await assert.rejects(logList(owners, cancelled.signal), /abort/i);
await assert.rejects(logTexts([orphan], cancelled.signal), /abort/i);
console.log("ok   log browser: an aborted read rejects");

const torn = "20260909-000000-torn-page";
mkdirSync(logDir(torn), { recursive: true });
writeFileSync(join(logDir(torn), "SUMMARY.md"), "# Torn\n\n- [Gone](gone.md)\n- [Here](here.md)\n");
writeFileSync(join(logDir(torn), "here.md"), "# Here\n\nstill here.\n");
const [tornBook] = await logList(owners, signal, torn);
assert.equal(tornBook?.parts, 1, "a listed page that is missing is not counted");
assert.equal(tornBook?.entry, join(logDir(torn), "here.md"));
const [tornText] = await logTexts([torn], signal);
assert.equal(tornText.text, "");
assert.match(tornText.why ?? "", /Could not read log text: .*gone\.md/, "a listed page that is missing fails the text read explicitly");

const bare = "20260910-000000-bare";
mkdirSync(logDir(bare), { recursive: true });
writeFileSync(join(logDir(bare), "SUMMARY.md"), "# Bare\n");
assert.deepEqual(await logList(owners, signal, bare), [], "a log without pages is not listed");
const [bareText] = await logTexts([bare], signal);
assert.match(bareText.why ?? "", /no longer has readable pages/);
const asked = "20260912-000000-asked";
mkdirSync(logDir(asked), { recursive: true });
writeFileSync(requestFile(asked), "# Asked only\n\nno log plugin wrote pages.\n");
const [askedBook] = await logList(owners, signal, asked);
assert.equal(askedBook?.entry, requestFile(asked), "a log without pages opens on the task's request");
assert.equal(askedBook?.title, "Asked only");
const [askedText] = await logTexts([asked], signal);
assert.equal(askedText.text, "# Asked only\n\nno log plugin wrote pages.\n");
const [ghost] = await logTexts(["20260911-000000-ghost"], signal);
assert.match(ghost.why ?? "", /no longer has readable pages/, "an unknown log is unreadable, not empty");
console.log("ok   log browser: missing pages are said, not hidden");

writeFileSync(join(archivedDir(), "broken.json"), "{not json");
for (const only of [undefined, asked]) {
  const warnings: string[] = [];
  const healthy = await logList(owners, signal, only, warnings);
  assert.ok(healthy.some(book => book.id === asked));
  assert.ok(warnings.includes("Could not read archived task broken.json"));
}
rmSync(join(archivedDir(), "broken.json"));
writeFileSync(join(archivedDir(), "stranger.json"), JSON.stringify({ key: "stranger" }));
assert.equal((await logList(owners, signal)).length, 6, "an archive record that is not a session is skipped");
console.log("ok   log browser: archive records are validated");

rmSync(home, { recursive: true, force: true });
console.log("\nall ok");
