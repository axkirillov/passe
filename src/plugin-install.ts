import { harnesses } from "./harness-plugins.ts";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { pluginApiFile } from "./paths.ts";
import { passEnv } from "./pass-env.ts";
import { folderSettingsProblems } from "./plugin-settings.ts";
import { loadPlugins, pluginsDir } from "./plugins.ts";
import { buildRepository, latestBuildArgs, parsePublishedBuild, type Build } from "./published-build.ts";

export type PluginSource = { kind: "local"; path: string } | { kind: "git"; url: string; subpath?: string };

export type PluginInstallMeta = {
  source: string;
  kind: "local" | "git";
  subpath?: string;
  commit?: string;
  tree?: string;
  managedByInit?: boolean;
  documents?: string[];
  build?: string;
  installedAt: string;
  files?: Record<string, string>;
};

export type InstalledPlugin = { name: string; dir: string; updated: boolean };

export type ListedPlugin = {
  name: string;
  dir: string;
  meta?: PluginInstallMeta;
  provides: string[];
};

export type CloneGit = (url: string, targetDir: string, ref?: Build | "main") => void;

export type InstallOptions = { dir?: string; clone?: CloneGit; now?: Date; force?: boolean };

export const pluginUsage = [
  "usage: passe plugin install <source> [<name>...] [--force] [--dev]  install plugins from a folder, git URL, or GitHub owner/repo[/subpath]",
  "                                                  --dev installs Passe plugins from main instead of the latest published build",
  "       passe plugin list                          list installed plugins and what they provide",
  "       passe plugin update [<name>] [--force]     refresh one or all installed plugins from their source",
  "                                                  --force replaces files that were edited in place",
  "       passe plugin remove <name>                 remove an installed plugin",
  "       passe plugin check <folder|init.ts> [--data <json>] check a plugin or configuration against a stand-in passe",
].join("\n");

const metaFileName = ".passe-plugin.json";
const pluginNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const githubShorthand = /^([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)(?:\/(.+))?$/;
const gitUrlPattern = /^(?:https?:\/\/|ssh:\/\/|file:\/\/|git@)/;

function expandHome(input: string): string {
  if (input === "~") return homedir();
  return input.startsWith("~/") ? join(homedir(), input.slice(2)) : input;
}

export function parsePluginSource(raw: string): PluginSource {
  const value = raw.trim();
  if (!value) throw new Error("a plugin source is required.");
  const expanded = expandHome(value);
  if (existsSync(expanded) || value.startsWith("/") || value.startsWith("./") || value.startsWith("../") || value === "~" || value.startsWith("~/")) {
    return { kind: "local", path: resolve(expanded) };
  }
  if (gitUrlPattern.test(value)) {
    const hash = value.indexOf("#");
    const url = hash < 0 ? value : value.slice(0, hash);
    const subpath = hash < 0 ? undefined : value.slice(hash + 1).replace(/^\/+|\/+$/g, "") || undefined;
    return { kind: "git", url, ...(subpath && { subpath }) };
  }
  const match = githubShorthand.exec(value);
  if (match) {
    const subpath = match[2]?.replace(/^\/+|\/+$/g, "") || undefined;
    return { kind: "git", url: `https://github.com/${match[1]}.git`, ...(subpath && { subpath }) };
  }
  throw new Error(`cannot resolve plugin source "${value}": pass a local folder, a git URL, or GitHub owner/repo[/subpath].`);
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function discoverPluginsIn(rootDir: string, names: readonly string[] = []): { name: string; dir: string }[] {
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    throw new Error(`plugin source directory does not exist: ${rootDir}`);
  }
  if (existsSync(join(rootDir, "index.ts"))) {
    const name = basename(rootDir);
    if (!pluginNamePattern.test(name)) throw new Error(`invalid plugin name "${name}".`);
    if (names.length && !names.includes(name)) {
      throw new Error(`${rootDir} contains only plugin "${name}", not ${names.join(", ")}.`);
    }
    return [{ name, dir: rootDir }];
  }
  const found: { name: string; dir: string }[] = [];
  for (const entry of readdirSync(rootDir).sort()) {
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const candidate = join(rootDir, entry);
    try {
      if (!statSync(candidate).isDirectory()) continue;
    } catch {
      continue;
    }
    if (!existsSync(join(candidate, "index.ts"))) continue;
    if (!pluginNamePattern.test(entry)) continue;
    found.push({ name: entry, dir: candidate });
  }
  if (!found.length) throw new Error(`no plugins with index.ts found in ${rootDir}.`);
  if (!names.length) return found;
  const missing = names.filter((name) => !found.some((one) => one.name === name));
  if (missing.length) {
    throw new Error(`plugin${missing.length === 1 ? "" : "s"} not found in ${rootDir}: ${missing.join(", ")} (available: ${found.map((one) => one.name).join(", ")}).`);
  }
  return found.filter((one) => names.includes(one.name));
}

function isPasseRepository(url: string): boolean {
  const repo = /^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/(?:git@)?github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url)?.[1];
  return repo?.toLowerCase() === buildRepository;
}

