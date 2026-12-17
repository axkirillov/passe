import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = mkdtempSync(join(tmpdir(), "passe-release-notes-"));
const repository = "https://example.org/passe";
const script = join(import.meta.dirname, "../.github/release-notes.sh");
const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const notes = (...publishedTags: string[]) => execFileSync("sh", [script, repository], {
  cwd, input: publishedTags.map(tag => `${tag}\n`).join(""), encoding: "utf8",
});

try {
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("commit", "--allow-empty", "-m", "Already released");
  const base = git("rev-parse", "HEAD");
  assert.match(notes(), new RegExp(`/commits/${base}`));
  git("tag", "build-base");
  git("switch", "-qc", "feature");
  git("commit", "--allow-empty", "-m", "First change");
  git("tag", "build-unpublished");
  git("commit", "--allow-empty", "-m", "Second change");
  git("tag", "build-feature");
  git("switch", "-q", "main");
  git("merge", "--no-ff", "feature", "-m", "Merge feature");
  const head = git("rev-parse", "HEAD");
  assert.equal(notes("build-base"), `## Changes since build-base\n\n- Second change\n- First change\n\n[Full diff](${repository}/compare/${base}...${head})\n`);
  assert.match(notes("build-feature", "build-base"), /Changes since build-feature\n\nNo non-merge commits/);
  git("tag", "build-merge");
  git("switch", "-q", "feature");
  assert.match(notes("build-merge", "build-feature", "build-base"), /Changes since build-base/);
} finally {
  rmSync(cwd, { force: true, recursive: true });
}
