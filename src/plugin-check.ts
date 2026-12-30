import { checkedIssueLink } from "./issue-links.ts";
import { checkedLinks } from "./prs.ts";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import type {
  ActivityUpdate, AskCardContext, Completion, ErrorReport, ExpoContext, ExpoTask, InboxContext, Launch,
  LineNavigationState, LineView, Model, OnScreen, PluginActivityApi, PluginLineNavigation, PluginApi, PluginCliApi, LineSession, LineParked, PluginSession, Started, UsageContext,
} from "./plugin-api.ts";
import type { Command } from "./commands.ts";
import { folderSettingsProblems } from "./plugin-settings.ts";
import { parsePrices } from "./prices.ts";

export type Finding = { ok: boolean; what: string; detail: string };
export type Call = { from: string; call: string; args: unknown[] };
export type CheckReport = { plugin: string; findings: Finding[]; calls: Call[]; clean: boolean };
export type CheckOptions = { cardData?: unknown; timeoutMs?: number };

const sampleSession: PluginSession = {
  agent: "claude", pid: 4242, sessionId: "00000000-0000-4000-8000-000000000001", cwd: "/tmp/passe-check/worktree",
  name: "check", worktree: "/tmp/passe-check/worktree", status: "idle", model: "claude-opus-5-5", effort: "high",
};
const sampleReport: ErrorReport = { title: "Something failed", detail: "a sample failure from passe plugin check", where: "check", error: "check:sample" };
const sampleUpdate: ActivityUpdate = { id: "check-sample", title: "Sample activity", state: "attention", detail: "from passe plugin check" };
const sampleState: LineNavigationState = {
  groups: [{ id: "working", title: "Working", count: 1, active: true }, { id: "idle", title: "Idle", count: 1, active: false }],
  rows: [{ key: "row-1", ended: false }, { key: "row-2", ended: true }],
};
const sampleModels: Model[] = [{ id: "claude-opus-5-5", label: "Opus 5.5", agent: "claude", spec: "claude-opus-5-5", efforts: ["low", "medium", "high"] }];
const sampleOnScreen: OnScreen = { document: "/tmp/passe-check/doc.md", sessionId: sampleSession.sessionId, task: "check-task" };
const sampleLine: LineView = { sessions: [{ sessionId: sampleSession.sessionId, bucket: "working" }], expos: [], gone: [], parked: [], scheduled: [] };

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function within<T>(value: T | Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`${what} did not settle within ${ms} ms.`)), ms);
    Promise.resolve(value).then(v => { clearTimeout(timer); done(v); }, e => { clearTimeout(timer); fail(e); });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function resultProblem(value: unknown, what: string): string | undefined {
  if (!isRecord(value) || typeof value.ok !== "boolean") return `${what} must return { ok: true, … } or { ok: false, why }.`;
  if (!value.ok && (typeof value.why !== "string" || !value.why.trim())) return `${what} returned ok: false without a why.`;
  return undefined;
}

function faceProblem(face: unknown): string | undefined {
  if (!isRecord(face)) return "face() must return an object.";
  if (typeof face.heading !== "string" || !face.heading.trim()) return "face() needs a heading.";
  if (!Array.isArray(face.buttons)) return "face() needs a buttons array.";
  const ids = new Set<string>();
  for (const button of face.buttons) {
    if (!isRecord(button) || typeof button.id !== "string" || !button.id || typeof button.label !== "string" || !button.label.trim()) return "every button needs an id and a label.";
    if (ids.has(button.id)) return `two buttons share the id ${button.id}.`;
    ids.add(button.id);
  }
  if (face.prompt !== undefined) {
    const prompt = face.prompt;
    if (!isRecord(prompt) || typeof prompt.label !== "string" || typeof prompt.message !== "string" || !["key", "clock"].includes(prompt.icon as string)) return "prompt needs a label, a message and an icon of key or clock.";
  }
  return undefined;
}

