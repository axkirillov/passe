import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-parked-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");

const { all, ask, forget, keyOf, noteOf, notePath, parked, read, recordPath, settled, unask, waiting, noted } =
  await import("./parked.ts");
const { slug } = await import("./about.ts");
const { parkedDir } = await import("./paths.ts");

function tree(name: string): string {
  const path = join(home, "development", "worktrees", "passe", name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, ".git"), `gitdir: /somewhere/.git/worktrees/${name}\n`);
  return path;
}

const one = tree("session-parking");
const two = tree("pane-layout");

const asking = (cwd: string, sessionId: string) => ({
  cwd,
  mode: "park" as const,
  agent: "claude" as const,
  worktree: cwd.split("/").pop()!,
  repo: "passe",
  sessionId,
  pid: 4_000,
  log: join(home, "task", "logs", "book"),
});

try {
  assert.equal(keyOf(one), slug(one));
  assert.equal(recordPath(keyOf(one)), join(parkedDir(), `${slug(one)}.json`));
  assert.equal(notePath(keyOf(one)), join(parkedDir(), `${slug(one)}.md`));
  assert.deepEqual(all(), []);
  assert.deepEqual(waiting(), []);
  assert.deepEqual(parked(), []);

  const record = ask(asking(one, "sid-one"), 1_000);
  assert.equal(record.key, keyOf(one));
  assert.equal(record.askedAt, 1_000);
  assert.equal(record.parkedAt, undefined);
  assert.equal(existsSync(recordPath(record.key)), true);
  assert.deepEqual(read(record.key), record);
  assert.deepEqual(waiting().map((p) => p.sessionId), ["sid-one"]);
  assert.deepEqual(parked(), []);
  assert.equal(record.notedAt, undefined);

  assert.throws(() => noted(record.key, "   \n\n"), /empty/);
  assert.equal(read(record.key)?.notedAt, undefined);
  assert.equal(noted(record.key, "# Where it stopped\n\nThe store is written.\nThe wiring is not.\nMore.\n", 1_500)?.notedAt, 1_500);
  assert.equal(read(record.key)?.notedAt, 1_500);
  assert.equal(noted("no-such-key", "A note."), undefined);
  assert.equal(noteOf(record.key), "The store is written. The wiring is not.");
  assert.deepEqual(waiting().map((p) => p.note), ["The store is written. The wiring is not."]);

  const done = settled(record.key, 2_000);
  assert.equal(done?.parkedAt, 2_000);
  assert.equal(done?.askedAt, 1_000);
  assert.deepEqual(waiting(), []);
  assert.deepEqual(parked().map((p) => p.sessionId), ["sid-one"]);
  assert.equal(settled("no-such-key"), undefined);

  const second = ask(asking(two, "sid-two"), 3_000);
  writeFileSync(notePath(second.key), "Half a thought.\n");
  settled(second.key, 4_000);
  assert.deepEqual(parked().map((p) => p.sessionId), ["sid-two", "sid-one"]);

  unask(second);
  assert.equal(existsSync(recordPath(second.key)), true);

  const third = ask(asking(two, "sid-three"), 5_000);
  assert.equal(third.parkedAt, undefined);
  assert.equal(third.notedAt, undefined);
  assert.equal(existsSync(notePath(third.key)), false);
  unask(third);
  assert.equal(existsSync(recordPath(third.key)), false);
  assert.deepEqual(all().map((p) => p.sessionId), ["sid-one"]);

  writeFileSync(join(parkedDir(), "not-json.txt"), "ignore me\n");
  writeFileSync(join(parkedDir(), "broken.json"), "{ not json\n");
  writeFileSync(join(parkedDir(), "thin.json"), JSON.stringify({ key: "thin" }) + "\n");
  writeFileSync(
    join(parkedDir(), "pidless.json"),
    JSON.stringify({ key: "pidless", cwd: one, agent: "claude", worktree: "w", sessionId: "s", askedAt: 7 }) + "\n",
  );
  assert.deepEqual(all().map((p) => p.sessionId), ["sid-one"]);
  assert.equal(read("broken"), undefined);
  assert.equal(read("thin"), undefined);
  assert.equal(read("pidless"), undefined);
  assert.equal(read("missing"), undefined);

  writeFileSync(notePath("silent"), "# only a heading\n\n   \n");
  assert.equal(noteOf("silent"), undefined);
  assert.equal(noteOf("never-written"), undefined);

  writeFileSync(
    recordPath("hand-written"),
    JSON.stringify({ key: "hand-written", cwd: one, agent: "pi", worktree: "w", sessionId: "s", pid: 1, askedAt: 7, parkedAt: 8 }) + "\n",
  );
  assert.equal(read("hand-written")?.agent, "pi");
  writeFileSync(
    recordPath("odd-agent"),
    JSON.stringify({ key: "odd-agent", cwd: one, agent: "nonsense", worktree: "w", sessionId: "s", pid: 1, askedAt: 7 }) + "\n",
  );
  assert.equal(read("odd-agent")?.agent, "nonsense", "an unavailable plugin retains ownership of its parked sessions");
  writeFileSync(recordPath("odd-agent"), JSON.stringify({ ...read("odd-agent"), agent: "bad/id" }));
  assert.equal(read("odd-agent")?.agent, "claude");

  assert.equal(JSON.parse(readFileSync(recordPath(record.key), "utf8")).note, undefined);
  writeFileSync(notePath(record.key), "Stopped at gate five.\n");
  forget(record.key);
  assert.equal(existsSync(recordPath(record.key)), false);
  assert.equal(readFileSync(notePath(record.key), "utf8"), "Stopped at gate five.\n");
  forget("never-there");

  const again = ask(asking(one, "sid-again"), 9_000);
  writeFileSync(notePath(again.key), "First round.\n");
  ask(asking(one, "sid-again"), 10_000);
  assert.equal(existsSync(notePath(again.key)), false);

  console.log("ok   parked");
} catch (e) {
  console.error(e);
  process.exit(1);
}
