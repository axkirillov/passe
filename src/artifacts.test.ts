import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-artifacts-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { artifactPage, markdownFile, everyArtifact, opensInChrome, shownBytes, taskOfArtifact } = await import("./artifacts.ts");
const { artifactsDir } = await import("./paths.ts");

try {
  const older = artifactsDir("20261001-100000-older");
  const newer = artifactsDir("20261002-100000-newer");
  mkdirSync(join(older, "shots"), { recursive: true });
  mkdirSync(newer, { recursive: true });
  mkdirSync(join(home, "task", "tasks", "20261003-100000-empty"), { recursive: true });
  const write = (path: string, body: string | Buffer, at: number) => {
    writeFileSync(path, body);
    utimesSync(path, at, at);
  };
  write(join(older, "report.md"), "# Report\n", 1000);
  write(join(older, "shots", "a.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]), 3000);
  write(join(older, ".hidden"), "no", 4000);
  write(join(newer, "run.log"), "one ``` two\n", 2000);

  const all = await everyArtifact();
  assert.deepEqual(all.map(a => [a.task, a.name]), [
    ["20261001-100000-older", join("shots", "a.png")],
    ["20261002-100000-newer", "run.log"],
    ["20261001-100000-older", "report.md"],
  ]);

  assert.equal(taskOfArtifact(join(older, "shots", "a.png")), "20261001-100000-older");
  assert.equal(taskOfArtifact(join(home, "task", "tasks", "20261001-100000-older", "request.md")), undefined);
  assert.equal(taskOfArtifact(join(home, "elsewhere.md")), undefined);

  assert.equal(markdownFile(join(older, "report.md")), true);
  assert.equal(markdownFile(join(newer, "run.log")), false);
  write(join(newer, "table.MARKDOWN"), "# Table\n", 2000);
  assert.equal(markdownFile(join(newer, "table.MARKDOWN")), true);

  const image = artifactPage(join(older, "shots", "a.png"));
  assert.match(image, /^# a\.png$/m);
  assert.match(image, /!\[a\.png\]\(<a\.png>\)/);

  const log = artifactPage(join(newer, "run.log"));
  assert.match(log, /^````text\none ``` two\n````$/m);

  write(join(newer, "blob.bin"), Buffer.from([1, 0, 2]), 2000);
  assert.match(artifactPage(join(newer, "blob.bin")), /Passe cannot show this kind of file\./);

  write(join(newer, "big.txt"), "x".repeat(shownBytes + 10), 2000);
  const big = artifactPage(join(newer, "big.txt"));
  assert.match(big, /The first 1\.0 MB of 1\.0 MB\./);
  assert.ok(big.length < shownBytes + 500);

  write(join(newer, "page.html"), "<h1>Hi</h1>", 2000);
  write(join(newer, "old.HTM"), "<h1>Hi</h1>", 2000);
  assert.equal(opensInChrome(join(newer, "page.html")), true);
  assert.equal(opensInChrome(join(newer, "old.HTM")), true);
  assert.equal(opensInChrome(join(newer, "big.txt")), false);
  assert.equal(opensInChrome(join(newer, "gone.html")), false);

  const folder = artifactPage(join(older, "shots"));
  assert.match(folder, /^# shots\/$/m);
  assert.match(folder, /^\| a\.png \| 5 B \|/m);
} finally {
  rmSync(home, { recursive: true, force: true });
}

console.log("ok artifacts");