function publishedBuild(): Build {
  let out: string;
  try {
    out = execFileSync(passEnv("GH") ?? "gh", latestBuildArgs, { encoding: "utf8", timeout: 60_000, stdio: "pipe" });
  } catch {
    throw new Error("Could not read the latest published Passe build. Check that gh is installed and signed in, then retry.");
  }
  const build = parsePublishedBuild(out);
  if (!build) throw new Error("The latest Passe release is not a valid published build.");
  return build;
}

function defaultCloneGit(url: string, targetDir: string, ref?: Build | "main"): void {
  const branch = ref === "main" ? ref : ref?.tag;
  const options = { encoding: "utf8", timeout: 120_000, stdio: "pipe" } as const;
  execFileSync("git", ["clone", "--depth", "1", "--quiet", ...(branch ? ["--branch", branch] : []), url, targetDir], options);
  if (ref && ref !== "main") {
    const head = execFileSync("git", ["-C", targetDir, "rev-parse", "HEAD"], options).trim();
    if (head !== ref.commit) throw new Error(`The published tag ${ref.tag} no longer matches the release commit.`);
  }
}

function clonePluginSource(url: string, repoDir: string, clone: CloneGit, dev = false): string | undefined {
  const build = !dev && isPasseRepository(url) ? publishedBuild() : undefined;
  clone(url, repoDir, dev ? "main" : build);
  return build?.tag;
}

function isPythonCache(entry: string): boolean {
  return entry === "__pycache__" || entry.endsWith(".pyc");
}

function shouldCopyEntry(srcRoot: string, currentPath: string): boolean {
  if (currentPath === srcRoot) return true;
  const rel = relative(srcRoot, currentPath);
  const parts = rel.split(sep);
  if (parts.some((part) => part === ".git" || part === "node_modules")) return false;
  const file = parts[parts.length - 1]!;
  if (isPythonCache(file) || file === metaFileName) return false;
  if (file.endsWith(".test.ts") || file.endsWith(".test.mjs")) return false;
  return true;
}

export function pluginTsconfig(api = pluginApiFile()): string {
  return `${JSON.stringify({
    compilerOptions: {
      target: "es2022",
      module: "nodenext",
      moduleResolution: "nodenext",
      allowImportingTsExtensions: true,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      paths: { "passe/plugin-api": [api] },
    },
  }, null, 2)}\n`;
}

function fileHashes(dir: string, base = ""): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const entry of readdirSync(join(dir, base)).sort()) {
    const rel = base ? `${base}/${entry}` : entry;
    if (isPythonCache(entry) || entry === "node_modules" || entry === ".git" || rel === metaFileName || rel === "plugin.json") continue;
    const path = join(dir, rel);
    const stat = lstatSync(path);
    if (stat.isDirectory()) Object.assign(hashes, fileHashes(dir, rel));
    else if (stat.isFile()) hashes[rel] = createHash("sha256").update(readFileSync(path)).digest("hex");
  }
  return hashes;
}

