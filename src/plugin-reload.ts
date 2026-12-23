import { loadExpo } from "./expo-plugins.ts";
import { loadHandoff, loadLog } from "./handoff-plugins.ts";
import { loadHarnesses } from "./harness-plugins.ts";
import { initFileBeside, installedDirs, pluginFolders, type SelectedFolders } from "./init-script.ts";
import { loadMachineProvider } from "./machine.ts";
import { loadMultiplexers } from "./multiplexer-plugins.ts";
import { compilePanel, linePanelFileIn, panelFileIn } from "./panels.ts";
import { loadPassConfig } from "./passe-config.ts";
import { pluginFiles, stampOf, type PluginFiles } from "./plugin-code-watch.ts";
import { capture, during, Generation, pin } from "./plugin-modules.ts";
import { loadSelected } from "./plugins.ts";
import { launchHooks } from "./launch-hooks.ts";
import { worktreeHooks } from "./worktree-hooks.ts";

export type Reload = { folders: Set<string>; code: boolean };
export type ReloadHooks = { reloaded(reload: Reload): void; failed(problems: string[]): void; recovered(): void };

const usesDefaults = "Passe is using the starter defaults.";
const versionMark = /\.passe-v\d+(?=\.[cm]?[jt]s)/g;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function identity(problem: string): string {
  return /^.*? did not load/.exec(problem)?.[0] ?? problem;
}

function enabledHarnesses(): string[] | undefined {
  try { return loadPassConfig().harnesses; } catch { return undefined; }
}

function attemptInto(problems: string[]) {
  return (what: string, load: () => unknown) => {
    try { load(); } catch (error) { problems.push(`${what} did not load: ${message(error)}`); }
  };
}

function requiredProblems(dir: string): string[] {
  const problems: string[] = [];
  const attempt = attemptInto(problems);
  attempt("Machines", () => loadMachineProvider(dir));
  attempt("Harnesses", () => loadHarnesses(dir, enabledHarnesses()));
  attempt("Multiplexers", () => loadMultiplexers(dir));
  attempt("The expo", () => loadExpo(dir));
  attempt("The handoff", () => loadHandoff(dir));
  attempt("The log", () => loadLog(dir));
  worktreeHooks(dir, warning => problems.push(String(warning)));
  launchHooks(dir, warning => problems.push(String(warning)));
  return problems;
}

function entryProblems(dir: string, { folders }: SelectedFolders): string[] {
  const problems = requiredProblems(dir);
  const attempt = attemptInto(problems);
  for (const folder of folders) {
    for (const file of [panelFileIn(folder.dir), linePanelFileIn(folder.dir)]) if (file) attempt(file, () => compilePanel(file));
  }
  return problems;
}

async function problemsOf(dir: string, selected: SelectedFolders, inGeneration: <T>(run: () => T) => T): Promise<string[]> {
  const { problems } = await loadSelected({ ...selected, problems: [...selected.problems] });
  return [...problems, ...inGeneration(() => entryProblems(dir, selected))].map(problem => problem.replace(versionMark, ""));
}

export function pluginReloader(dir: string, hooks: ReloadHooks, init = initFileBeside(dir)) {
  let current: { generation: Generation; selected: SelectedFolders } | undefined;
  let tried: SelectedFolders | undefined;
  let loaded = { code: "", pages: "" };
  let seen: string | undefined;
  let refused: string | undefined;
  let folderStamps = new Map<string, string>();
  let busy = false;

  function watched(): PluginFiles {
    const selections = [current?.selected, tried].filter(one => one !== undefined);
    return pluginFiles(
      [dir, ...selections.flatMap(one => one.folders.map(folder => folder.dir))],
      [init, ...selections.flatMap(one => one.generation.paths())],
    );
  }

  function stampFolders(selected: SelectedFolders): Map<string, string> {
    return new Map(selected.folders.map(folder => {
      const { code, pages } = pluginFiles([folder.dir]);
      return [folder.dir, stampOf([...code, ...pages])];
    }));
  }

  function changedFolders(stamps: Map<string, string>): Set<string> {
    return new Set([...stamps].filter(([folder, stamp]) => folderStamps.get(folder) !== stamp).map(([folder]) => folder));
  }

  function candidate(previous?: Generation) {
    const generation = new Generation(capture(watched().code, previous));
    const dirs = installedDirs(dir);
    const inGeneration = <T>(run: () => T): T => during(init, dirs, generation, run);
    const selected = inGeneration(() => pluginFolders(dir, init));
    generation.add(pluginFiles(selected.folders.map(folder => folder.dir)).code, previous);
    return { generation, dirs, selected, inGeneration };
  }

  function use({ generation, dirs, selected }: ReturnType<typeof candidate>): void {
    current = { generation, selected };
    tried = undefined;
    pin(init, dirs, generation);
    const files = watched();
    loaded = { code: stampOf(files.code, path => generation.stampFor(path)), pages: stampOf(files.pages) };
    folderStamps = stampFolders(selected);
  }

  async function reload(stamp: string): Promise<void> {
    const before = current!;
    const files = watched().code;
    const next = candidate(before.generation);
    if (stampOf(files, path => next.generation.stampFor(path)) !== stamp) {
      next.generation.abandon();
      seen = undefined;
      return;
    }
    tried = next.selected;
    let fresh: string[];
    try {
      const problems = await problemsOf(dir, next.selected, next.inGeneration);
      next.generation.settle();
      const known = problems.length ? await problemsOf(dir, before.selected, run => run()) : [];
      const rescued = known.some(problem => problem.endsWith(usesDefaults)) && !problems.some(problem => problem.endsWith(usesDefaults));
      const old = new Set(known.map(identity));
      fresh = rescued ? [] : problems.filter(problem => !old.has(identity(problem)));
    } catch (error) {
      fresh = [message(error)];
    }
    if (fresh.length) {
      next.generation.abandon();
      refused = stampOf(watched().code, path => next.generation.stampFor(path));
      hooks.failed(fresh);
      return;
    }
    const folders = changedFolders(stampFolders(next.selected));
    use(next);
    recover();
    hooks.reloaded({ folders, code: true });
  }

  function recover(): void {
    if (refused === undefined) return;
    refused = undefined;
    hooks.recovered();
  }

  async function poll(): Promise<void> {
    if (busy || !current) return;
    busy = true;
    try {
      const files = watched();
      const code = stampOf(files.code);
      const pages = stampOf(files.pages);
      const now = `${code}\n\n${pages}`;
      const steady = seen === now;
      seen = now;
      if (!steady) return;
      if (code !== loaded.code && code !== refused) return await reload(code);
      if (code === loaded.code) recover();
      if (pages === loaded.pages) return;
      const folders = changedFolders(stampFolders(current.selected));
      loaded.pages = pages;
      folderStamps = stampFolders(current.selected);
      hooks.reloaded({ folders, code: false });
    } finally { busy = false; }
  }

  return {
    async start(): Promise<void> {
      const first = candidate();
      use(first);
      requiredProblems(dir);
      await loadSelected({ ...first.selected, problems: [] });
      first.generation.settle();
      use(first);
    },
    poll,
  };
}
