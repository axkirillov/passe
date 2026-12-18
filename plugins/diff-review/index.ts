import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, existsSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";

type Options = { content: string; name?: string; cwd?: string };
type Context = { env: NodeJS.ProcessEnv; shown(source: string): void };
type Result = { edited: true; diff: string } | { edited: false } | { error: string };

const unchanged = "no changes — the human accepted the document as written";

function runnable(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function relayCommand(env: NodeJS.ProcessEnv): { path: string } | { why: string } {
  const named = env.RELAY_BIN;
  if (named) return runnable(named) ? { path: named } : { why: `\`$RELAY_BIN\` is set to \`${named}\`, which is not an executable file.` };
  const installed = join(homedir(), ".local", "bin", "relay");
  return { path: runnable(installed) ? installed : "relay" };
}

export function documentName(name: string | undefined): string {
  const safe = basename(name || "document.md").replace(/[^a-zA-Z0-9._-]/g, "-") || "document.md";
  return safe.endsWith(".md") ? safe : `${safe}.md`;
}

export const diffReview = {
  open(options: Options, ctx: Context): Promise<Result> {
    const bin = relayCommand(ctx.env);
    if ("why" in bin) return Promise.resolve({ error: bin.why });
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "passe-diff-review-")));
    const file = join(dir, documentName(options.name));
    writeFileSync(file, options.content);
    const cwd = options.cwd && existsSync(options.cwd) ? options.cwd : dir;
    const clear = () => rmSync(dir, { recursive: true, force: true });
    let child: ChildProcess;
    try {
      child = spawn(bin.path, [file], { cwd, stdio: ["ignore", "pipe", "pipe"], env: ctx.env });
    } catch (e) {
      clear();
      return Promise.resolve({ error: `\`${bin.path} ${file}\` would not start: ${e instanceof Error ? e.message : String(e)}` });
    }
    ctx.shown(file);
    return new Promise((done) => {
      let out = "";
      let err = "";
      child.stdout?.setEncoding("utf8").on("data", (chunk: string) => { out += chunk; });
      child.stderr?.setEncoding("utf8").on("data", (chunk: string) => { err += chunk; });
      child.once("error", (e) => {
        clear();
        done({ error: `\`${bin.path} ${file}\` failed: ${e.message}` });
      });
      child.once("close", (code) => {
        clear();
        const said = out.trim();
        if (code === 0 && said && said !== unchanged) return done({ edited: true, diff: out });
        if (code !== 0 && code !== 1) return done({ error: err.trim() || `relay exited ${code}.` });
        done({ edited: false });
      });
    });
  },
};