export function editedInPlace(pluginDir: string): string[] {
  const meta = readInstallMeta(pluginDir);
  const recorded = meta?.files;
  if (!recorded) return [];
  const current = fileHashes(pluginDir);
  for (const file of meta?.documents ?? []) delete current[file];
  const tracked = Object.keys(recorded).filter(path => !path.split("/").some(isPythonCache));
  return [...new Set([...tracked, ...Object.keys(current)])].sort().filter((path) => recorded[path] !== current[path]);
}

export function installPluginDir(
  srcDir: string,
  destDir: string,
  meta: Omit<PluginInstallMeta, "installedAt" | "files">,
  now = new Date(),
  force = false,
): InstalledPlugin {
  const name = basename(destDir);
  if (!pluginNamePattern.test(name)) throw new Error(`invalid plugin name "${name}".`);
  const parent = dirname(destDir);
  mkdirSync(parent, { recursive: true });
  const existed = existsSync(destDir);
  const edited = existed && !force ? editedInPlace(destDir) : [];
  if (edited.length) {
    throw new Error(`plugin "${name}" was edited in place (${edited.join(", ")}). Move those edits to its source, or pass --force to replace them.`);
  }
  const previous = readInstallMeta(destDir);
  let documents = previous?.documents ?? [];
  if (meta.managedByInit && existed && !existsSync(join(destDir, "index.ts"))) {
    const contents = readdirSync(destDir, { withFileTypes: true });
    const settings = contents.some(file => file.isFile() && file.name === "plugin.json");
    if (lstatSync(destDir).isSymbolicLink() || contents.some(file => !file.isFile() || !settings || (file.name !== "plugin.json" && !userDocument(file.name)))) {
      throw new Error(`${destDir} contains files other than settings and Markdown documents. Move them before installing.`);
    }
    documents = contents.map(file => file.name).filter(userDocument);
  }
  const existingSettingsPath = join(destDir, "plugin.json");
  let preservedSettings: Buffer | undefined;
  if (existsSync(existingSettingsPath)) {
    preservedSettings = readFileSync(existingSettingsPath);
  }

  const staging = join(parent, `.installing-${name}-${process.pid}-${Date.now()}`);
  try {
    cpSync(srcDir, staging, {
      recursive: true,
      dereference: true,
      filter: (current) => shouldCopyEntry(srcDir, current),
    });
    if (preservedSettings !== undefined) {
      writeFileSync(join(staging, "plugin.json"), preservedSettings);
    }
    if (!existsSync(join(staging, "package.json"))) {
      writeFileSync(join(staging, "package.json"), `${JSON.stringify({ type: "module" }, null, 2)}\n`);
    }
    if (!existsSync(join(staging, "tsconfig.json"))) {
      writeFileSync(join(staging, "tsconfig.json"), pluginTsconfig());
    }
    if (existsSync(join(staging, "skills"))) {
      for (const plugin of harnesses().values()) plugin.prepareSkills?.(staging, name);
    }
    const misfits = preservedSettings === undefined ? [] : folderSettingsProblems(staging);
    if (misfits.length) {
      throw new Error(`the kept plugin.json of "${name}" does not fit the new build: ${misfits.join(" ")} The installed build is unchanged.`);
    }
    const record: PluginInstallMeta = { ...meta, installedAt: now.toISOString(), files: fileHashes(staging) };
    for (const file of documents) {
      if (!existsSync(join(destDir, file))) continue;
      if (existsSync(join(staging, file))) throw new Error(`The new build includes ${file}, which would overwrite a local document.`);
      if (!lstatSync(join(destDir, file)).isFile()) throw new Error(`${file} must be a regular file.`);
      cpSync(join(destDir, file), join(staging, file));
    }
    if (documents.length) record.documents = documents;
    writeFileSync(join(staging, metaFileName), `${JSON.stringify(record, null, 2)}\n`);
    const backup = staging + ".previous";
    if (existed) renameSync(destDir, backup);
    try {
      renameSync(staging, destDir);
    } catch (error) {
      if (existed) renameSync(backup, destDir);
      throw error;
    }
    if (existed) rmSync(backup, { recursive: true, force: true });
  } catch (e) {
    rmSync(staging, { recursive: true, force: true });
    throw e;
  }
  return { name, dir: destDir, updated: existed };
}

