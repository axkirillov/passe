import { realpathSync, readFileSync, statSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getEnvironmentData, isMainThread, setEnvironmentData } from "node:worker_threads";

export type CapturedFile = { stat: string; source: string };
type PluginModule = {
  path: string;
  version: number;
  stat: string;
  source?: string;
  imports: Map<string, PluginModule>;
  home: Generation;
  broken?: true;
};
export type Pinned = { init: string; dirs: string[]; generation: Generation };
type Shared = { id: number; init: string; dirs: string[]; captured: Map<string, CapturedFile> };

const sharedKey = "passe-plugin-generation";
const codeFile = /\.[cm]?[jt]s$/;
const versioned = /\.passe-v(\d+)(\.[cm]?[jt]s)$/;

let generations = 0;
let versions = 0;
let hooked = false;
let pinned: Pinned | undefined;
let adopted = false;
let trial: Pinned | undefined;
const newest = new Map<string, PluginModule>();
const byAddress = new Map<string, PluginModule>();
const required = createRequire("/").cache;

function realPath(path: string): string {
  try { return realpathSync(path); } catch { return path; }
}

export function fileStamp(path: string): string {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat ? `${stat.mtimeMs}:${stat.size}` : "";
}

export function capture(paths: Iterable<string>, previous?: Generation): Map<string, CapturedFile> {
  const captured = new Map<string, CapturedFile>();
  for (const given of paths) {
    const path = realPath(given);
    if (captured.has(path)) continue;
    const stat = fileStamp(path);
    if (!stat) continue;
    const before = previous?.captured?.get(path);
    captured.set(path, before?.stat === stat ? before : { stat, source: readFileSync(path, "utf8") });
  }
  return captured;
}

export class Generation {
  readonly id: number;
  readonly captured?: Map<string, CapturedFile>;
  private readonly modules = new Map<string, PluginModule>();
  private readonly stamps = new Map<string, string>();
  private readonly displaced = new Map<string, NodeModule>();

  constructor(captured?: Map<string, CapturedFile>, id = ++generations) {
    this.id = id;
    if (captured) this.captured = captured;
  }

  holds(module: PluginModule): boolean {
    return this.modules.get(module.path) === module;
  }

  paths(): string[] {
    return [...this.modules.keys()];
  }

  take(path: string): PluginModule {
    const held = this.modules.get(path);
    if (held) return held;
    const last = newest.get(path);
    if (last && this.current(last)) {
      this.adopt(last);
      return last;
    }
    if (last) this.displaceRequired(path);
    const source = this.captured?.get(path)?.source;
    const module: PluginModule = { path, version: last ? ++versions : 0, stat: this.stamp(path), imports: new Map(), home: this, ...(source !== undefined && { source }) };
    newest.set(path, module);
    byAddress.set(address(module), module);
    this.modules.set(path, module);
    return module;
  }

  add(paths: Iterable<string>, previous?: Generation): void {
    for (const [path, file] of capture(paths, previous)) if (!this.captured?.has(path)) this.captured?.set(path, file);
  }

  stampFor(path: string): string {
    return this.captured?.get(realPath(path))?.stat ?? fileStamp(path);
  }

  settle(): void {
    if (!this.captured) return;
    for (const module of this.modules.values()) {
      if (this.captured.has(module.path) || !module.stat || fileStamp(module.path) !== module.stat) continue;
      this.captured.set(module.path, { stat: module.stat, source: readFileSync(module.path, "utf8") });
    }
  }

  abandon(): void {
    for (const module of this.modules.values()) if (module.home === this) delete required[address(module)];
    for (const [key, module] of this.displaced) required[key] = module;
    this.displaced.clear();
  }

  private displaceRequired(path: string): void {
    for (const [key, module] of byAddress) {
      const cached = module.path === path ? required[key] : undefined;
      if (!cached) continue;
      this.displaced.set(key, cached);
      delete required[key];
    }
  }