async function checkInit(file: string): Promise<CheckReport> {
  const findings: Finding[] = [];
  const calls: Call[] = [];
  const report = () => ({ plugin: file, findings, calls, clean: findings.every(one => one.ok) });
  if (!existsSync(file)) {
    findings.push({ ok: false, what: "init.ts", detail: `${file} does not exist.` });
    return report();
  }
  const home = mkdtempSync(join(tmpdir(), "passe-init-check-"));
  const queue = process.env.RELAY_QUEUE_DIR;
  process.env.RELAY_QUEUE_DIR = join(home, "queue");
  try {
    const { pluginFolders } = await import("./init-script.ts");
    const { loadSelected } = await import("./plugins.ts");
    const dir = join(dirname(file), "plugins");
    const selected = pluginFolders(dir, file);
    for (const detail of selected.problems) findings.push({ ok: false, what: "init.ts", detail });
    if (selected.problems.length) return report();
    findings.push({ ok: true, what: "init.ts", detail: `Selected ${selected.folders.length} folder(s).` });
    const combined = await loadSelected(selected);
    for (const detail of combined.problems) findings.push({ ok: false, what: "loader", detail });
    for (const plugin of combined.plugins) {
      findings.push({ ok: true, what: plugin.name + "/loader", detail: plugin.dir });
      if (plugin.settings?.check) {
        const { settingsProblems } = await import("./plugin-settings.ts");
        const configured = selected.folders.find(folder => folder.name === plugin.name)?.settings;
        const path = join(plugin.dir, "plugin.json");
        if (configured === undefined && !existsSync(path)) continue;
        const input = configured === undefined ? readFileSync(path, "utf8") : JSON.stringify(configured);
        const problems = await settingsProblems(input, plugin.settings);
        for (const detail of problems) findings.push({ ok: false, what: plugin.name + "/settings", detail });
      }
    }
    return report();
  } catch (error) {
    findings.push({ ok: false, what: "init.ts", detail: message(error) });
    return report();
  } finally {
    if (queue === undefined) delete process.env.RELAY_QUEUE_DIR;
    else process.env.RELAY_QUEUE_DIR = queue;
    rmSync(home, { recursive: true, force: true });
  }
}

