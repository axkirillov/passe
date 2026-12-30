import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { buildRepository } from "./app-update.ts";
import { readInit, renamedPlugins, starterInit } from "./init-script.ts";
import { editedInPlace, installPluginDir, readInstallMeta } from "./plugin-install.ts";

export { starterDefaults, starterInit } from "./init-script.ts";

export type DefaultsSource = { kind: "local"; dir: string } | { kind: "git"; url: string; commit?: string; shipped?: string };

export function defaultsSource(dist: string, commit: string | undefined): DefaultsSource {
  const local = resolve(dist, "..", "plugins");
  if (existsSync(local)) return { kind: "local", dir: local };
  const shipped = resolve(dist, "..", "default-plugins");
  return { kind: "git", url: `https://github.com/${buildRepository}.git`, ...(commit && { commit }), ...(commit && existsSync(shipped) && { shipped }) };
}

function shippedTrees(shipped: string | undefined): Record<string, string> {
  if (!shipped) return {};
  try { return Object.fromEntries(readFileSync(join(shipped, "trees"), "utf8").trim().split("\n").map(line => line.split(" ") as [string, string])); }
  catch { return {}; }
}

export type FetchRepository = (url: string, commit: string | undefined, target: string) => string;

const git = (args: string[]) => execFileSync("git", args, { encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] }).trim();

export const fetchRepository: FetchRepository = (url, commit, target) => {
  if (commit) {
    git(["init", "--quiet", target]);
    git(["-C", target, "fetch", "--quiet", "--depth", "1", url, commit]);
    git(["-C", target, "checkout", "--quiet", "FETCH_HEAD"]);
  } else {
    git(["clone", "--quiet", "--depth", "1", url, target]);
  }
  return git(["-C", target, "rev-parse", "HEAD"]);
};

export type PreparedDefaults = { wroteStarter: boolean; installed: string[]; updated: string[]; problems: string[] };

function carrySettings(old: string, next: string): void {
  if (existsSync(join(next, "index.ts"))) return;
  for (const file of ["plugin.json", ...readInstallMeta(old)?.documents ?? []]) {
    if (!existsSync(join(old, file)) || existsSync(join(next, file))) continue;
    mkdirSync(next, { recursive: true });
    copyFileSync(join(old, file), join(next, file));
  }
}

function retireOld(old: string, next: string): string | undefined {
  if (!existsSync(join(next, "index.ts"))) return undefined;
  const edited = editedInPlace(old);
  if (edited.length) return `Passe now ships ${basename(old)} as ${basename(next)} and no longer loads ${old}, which was edited in place (${edited.join(", ")}). Move those edits to a plugin of your own, then remove the folder.`;
  rmSync(old, { recursive: true, force: true });
  return undefined;
}

export function prepareDefaults(pluginsDir: string, init: string, source: DefaultsSource, fetch: FetchRepository = fetchRepository): PreparedDefaults {
  const home = resolve(pluginsDir);
  const renamed = [...renamedPlugins].map(([from, to]) => [join(home, from), join(home, to)] as const).filter(([old]) => readInstallMeta(old)?.managedByInit);
  for (const [old, next] of renamed) carrySettings(old, next);
  const done = installDefaults(home, init, source, fetch);
  for (const [old, next] of renamed) {
    const problem = retireOld(old, next);
    if (problem) done.problems.push(problem);
  }
  return done;
}

function installDefaults(pluginsDir: string, init: string, source: DefaultsSource, fetch: FetchRepository): PreparedDefaults {
  const done: PreparedDefaults = { wroteStarter: false, installed: [], updated: [], problems: [] };
  if (!existsSync(init)) {
    mkdirSync(dirname(init), { recursive: true });
    writeFileSync(init, starterInit());
    done.wroteStarter = true;
  }
  const requested = [...new Set(readInit(init).requested)].filter(dir => dirname(dir) === pluginsDir && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(basename(dir)));
  const missing = requested.filter(dir => !existsSync(join(dir, "index.ts")));
  const trees = shippedTrees(source.kind === "git" ? source.shipped : undefined);
  const stale = source.kind === "git" && source.commit
    ? requested.filter(dir => {
      const meta = existsSync(join(dir, "index.ts")) ? readInstallMeta(dir) : undefined;
      return meta?.managedByInit && meta.kind === "git" && meta.source === source.url && meta.subpath === `plugins/${basename(dir)}` && meta.commit !== source.commit && !(meta.tree && meta.tree === trees[basename(dir)]);
    })
    : [];
  if (!missing.length && !stale.length) return done;

  let stage: string | undefined;
  try {
    let root: string;
    let commit: string | undefined;
    if (source.kind === "local") root = source.dir;
    else if (source.shipped) {
      root = source.shipped;
      commit = source.commit;
    }
    else {
      stage = mkdtempSync(join(tmpdir(), "passe-defaults-"));
      try {
        commit = fetch(source.url, source.commit, join(stage, "repo"));
      } catch (e) {
        done.problems.push(`Passe could not download ${[...missing, ...stale].map(dir => basename(dir)).join(", ")} from ${source.url}: ${e instanceof Error ? e.message : String(e)}`);
        return done;
      }
      root = join(stage, "repo", "plugins");
    }
    for (const dir of [...missing, ...stale]) {
      const name = basename(dir);
      const from = join(root, name);
      if (!existsSync(join(from, "index.ts"))) {
        if (missing.includes(dir)) done.problems.push(`init.ts uses ${dir}, which does not exist, and passe ships no plugin named ${name}.`);
        continue;
      }
      const meta = source.kind === "local"
        ? { kind: "local" as const, source: from }
        : { kind: "git" as const, source: source.url, subpath: `plugins/${name}`, ...(commit && { commit }), ...(trees[name] && { tree: trees[name] }) };
      try {
        installPluginDir(from, dir, { ...meta, managedByInit: true });
        (missing.includes(dir) ? done.installed : done.updated).push(name);
      } catch (e) {
        done.problems.push(`Passe could not ${missing.includes(dir) ? "install" : "update"} ${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } finally {
    if (stage) rmSync(stage, { recursive: true, force: true });
  }
  return done;
}