function userDocument(name: unknown): name is string {
  return typeof name === "string" && /^[a-zA-Z0-9][a-zA-Z0-9 _.-]*\.md$/.test(name);
}

export function readInstallMeta(pluginDir: string): PluginInstallMeta | undefined {
  const file = join(pluginDir, metaFileName);
  if (!existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    if (typeof raw.source !== "string" || (raw.kind !== "local" && raw.kind !== "git") || typeof raw.installedAt !== "string") {
      return undefined;
    }
    const files = raw.files && typeof raw.files === "object" && !Array.isArray(raw.files)
      && Object.values(raw.files).every((hash) => typeof hash === "string")
      ? raw.files as Record<string, string>
      : undefined;
    return {
      source: raw.source,
      kind: raw.kind,
      ...(typeof raw.subpath === "string" && raw.subpath ? { subpath: raw.subpath } : {}),
      ...(Array.isArray(raw.documents) && { documents: raw.documents.filter(userDocument) }),
      ...(raw.managedByInit === true && { managedByInit: true }),
      ...(typeof raw.commit === "string" && raw.commit ? { commit: raw.commit } : {}),
      ...(typeof raw.tree === "string" && raw.tree ? { tree: raw.tree } : {}),
      ...(typeof raw.build === "string" && raw.build ? { build: raw.build } : {}),
      installedAt: raw.installedAt,
      ...(files && { files }),
    };
  } catch {
    return undefined;
  }
}