  private stamp(path: string): string {
    let stamp = this.captured?.get(path)?.stat ?? this.stamps.get(path);
    if (stamp === undefined) this.stamps.set(path, stamp = fileStamp(path));
    return stamp;
  }

  private current(module: PluginModule, checked = new Set<PluginModule>()): boolean {
    if (checked.has(module)) return true;
    checked.add(module);
    if (module.broken || module.stat !== this.stamp(module.path)) return false;
    return [...module.imports.values()].every(one => this.current(one, checked));
  }

  private adopt(module: PluginModule): void {
    if (this.modules.has(module.path)) return;
    this.modules.set(module.path, module);
    for (const one of module.imports.values()) this.adopt(one);
  }
}

function address(module: PluginModule): string {
  return module.version ? module.path.replace(/(\.[cm]?[jt]s)$/, `.passe-v${module.version}$1`) : module.path;
}

function moduleAt(url: string | undefined): PluginModule | undefined {
  if (!url?.startsWith("file:")) return url ? byAddress.get(url) : undefined;
  try { return byAddress.get(fileURLToPath(url)); } catch { return undefined; }
}

function homeOf(module: PluginModule): Generation {
  return pinned?.generation.holds(module) ? pinned.generation : module.home;
}

function hook(): void {
  if (hooked) return;
  hooked = true;
  registerHooks({
    resolve(specifier, context, next) {
      const asked = versioned.test(specifier) ? moduleAt(specifier) : undefined;
      const importer = asked ? undefined : moduleAt(context.parentURL);
      if (!asked && !importer) return next(specifier, context);
      let found;
      try { found = next(asked ? specifier.replace(versioned, "$2") : specifier, context); }
      catch (error) {
        if (importer) importer.broken = true;
        throw error;
      }
      if (!found.url.startsWith("file:")) return found;
      const path = fileURLToPath(found.url);
      if (!codeFile.test(path) || path.includes("/node_modules/")) return found;
      const module = asked ?? importer!.imports.get(path) ?? homeOf(importer!).take(path);
      importer?.imports.set(path, module);
      return module.version ? { ...found, url: pathToFileURL(address(module)).href } : found;
    },
    load(url, context, next) {
      const module = moduleAt(url);
      if (!module || (!module.version && module.source === undefined)) return next(url, context);
      const given = next(pathToFileURL(module.path).href, context);
      const source = module.source ?? given.source ?? readFileSync(module.path, "utf8");
      return { ...given, source, shortCircuit: true };
    },
  });
}

export function moduleUrl(generation: Generation, file: string): string {
  hook();
  return pathToFileURL(address(generation.take(realPath(file)))).href;
}

export function moduleVersion(generation: Generation, file: string): number {
  return generation.take(realPath(file)).version;
}

export function markBroken(generation: Generation, file: string): void {
  generation.take(realPath(file)).broken = true;
}

export function requireModule(generation: Generation, file: string) {
  hook();
  const path = address(generation.take(realPath(file)));
  try { return createRequire(path)(path); }
  catch (error) {
    markBroken(generation, file);
    throw error;
  }
}

function adoptShared(): void {
  if (adopted || isMainThread) return;
  adopted = true;
  const shared = getEnvironmentData(sharedKey) as Shared | undefined;
  if (shared) pinned = { init: shared.init, dirs: shared.dirs, generation: new Generation(shared.captured, shared.id) };
}

export function pinnedFor(init: string): Pinned | undefined {
  adoptShared();
  return [trial, pinned].find(one => one?.init === init);
}

export function pinnedId(): number | undefined {
  adoptShared();
  return (trial ?? pinned)?.generation.id;
}

export function pin(init: string, dirs: string[], generation: Generation): void {
  pinned = { init, dirs, generation };
  setEnvironmentData(sharedKey, { id: generation.id, init, dirs, captured: generation.captured ?? new Map() } satisfies Shared);
}

export function during<T>(init: string, dirs: string[], generation: Generation, run: () => T): T {
  const before = trial;
  trial = { init, dirs, generation };
  try { return run(); } finally { trial = before; }
}
