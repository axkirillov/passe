import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-worktree-hooks-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const { pluginsDir } = await import("./plugins.ts");
const { announceWorktree, worktreeHooks } = await import("./worktree-hooks.ts");
const { createWorktree } = await import("./worktree.ts");

const dir = pluginsDir();
const seen = join(home, "seen.jsonl");
const plugin = (name: string, files: Record<string, string>) => {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, "package.json"), '{"type":"module"}\n');
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, name, file), text);
};
const recorder = (name: string) => `import { appendFileSync } from "node:fs";
export function worktreeReady(event) { appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ plugin: ${JSON.stringify(name)}, ...event }) + "\\n"); }
`;
const events = () => readFileSync(seen, "utf8").trim().split("\n").map(line => JSON.parse(line));

try {
  assert.deepEqual(worktreeHooks(dir), [], "no plugins folder means no hooks");

  plugin("alpha", { "index.ts": "export {};\n", "worktree-hook.ts": recorder("alpha") });
  plugin("beta", { "index.ts": "export {};\n", "worktree-hook.ts": 'export function worktreeReady() { throw new Error("cannot link"); }\n' });
  plugin("gamma", { "index.ts": "export {};\n", "worktree-hook.ts": "export const worktreeReady = 1;\n" });
  plugin("delta", { "index.ts": "export {};\n" });
  plugin("omega", { "worktree-hook.ts": recorder("omega") });
  plugin("zeta", { "index.ts": "export {};\n", "worktree-hook.ts": recorder("zeta") });

  const warnings: string[] = [];
  announceWorktree({ worktree: "/w/tree", main: "/r/main", how: "rebuilt" }, dir, line => warnings.push(line));
  assert.deepEqual(events(), [
    { plugin: "alpha", worktree: "/w/tree", main: "/r/main", how: "rebuilt" },
    { plugin: "zeta", worktree: "/w/tree", main: "/r/main", how: "rebuilt" },
  ], "every plugin with a hook and an index.ts is called, and one that throws does not stop the next");
  assert.deepEqual(warnings, [
    "passe: plugin gamma: worktree-hook.ts needs a worktreeReady function.",
    "passe: plugin beta: cannot link",
  ]);

  rmSync(seen);
  const main = join(home, "repo");
  mkdirSync(main);
  const git = (...args: string[]) => execFileSync("git", ["-C", main, ...args], { stdio: "ignore" });
  git("init", "--quiet", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "initial");
  const central = join(home, "worktrees");
  const tree = createWorktree(main, "hooked", central);
  assert.equal(tree, join(central, "repo", "hooked"), "a failing hook does not stop the new worktree");
  assert.deepEqual(events().map(event => [event.plugin, event.worktree, event.main, event.how]), [
    ["alpha", tree, main, "created"],
    ["zeta", tree, main, "created"],
  ]);
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log("worktree hooks passed");