export function installPlugins(
  source: string,
  names: readonly string[] = [],
  options: InstallOptions & { dev?: boolean } = {},
): InstalledPlugin[] {
  const destRoot = options.dir ?? pluginsDir();
  const parsed = parsePluginSource(source);
  if (options.dev && (parsed.kind !== "git" || !isPasseRepository(parsed.url))) {
    throw new Error(`--dev only applies to plugins from ${buildRepository}.`);
  }
  const now = options.now ?? new Date();
  if (parsed.kind === "local") {
    const found = discoverPluginsIn(parsed.path, names);
    return found.map((one) => installPluginDir(one.dir, join(destRoot, one.name), { kind: "local", source: one.dir }, now, options.force));
  }
  const clone = options.clone ?? defaultCloneGit;
  const stage = mkdtempSync(join(tmpdir(), "passe-plugin-git-"));
  try {
    const repoDir = join(stage, "repo");
    const build = clonePluginSource(parsed.url, repoDir, clone, options.dev);
    const searchRoot = parsed.subpath ? resolve(repoDir, parsed.subpath) : repoDir;
    if (!inside(repoDir, searchRoot)) throw new Error(`invalid subpath "${parsed.subpath}".`);
    let found;
    try {
      found = discoverPluginsIn(searchRoot, names);
    } catch (error) {
      if (!build || !(error instanceof Error)) throw error;
      const detail = error.message.replace(repoDir, build);
      throw new Error(`${detail} Wait for a new Passe build or use --dev for main.`);
    }
    return found.map((one) => {
      const rel = relative(repoDir, one.dir);
      const subpath = rel ? rel.split(sep).join("/") : undefined;
      return installPluginDir(one.dir, join(destRoot, one.name), { kind: "git", source: parsed.url, subpath, build }, now, options.force);
    });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export function updatePlugins(
  name?: string,
  options: InstallOptions = {},
): InstalledPlugin[] {
  const destRoot = options.dir ?? pluginsDir();
  if (!existsSync(destRoot)) {
    throw new Error(name ? `plugin "${name}" is not installed.` : "no plugins are installed.");
  }
  const targets = name
    ? [name]
    : readdirSync(destRoot).sort().filter((entry) => !entry.startsWith(".") && existsSync(join(destRoot, entry, "index.ts")));
  if (!targets.length) throw new Error("no plugins are installed.");

  const entries: { name: string; meta: PluginInstallMeta }[] = [];
  for (const target of targets) {
    if (!pluginNamePattern.test(target)) throw new Error(`invalid plugin name "${target}".`);
    const pluginDir = join(destRoot, target);
    if (!existsSync(join(pluginDir, "index.ts"))) throw new Error(`plugin "${target}" is not installed.`);
    const meta = readInstallMeta(pluginDir);
    if (!meta) throw new Error(`plugin "${target}" has no install record; reinstall it with passe plugin install <source>.`);
    if (meta.managedByInit && !name) continue;
    entries.push({ name: target, meta });
  }

  const now = options.now ?? new Date();
  const clone = options.clone ?? defaultCloneGit;
  const results: InstalledPlugin[] = [];
  const gitGroups = new Map<string, { name: string; meta: PluginInstallMeta }[]>();

  for (const entry of entries) {
    if (entry.meta.kind === "local") {
      if (!existsSync(join(entry.meta.source, "index.ts"))) {
        throw new Error(`local source for plugin "${entry.name}" no longer exists: ${entry.meta.source}`);
      }
      results.push(installPluginDir(entry.meta.source, join(destRoot, entry.name), { kind: "local", source: entry.meta.source, managedByInit: entry.meta.managedByInit }, now, options.force));
    } else {
      const list = gitGroups.get(entry.meta.source) ?? [];
      list.push(entry);
      gitGroups.set(entry.meta.source, list);
    }
  }

  for (const [url, group] of gitGroups) {
    const stage = mkdtempSync(join(tmpdir(), "passe-plugin-git-"));
    try {
      const repoDir = join(stage, "repo");
      const build = clonePluginSource(url, repoDir, clone);
      for (const { name: target, meta } of group) {
        const srcDir = meta.subpath ? resolve(repoDir, meta.subpath) : repoDir;
        if (!inside(repoDir, srcDir) || !existsSync(join(srcDir, "index.ts"))) {
          throw new Error(`plugin "${target}" was not found in ${build ?? url}${meta.subpath ? `/${meta.subpath}` : ""}.`);
        }
        results.push(installPluginDir(srcDir, join(destRoot, target), { kind: "git", source: url, subpath: meta.subpath, build, managedByInit: meta.managedByInit, commit: meta.commit }, now, options.force));
      }
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }

  return results;
}

export function removePlugin(name: string, dir = pluginsDir()): string {
  if (!pluginNamePattern.test(name)) throw new Error(`invalid plugin name "${name}".`);
  const target = join(dir, name);
  let present = false;
  try {
    lstatSync(target);
    present = true;
  } catch {}
  if (!present) throw new Error(`plugin "${name}" is not installed.`);
  rmSync(target, { recursive: true, force: true });
  return target;
}

export async function listInstalledPlugins(dir = pluginsDir()): Promise<{ plugins: ListedPlugin[]; problems: string[] }> {
  const loaded = await loadPlugins(dir);
  const plugins = loaded.plugins.map((plugin) => {
    const provides: string[] = [];
    if (plugin.errorAction) provides.push(`errorAction (${plugin.errorAction.label})`);
    for (const command of plugin.cli ?? []) provides.push(`cli (passe ${command.name})`);
    if (plugin.askCard) provides.push(`askCard (${plugin.askCard.kind})`);
    if (plugin.commands) provides.push(`commands (${plugin.commands.map((command) => command.id).join(", ")})`);
    if (plugin.palette) provides.push("palette (replaces the default)");
    if (plugin.diffReview) provides.push("diffReview");
    if (plugin.activity) provides.push("activity");
    if (plugin.inboxSource) provides.push("inboxSource");
    if (plugin.workflows) provides.push("workflows");
    if (plugin.waiting) provides.push("waiting (replaces the default)");
    if (plugin.pane && plugin.paneSettings) provides.push(`pane (${plugin.paneSettings.side}, ${plugin.paneSettings.width}px)`);
    if (existsSync(join(plugin.dir, "machine-provider.ts"))) provides.push("machines");
    if (existsSync(join(plugin.dir, "harness.ts"))) provides.push("harness");
    if (existsSync(join(plugin.dir, "launch.ts"))) provides.push("session launch");
    if (existsSync(join(plugin.dir, "multiplexer.ts"))) provides.push("multiplexer");
    if (existsSync(join(plugin.dir, "expo.ts"))) provides.push("expo");
    if (plugin.doneHistory) provides.push("doneHistory");
    if (plugin.line) provides.push("line");
    if (plugin.lineContribution) provides.push("lineContribution");
    if (plugin.wakeCondition) provides.push("wakeCondition");
    if (plugin.requests) provides.push("requests");
    if (plugin.rowActions) provides.push("rowActions (replaces the default)");
    if (plugin.lineButton) provides.push("lineButton");
    if (plugin.usage) provides.push("usage");
    if (plugin.skillsDir) provides.push("skills");
    return {
      name: plugin.name,
      dir: plugin.dir,
      meta: readInstallMeta(plugin.dir),
      provides,
    };
  });
  return { plugins, problems: loaded.problems };
}

export async function runPluginCli(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  if (!sub || sub === "-h" || sub === "--help") {
    console.log(pluginUsage);
    return 0;
  }
  if (sub === "install") {
    const force = rest.includes("--force");
    const dev = rest.includes("--dev");
    const [source, ...names] = rest.filter((arg) => arg !== "--force" && arg !== "--dev");
    if (!source || source.startsWith("-") || names.some((n) => n.startsWith("-"))) throw new Error(pluginUsage);
    const installed = installPlugins(source, names, { force, dev });
    if (dev) console.error("passe: installed from main. Update checks may fail until these plugins are published.");
    for (const one of installed) {
      console.log(`passe: ${one.updated ? "updated" : "installed"} plugin ${one.name} (${one.dir})`);
    }
    return 0;
  }
  if (sub === "list") {
    if (rest.length) throw new Error(pluginUsage);
    const { plugins, problems } = await listInstalledPlugins();
    if (!plugins.length && !problems.length) {
      console.log(`passe: no plugins installed in ${pluginsDir()}`);
      return 0;
    }
    for (const plugin of plugins) {
      const from = plugin.meta
        ? `${plugin.meta.source}${plugin.meta.subpath ? ` (${plugin.meta.subpath})` : ""}`
        : "unmanaged";
      const caps = plugin.provides.length ? plugin.provides.join(", ") : "nothing exported";
      console.log(`${plugin.name}  [${caps}]  <- ${from}`);
    }
    for (const problem of problems) console.error(`passe: ${problem}`);
    return problems.length ? 1 : 0;
  }
  if (sub === "update") {
    const force = rest.includes("--force");
    const names = rest.filter((arg) => arg !== "--force");
    if (names.length > 1 || (names[0] && names[0].startsWith("-"))) throw new Error(pluginUsage);
    const updated = updatePlugins(names[0], { force });
    for (const one of updated) {
      console.log(`passe: updated plugin ${one.name} (${one.dir})`);
    }
    return 0;
  }
  if (sub === "check") {
    const [folder, flag, data, ...extra] = rest;
    if (!folder || folder.startsWith("-") || extra.length || (flag !== undefined && (flag !== "--data" || data === undefined))) throw new Error(pluginUsage);
    const { checkPlugin, formatReport } = await import("./plugin-check.ts");
    const report = await checkPlugin(expandHome(folder), data === undefined ? {} : { cardData: JSON.parse(data) });
    console.log(formatReport(report));
    return report.clean ? 0 : 1;
  }
  if (sub === "remove") {
    if (rest.length !== 1 || rest[0]!.startsWith("-")) throw new Error(pluginUsage);
    removePlugin(rest[0]!);
    console.log(`passe: removed plugin ${rest[0]}`);
    return 0;
  }
  throw new Error(pluginUsage);
}