export async function checkPlugin(folder: string, options: CheckOptions = {}): Promise<CheckReport> {
  const source = resolve(folder);
  const name = basename(source);
  if (name === "init.ts" && !existsSync(join(source, "index.ts"))) return checkInit(source);
  const ms = options.timeoutMs ?? 10_000;
  const findings: Finding[] = [];
  const calls: Call[] = [];
  const pass = (what: string, detail: string) => findings.push({ ok: true, what, detail });
  const fail = (what: string, detail: string) => findings.push({ ok: false, what, detail });
  const record = (from: string) => (call: string, ...args: unknown[]) => { calls.push({ from, call, args }); };

  if (!existsSync(join(source, "index.ts"))) {
    return { plugin: name, findings: [{ ok: false, what: "folder", detail: `${source} has no index.ts, so passe would skip it.` }], calls, clean: false };
  }

  const home = mkdtempSync(join(tmpdir(), "passe-plugin-check-"));
  const queue = process.env.RELAY_QUEUE_DIR;
  process.env.RELAY_QUEUE_DIR = join(home, "queue");
  try {
    const { taskHome, inboxDir } = await import("./paths.ts");
    const { loadPlugins, pluginsDir, keyed, lineGroupsOf, lineNavigationKeysOf, lineNavigationStateOf, rowMenuOf } = await import("./plugins.ts");
    const { readLineFilters } = await import("./line-filters.ts");
    const { inboxContext } = await import("./inbox-sources.ts");
    const { worktreeHooks } = await import("./worktree-hooks.ts");
    const { additionOf, launchHooks } = await import("./launch-hooks.ts");
    const { loadHarnesses } = await import("./harness-plugins.ts");
    const { loadMultiplexers } = await import("./multiplexer-plugins.ts");
    const { loadExpo } = await import("./expo-plugins.ts");
    const { loadMachineProvider } = await import("./machine.ts");
    const { loadHandoff, loadLog } = await import("./handoff-plugins.ts");

    const dir = pluginsDir();
    mkdirSync(dir, { recursive: true });
    mkdirSync(inboxDir(), { recursive: true });
    symlinkSync(source, join(dir, name), "dir");
    if (!existsSync(join(source, "package.json"))) pass("folder", "no package.json yet; passe plugin install writes one with type module.");

    const loaded = await loadPlugins(dir);
    for (const problem of loaded.problems) fail("loader", problem);
    const plugin = loaded.plugins.find(one => one.name === name);
    const home_ = taskHome();

    const run = async (what: string, body: () => Promise<string | void> | string | void) => {
      try {
        const said = await within(body(), ms, what);
        pass(what, said || "ran without an error.");
      } catch (e) {
        fail(what, message(e));
      }
    };

    if (plugin?.errorAction) {
      const action = plugin.errorAction;
      const note = record("errorAction");
      const api: PluginApi = {
        taskHome: home_,
        async startTask(start) {
          note("startTask", start);
          const { taskStartOf } = await import("./start-task.ts");
          const checked = taskStartOf(start);
          if (typeof checked === "string") return { ok: false, why: checked };
          return { ok: true, worktree: checked.worktree, dir: join(home_, "tasks", "check"), task: "check", pane: "check:1.1" };
        },
      };
      await run(`errorAction (${action.label})`, async () => {
        const result: Started = await action.run([sampleReport], api);
        const problem = resultProblem(result, "errorAction.run");
        if (problem) throw new Error(problem);
        return result.ok ? `started ${result.worktree}.` : `declined: ${result.why}`;
      });
    }

    for (const cli of plugin?.cli ?? []) {
      const note = record("cli");
      const api: PluginCliApi = {
        taskHome: home_,
        caller: () => { note("caller"); return { ...sampleSession }; },
        async ask(asked) { note("ask", asked); return 0; },
        restart(asked) { note("restart", asked); return { ok: true, note: "a real run would restart the session." }; },
      };
      await run(`cli (passe ${cli.name} --help)`, async () => {
        const code = await cli.run(["--help"], api);
        if (!Number.isInteger(code)) throw new Error("cli.run must return an exit code.");
        return `exited ${code}.`;
      });
    }

    if (plugin?.pullRequests) {
      const provide = plugin.pullRequests;
      await run("pullRequests", () => {
        const links = checkedLinks(provide(sampleSession, home_));
        return `returned ${links.length} PR links.`;
      });
    }

    if (plugin?.askCard) {
      const card = plugin.askCard;
      const asks = join(home_, `${card.kind}-asks`);
      mkdirSync(asks, { recursive: true });
      const file = join(asks, "check.md");
      writeFileSync(file, "# A sample ask from passe plugin check\n");
      const context = (from: string): AskCardContext => {
        const note = record(from);
        return {
          sessionId: sampleSession.sessionId, file, data: options.cardData, taskHome: home_,
          async session() { note("session"); return { sessionId: sampleSession.sessionId, cwd: sampleSession.cwd, worktree: sampleSession.worktree }; },
          update(face) { note("update", face); },
          async decline() { note("decline"); return { ok: true }; },
          async queue() { note("queue"); return { ok: true }; },
          async complete(_run, activity) { note("complete", activity); return { ok: true }; },
          openUrl(url) { note("openUrl", url); },
          async reviewDiff(review) { note("reviewDiff", review); return { edited: false }; },
          async replyAndClose(text) { note("replyAndClose", text); return { ok: true }; },
          async text() { note("text"); return readFileSync(file, "utf8"); },
          endTarget() { note("endTarget"); return { kind: "ready" }; },
          async endTask(seen) { note("endTask", seen); return { ok: true }; },
        };
      };
      let buttons: string[] = [];
      await run(`askCard (${card.kind}) face`, () => {
        const instance = card.open(context(`askCard ${card.kind}`));
        const face = instance.face();
        const problem = faceProblem(face);
        if (problem) throw new Error(problem);
        const keyedFace = keyed(face, plugin.keys);
        instance.dispose?.();
        buttons = face.buttons.filter(button => !button.disabled).map(button => button.id);
        if (keyedFace.trouble) throw new Error(keyedFace.trouble);
        const keys = keyedFace.buttons.filter(button => button.key).map(button => `${button.id}=⌘${button.key!.toUpperCase()}`);
        return `"${face.heading}" with ${face.buttons.length} button(s)${keys.length ? `, keys ${keys.join(", ")}` : ", no keys in plugin.json"}.`;
      });
      for (const id of buttons) {
        await run(`askCard (${card.kind}) press ${id}`, async () => {
          const instance = card.open(context(`askCard ${card.kind} press ${id}`));
          instance.face();
          const result = await instance.press(id);
          instance.dispose?.();
          const problem = resultProblem(result, "press");
          if (problem) throw new Error(problem);
          return result.ok ? "ok." : `declined: ${(result as { why: string }).why}`;
        });
      }
    }

    if (plugin?.activity) {
      const activity = plugin.activity;
      const note = record("activity");
      const api: PluginActivityApi = { taskHome: home_, harnessEnabled: id => { note("harnessEnabled", id); return true; }, post: update => note("post", update), settingsProblems: dir => { note("settingsProblems", dir); return folderSettingsProblems(dir); } };
      if (activity.onReady) await run("activity.onReady", () => activity.onReady!(api));
      if (activity.onPost) await run("activity.onPost", () => {
        const out = activity.onPost!({ ...sampleUpdate }, api);
        if (out === undefined) return "left the update unchanged.";
        if (out === null) return "suppressed the update.";
        if (!isRecord(out) || typeof out.id !== "string" || typeof out.title !== "string" || typeof out.state !== "string") throw new Error("onPost must return undefined, null or an ActivityUpdate.");
        return "replaced the update.";
      });
      if (activity.onAction) await run("activity.onAction", () => activity.onAction!(sampleUpdate.id, api));
      if (activity.onDismiss) await run("activity.onDismiss", () => activity.onDismiss!(sampleUpdate.id, api));
      if (activity.onErrorHandled) await run("activity.onErrorHandled", () => activity.onErrorHandled!({ reports: [sampleReport], task: "check", worktree: "check", dir: join(home_, "tasks", "check"), pane: "check:1.1" }, api));
      if (activity.onTaskDone) await run("activity.onTaskDone", () => activity.onTaskDone!({ task: "check", completionId: "check" }, api));
      if (activity.onStop) await run("activity.onStop", () => activity.onStop!(api));
    }

    if (plugin?.idleCheck) {
      const idle = plugin.idleCheck;
      await run("idleCheck.nudge", () => {
        const nudge = idle.nudge({ sessionId: sampleSession.sessionId, worktree: "check" }, { taskHome: home_ });
        if (nudge === undefined) return "asks nothing for a plain idle session.";
        if (!isRecord(nudge) || typeof nudge.after !== "number" || nudge.after < 0 || typeof nudge.message !== "string" || !nudge.message.trim()) throw new Error("nudge must return undefined or { after: milliseconds, message }.");
        return `asks after ${nudge.after} ms.`;
      });
    }

    if (plugin?.waiting) {
      const factory = plugin.waiting;
      await run("waiting", async () => {
        const { waitingOf } = await import("./waiting-api.ts");
        const { waitingApi } = await import("./waiting-host.ts");
        const made = waitingOf(factory(waitingApi({ taskHome: home_ })), plugin.dir);
        if (typeof made === "string") throw new Error(made);
        if (!made) throw new Error("waiting must return an object.");
        return `offers ${made.groups.length} wait group(s)${made.cli ? ` and passe ${made.cli.name}` : ""}.`;
      });
    }

    if (plugin?.namedPicks) {
      const picker = plugin.namedPicks;
      await run("namedPicks.picks", () => {
        const file = join(source, "plugin.json");
        const settings: unknown = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
        const picks: unknown = picker.picks(settings);
        if (!isRecord(picks)) throw new Error("picks must return an object of names.");
        for (const [named, pick] of Object.entries(picks)) {
          if (!isRecord(pick) || typeof pick.model !== "string" || typeof pick.effort !== "string") throw new Error(`${named} needs a model and an effort.`);
        }
        return `gives ${Object.keys(picks).length} name(s) from its plugin.json; passe checks them against the models when it loads them.`;
      });
    }

    if (plugin?.prices) {
      const pricer = plugin.prices;
      await run("prices.prices", () => {
        const file = join(source, "plugin.json");
        const settings: unknown = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
        return `prices ${Object.keys(parsePrices(pricer.prices(settings))).length} model(s) from its plugin.json.`;
      });
    }

    if (plugin?.line) {
      const line = plugin.line;
      await run("line.groups", () => `draws ${lineGroupsOf(line.groups(sampleLine)).length} group(s).`);
      if (line.filters) await run("line.filters", () => `offers ${readLineFilters(line.filters!()).length} filter(s).`);
      if (line.sender) await run("line.sender", () => {
        const value: unknown = line.sender!({ ...sampleOnScreen });
        if (value === undefined) return "shows nothing for the sample document.";
        if (!isRecord(value) || typeof value.label !== "string" || !value.label.trim()) throw new Error("line.sender must return undefined or { label, inlineGroup? }.");
        if (value.inlineGroup !== undefined && typeof value.inlineGroup !== "string") throw new Error("inlineGroup must be a string.");
        return `labels it "${value.label}".`;
      });
      let nav = undefined as PluginLineNavigation | undefined;
      if (line.navigation) await run("line.navigation", () => {
        nav = line.navigation!();
        return nav === undefined ? "binds no key." : "offers keyboard navigation.";
      });
      if (nav) {
        const keyboard = nav;
        await run("line.navigation chord", () => {
          const took = keyboard.chord({ type: "keydown", key: "j", meta: true }, true);
          if (typeof took !== "boolean") throw new Error("chord must return true or false.");
          return took ? "takes ⌘J." : "ignores ⌘J.";
        });
        await run("line.navigation keys", () => {
          const keys = keyboard.keys(lineNavigationStateOf(sampleState)!);
          if (keys !== undefined && !isRecord(keys)) throw new Error("keys must return { groups?, rows? }.");
          const clean = lineNavigationKeysOf(keys);
          return `labels ${Object.keys(clean.groups ?? {}).length} group(s) and ${Object.keys(clean.rows ?? {}).length} row(s).`;
        });
        await run("line.navigation onKey", () => {
          const action = keyboard.onKey({ key: "1", shift: false }, sampleState);
          if (!isRecord(action) || !["group", "row", "release", "none"].includes(action.kind as string)) throw new Error("onKey must return { kind: group | row | release | none }.");
          if (action.kind === "group" && typeof action.id !== "string") throw new Error("a group action needs an id.");
          if (action.kind === "row" && typeof action.key !== "string") throw new Error("a row action needs a key.");
          return `answers 1 with ${action.kind}.`;
        });
      }
    }

    if (plugin?.rowActions) {
      const actions = plugin.rowActions;
      const live: LineSession = { agent: "claude", pid: 1, sessionId: sampleSession.sessionId, cwd: home_, name: "check", worktree: "check", status: "idle", first: false, steps: [], tooFull: false, bucket: "idle", detail: "check" };
      const parked: LineParked = { key: "check", cwd: home_, mode: "park", agent: "claude", worktree: "check", sessionId: "check", pid: 1, askedAt: 0 };
      await run("rowActions.session", () => `offers ${rowMenuOf(actions.session(live, { waitingSteps: [] })).length} item(s).`);
      await run("rowActions.parked", () => `offers ${rowMenuOf(actions.parked(parked)).length} item(s).`);
      if (actions.expo) await run("rowActions.expo", () => `offers ${rowMenuOf(actions.expo!(live)).length} item(s).`);
    }

    if (plugin?.lineButton) {
      const button = plugin.lineButton;
      const note = record("lineButton");
      await run(`lineButton (${button.group}: ${button.label})`, async () => {
        const result = await button.run([{ worktree: "check", park: async () => { note("park", "check"); return { ok: true, note: "parked" }; } }]);
        const problem = resultProblem(result, "lineButton.run");
        if (problem) throw new Error(problem);
        return result.ok ? result.note : result.why;
      });
    }

    if (plugin?.usage) {
      const usage = plugin.usage;
      const ctx: UsageContext = { taskHome: home_, models: () => sampleModels.map(({ agent, spec }) => ({ agent, spec })) };
      await run("usage.read", async () => {
        const read = await usage.read(ctx);
        if (!isRecord(read) || typeof read.text !== "string" || typeof read.hasValues !== "boolean") throw new Error("read must resolve to { text, hasValues }.");
        return read.hasValues ? "has values." : "has no values.";
      });
      await run("usage.watch", () => {
        const watch = usage.watch(ctx, sections => { record("usage")("publish", sections); });
        if (!isRecord(watch) || typeof watch.dispose !== "function") throw new Error("watch must return { dispose() }.");
        watch.dispose();
      });
    }

    if (plugin?.inboxSource) {
      const source = plugin.inboxSource;
      const ctx: InboxContext = inboxContext(inboxDir());
      if (source.issueLink) await run("inboxSource.issueLink", () => {
        const match = source.issueLink!({ taskHome: ctx.taskHome }, "Sample issue");
        if (match !== undefined) checkedIssueLink(match);
      });
      if (source.sync) await run("inboxSource.sync", async () => {
        const changed = await source.sync!({ ...ctx, openRequests: () => [], manual: false });
        if (typeof changed !== "boolean") throw new Error("sync must resolve to true or false.");
        return changed ? "changed the inbox." : "left the inbox alone.";
      });
      if (source.priority) await run("inboxSource.priority", () => {
        const ids = source.priority!(ctx, ctx.inbox.list());
        if (!Array.isArray(ids) || ids.some(id => typeof id !== "string")) throw new Error("priority must return an array of item IDs.");
        return `pins ${ids.length} item(s).`;
      });
      if (source.blocked) await run("inboxSource.blocked", () => {
        const ids = source.blocked!(ctx, ctx.inbox.list());
        if (!Array.isArray(ids) || ids.some(id => typeof id !== "string")) throw new Error("blocked must return an array of item IDs.");
        return `marks ${ids.length} item(s) as blocked.`;
      });
      if (source.take) await run("inboxSource.take", () => {
        const took = source.take!(ctx, "a sample task from passe plugin check");
        if (typeof took !== "boolean") throw new Error("take must return true or false.");
        return took ? "removed an item." : "removed nothing.";
      });
    }

    if (plugin?.doneHistory) {
      const history = plugin.doneHistory;
      const checkRows = (rows: unknown) => {
        if (!Array.isArray(rows)) throw new Error("list must return an array.");
        for (const row of rows) {
          if (!isRecord(row) || typeof row.id !== "string" || typeof row.name !== "string" || !Number.isFinite(row.doneAt)) throw new Error("every row needs id, name and doneAt.");
        }
        return rows.length;
      };
      await run("doneHistory.list", () => `lists ${checkRows(history.list(home_))} row(s) in an empty task home.`);
      await run("doneHistory.record", () => {
        const completion: Completion = { session: { ...sampleSession }, task: "check", doneAt: Date.now() };
        history.record(completion, home_);
        return `lists ${checkRows(history.list(home_))} row(s) after one completion.`;
      });
    }

    const entry = (file: string) => existsSync(join(source, file));

    if (entry("worktree-hook.ts")) {
      await run("worktree-hook.ts", () => {
        const warnings: string[] = [];
        const hooks = worktreeHooks(dir, line => warnings.push(line)).filter(hook => hook.plugin === name);
        if (warnings.length) throw new Error(warnings.join(" "));
        const worktree = join(home, "worktree");
        const main = join(home, "main");
        mkdirSync(worktree, { recursive: true });
        mkdirSync(main, { recursive: true });
        for (const hook of hooks) hook.worktreeReady({ worktree, main, how: "created" });
        return "worktreeReady ran on an empty sample worktree.";
      });
    }

    if (entry("launch.ts")) {
      await run("launch.ts", () => {
        const warnings: string[] = [];
        const hooks = launchHooks(dir, line => warnings.push(line)).filter(hook => hook.plugin === name);
        if (warnings.length) throw new Error(warnings.join(" "));
        for (const hook of hooks) {
          for (const resumed of [false, true]) {
            additionOf(hook.sessionLaunch({ harness: "claude", cwd: join(home, "worktree"), task: "check", resumed }, { taskHome: home_, settings: hook.settings() }));
          }
        }
        return "sessionLaunch answered for a new and a resumed sample session.";
      });
    }

    if (entry("harness.ts")) {
      await run("harness.ts", () => {
        const found = loadHarnesses(dir);
        const harness = [...found.values()][0];
        if (!harness) throw new Error("no harness loaded.");
        const request: Launch = {
          role: "session", flags: [], interactive: true, message: "hello", dirs: { agent: join(home, "agent") },
          taskHome: home_, sessionsDir: join(home, "sessions"), stateDir: join(home, "state"),
        };
        const spec = harness.launch(request);
        if (!isRecord(spec) || !Array.isArray(spec.argv) || !spec.argv.length || spec.argv.some(word => typeof word !== "string") || !isRecord(spec.env)) throw new Error("launch must return { argv: non-empty string[], env }.");
        if (typeof harness.matches(spec.argv.join(" ")) !== "boolean") throw new Error("matches must return true or false.");
        return `${harness.model.id} launches ${spec.argv[0]}.`;
      });
    }

    if (entry("multiplexer.ts")) {
      await run("multiplexer.ts", () => {
        const adapters = loadMultiplexers(dir);
        return [...adapters].map(([id, adapter]) => `${id} (${adapter.kind})`).join(", ") + " has every method passe needs.";
      });
    }

    if (entry("expo.ts")) {
      await run("expo.ts", () => {
        const { plugin: expo, from } = loadExpo(dir);
        if (from !== name) throw new Error("expo.ts did not load.");
        const task: ExpoTask = { dir: join(home_, "tasks", "check"), request: "A sample request from passe plugin check.", workflowOnly: false, workflowFile: join(home, "workflow.md"), sessions: [] };
        const ctx: ExpoContext = { taskHome: home_, fallback: { agent: "claude", spec: "claude-opus-5-5", effort: "high", interactive: true }, passeCommands: ["passe start --repo <repo> --create-work-tree <name>"], doneCardGuide: "" };
        const plan = expo.plan(task, ctx);
        if (!isRecord(plan)) throw new Error("plan must return an object.");
        if (typeof plan.agent !== "string" || typeof plan.spec !== "string" || typeof plan.effort !== "string") throw new Error("plan needs agent, spec and effort.");
        if (typeof plan.interactive !== "boolean") throw new Error("plan's interactive must be true or false.");
        if (typeof plan.folder !== "string" || !isAbsolute(plan.folder)) throw new Error("plan's folder must be an absolute path.");
        if (typeof plan.prompt !== "string" || !plan.prompt.trim()) throw new Error("plan returned no prompt.");
        if (!Array.isArray(plan.commands) || plan.commands.some(one => typeof one !== "string" || !one.trim() || /[\n\r]/.test(one))) throw new Error("plan's commands must be one-line strings.");
        return `${expo.id} plans ${plan.agent} ${plan.spec} in ${plan.folder}.`;
      });
    }

    if (entry("handoff.ts")) {
      await run("handoff.ts", () => {
        const handoff = loadHandoff(dir);
        if (!handoff) throw new Error("handoffPlugin did not load.");
        const passe = { taskHome: home_ };
        for (const kind of ["start", "handoff", "wake", "reopen"] as const) {
          const said = handoff.prompt({ kind, task: join(home_, "tasks", "check", "request.md"), workflow: false, note: kind === "wake" ? join(home, "note.md") : undefined }, passe);
          if (typeof said !== "string") throw new Error(`prompt must return a string for a ${kind} session.`);
        }
        const request = handoff.request("Your context is nearly full.", passe);
        if (typeof request !== "string" || !request.trim()) throw new Error("request returned no text.");
        return `${handoff.id} words start, handoff, wake and reopen messages and the handoff request.`;
      });
    }

    if (entry("log.ts")) {
      await run("log.ts", () => {
        const log = loadLog(dir);
        if (!log) throw new Error("logPlugin did not load.");
        const passe = { taskHome: home_ };
        const pages = log.newLog({ title: "A sample task", request: "A sample request from passe plugin check." }, passe);
        if (!isRecord(pages) || Object.entries(pages).some(([file, text]) => !/^[^/\\]+\.md$/.test(file) || typeof text !== "string")) {
          throw new Error("newLog must return markdown file names, with no folder, mapped to their text.");
        }
        const dirOf = join(home_, "tasks", "check");
        if (typeof log.prompt({ dir: join(dirOf, "log"), artifacts: join(dirOf, "artifacts") }, passe) !== "string") throw new Error("prompt must return a string.");
        if (typeof log.beforeLeaving(passe) !== "string") throw new Error("beforeLeaving must return a string.");
        return `${log.id} starts a log with ${Object.keys(pages).length} page(s).`;
      });
    }

    if (entry("machine-provider.ts")) {
      await run("machine-provider.ts", () => {
        if (!loadMachineProvider(dir)) throw new Error("machineProvider did not load.");
        return "machineProvider has every method passe needs.";
      });
    }

    if (plugin?.pane && plugin.paneSettings) {
      const { side, order, width, shown } = plugin.paneSettings;
      pass("pane", `${plugin.pane.page} sits on the ${side}, order ${order}, ${width} px wide, ${shown ? "shown" : "hidden"}.`);
    }

    const { compilePanel, linePanelFileIn } = await import("./panels.ts");
    function checkMount(panelFile: string) {
      const code = readFileSync(new URL(compilePanel(panelFile, join(home, "panels"))), "utf8");
      if (/^\s*import[\s{*"']|\bimport\s*\(|^\s*export\s[^;]*\bfrom\s*["']/m.test(code)) throw new Error(`${basename(panelFile)} still imports after its types are stripped; the window loads it as one file, so only import type is allowed.`);
      if (!/export\s+(async\s+)?(function|const|let|var)\s+mount\b|export\s*\{[^}]*\bmount\b/.test(code)) throw new Error(`${basename(panelFile)} does not export mount(element, api).`);
    }

    const linePanel = plugin?.line && linePanelFileIn(plugin.dir);
    if (linePanel) {
      await run("line panel", () => {
        checkMount(linePanel);
        return `${basename(linePanel)} exports mount for the line pane.`;
      });
    }

    if (plugin?.panel && plugin.panelFile) {
      const { panel, panelFile } = plugin;
      await run(`panel (${panel.id})`, async () => {
        checkMount(panelFile);
        if (!panel.serve) return `${basename(panelFile)} exports mount; "${panel.title}" adds a ${panel.id} tab.`;
        const server = panel.serve({ taskHome: home_, send: message => record("panel.serve")("send", message), openUrl: url => record("panel.serve")("openUrl", url), asks: {
          watch(kind) { record("panel.serve")("asks.watch", kind); return () => {}; },
          open(kind, file) { record("panel.serve")("asks.open", { kind, file }); return { ok: true }; },
        } });
        if (server && typeof server !== "object") throw new Error("serve must return { receive?, dispose? } or nothing.");
        if (server?.receive) await server.receive({ check: true });
        server?.dispose?.();
        return `${basename(panelFile)} exports mount and serve answered a sample message; "${panel.title}" adds a ${panel.id} tab.`;
      });
    }

    if (plugin?.settings) {
      const owner = plugin.settings;
      await run("settings", async () => {
        const file = join(source, "plugin.json");
        if (!existsSync(file)) return `settings.schema.json is valid; there is no plugin.json to check${owner.check ? " with checkSettings" : ""}.`;
        const { settingsProblems } = await import("./plugin-settings.ts");
        const problems = await settingsProblems(readFileSync(file, "utf8"), owner);
        if (problems.length) throw new Error(`plugin.json: ${problems.join(" ")}`);
        return `plugin.json matches settings.schema.json${owner.check ? " and passes checkSettings" : ""}.`;
      });
    }

    if (plugin?.commands) {
      const keys = plugin.commandKeys ?? {};
      const listed = plugin.commands.map(command => keys[command.id]?.length ? `${command.id} (${keys[command.id].join(", ")})` : command.id);
      pass("commands", `${listed.join(", ")}; not run.`);
    }

    if (plugin?.palette) {
      const palette = plugin.palette;
      const samples: Command[] = [
        { id: "new-task", name: "New Task", says: "Open the new task card", group: "passe", from: "passe", keys: ["Cmd+N"], run() {} },
        { id: "check-sample", name: "Sample", says: "A sample command from passe plugin check", group: "plugins", from: "check", run() {} },
      ];
      await run("palette.rows", async () => {
        const { paletteRows } = await import("./palette.ts");
        const shown = paletteRows(samples, { name, palette, settings: plugin.values });
        if (shown.problems.length) throw new Error(shown.problems.join(" "));
        return `listed ${shown.rows.length} of ${samples.length} sample commands.`;
      });
    }

    if (plugin?.requests) pass("requests", "supplies a request queue.");
    if (plugin?.lineContribution) pass("lineContribution", "supplies line groups or captions when a line is enabled.");
    if (plugin?.wakeCondition) pass("wakeCondition", "supplies a condition when waiting is enabled.");
    if (plugin?.settingsEditor) pass("settingsEditor", "settingsEditor has an open function; check does not open a file, since that shows a page or a terminal.");
    if (plugin?.composeCard) pass("composeCard", `${plugin.composeCard.page} exists.`);
    if (plugin?.skillsDir) pass("skills", `${plugin.skillsDir} is passed to sessions.`);
    if (plugin && !findings.some(one => one.what !== "folder")) fail("exports", "index.ts exports no capability passe knows.");
  } finally {
    if (queue === undefined) delete process.env.RELAY_QUEUE_DIR;
    else process.env.RELAY_QUEUE_DIR = queue;
    rmSync(home, { recursive: true, force: true });
  }
  return { plugin: name, findings, calls, clean: findings.every(one => one.ok) };
}

export function formatReport(report: CheckReport): string {
  const lines = [`passe plugin check: ${report.plugin}`];
  for (const one of report.findings) lines.push(`${one.ok ? "ok  " : "FAIL"} ${one.what}: ${one.detail}`);
  if (report.calls.length) {
    lines.push("", "Calls the plugin made to the stand-in passe (none of them ran):");
    for (const call of report.calls) lines.push(`  ${call.from} → ${call.call}(${call.args.map(arg => JSON.stringify(arg) ?? "undefined").join(", ")})`);
  }
  lines.push("", report.clean ? "The plugin is clean." : "Fix the FAIL lines, then run the check again.");
  return lines.join("\n");
}
