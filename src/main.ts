import { deliverCompletion, pendingCompletions } from "./completion.ts";
import { validHarnessId } from "./harness-models.ts";
import { spawn } from "node:child_process";
import { existsSync, watch, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  BaseWindow,
  Menu,
  clipboard,
  dialog,
  Tray,
  WebContentsView,
  webContents,
  app,
  ipcMain,
  nativeImage,
  net,
  protocol,
  powerMonitor,
  screen,
  shell,
  systemPreferences,
  type WebContents,
} from "electron";

import { agentName, choiceOf, harnessOf, pickOf, type TaskChoice } from "./agent.ts";
import { taskMenu } from "./app-menu.ts";
import { ComposerIntake } from "./composer-intake.ts";
import { passEnv } from "./pass-env.ts";
import { paneServer } from "./pane-server.ts";
import { catalog, models, pickFlags, pickFromAct, type ModelPick } from "./models.ts";
import { currentPick, editedCatalog, harnessOwning, modelsTrouble, namedPicksPlugin, oldModelsFile, reloadModels, useNamedPicks, type CatalogEdit } from "./model-config.ts";
import { migrateModels } from "./model-migration.ts";
import { migratePauses, migrateQueues } from "./queue-migration.ts";
import { configFile, fromScript, keyOf, langOf, targetOf, titleOf, type Problem, type Target } from "./config-page.ts";
import { checkModels, probeWith, run, type Probe } from "./config-check.ts";
import { uiFile, uiScheme } from "./ui-scheme.ts";
import { doneTarget, endTargetOf, sameTarget } from "./done-target.ts";
import { doneItems, type DoneHistory } from "./done.ts";
import type { DoneItem } from "./done-item.ts";
import { add as addToInbox, edit as editInInbox, list as inboxList, read as inboxItem, reserveItem, remove as removeFromInbox } from "./inbox.ts";
import { issueLink } from "./issue-links.ts";
import { sourcesIn, inboxChecks, inboxContext, orderedInbox, reportSourceError, sourceCache, type Sources } from "./inbox-sources.ts";
import { finishInboxLaunch } from "./inbox-take.ts";

import { closesLog } from "./close.ts";
import { dismissOf } from "./dismiss.ts";
import { menuBarTitle, plainText, readLineSnapshot, readOldMs, scan, scanAsync, scanKey, stale, type ScanArgs, type Agent, type Line, type LineScan, type Session } from "./line.ts";
import { refreshQueue } from "./refresh-queue.ts";
import { front } from "./front.ts";
import { waiting, waitingPage, waitingSteps, type StopAsk } from "./waiting.ts";
import { initWaiting } from "./waiting-load.ts";
import { waitingSend } from "./waiting-host.ts";
import { cardOf, endedWithProblem, notDone, readyOf, underway, type Card, type Lifecycle, type Ready, type Step } from "./actions.ts";
import { restartFor, restartWords, waitingFor, withRestart, type Act, type Item, type Restart } from "./rowmenu.ts";
import { commandOf, headless, round, speak, type Reading, type Seen } from "./headless.ts";
import { answerGap, chromeRestarted, cutOff, due, keep, restarted, sessionResumeCommand } from "./restarts.ts";
import { allRecords, guestRestarted } from "./session-record.ts";
import { adapters } from "./multiplexer-plugins.ts";
import { canRouteAgain } from "./retry-routing.ts";
import { machineProblemTracker } from "./machine-problems.ts";
import { checkGuestHosts, checkedFileName, guestHostId, guestHostPrefix, guestMachines, hostNotice, hostSource, machineOfPane, readChecked, writeChecked } from "./guest-host-check.ts";
import { recordChecker, wentDown } from "./record-check.ts";
import { abandonStep, beginStep, restartAnswered, restartRecord, restartedRun, restartsWanted, restartWanted, wantRestart } from "./record-steps.ts";
import { settleLayout } from "./task-layout.ts";
import { askToMove, remindToHandOff } from "./handoff-watch.ts";
import { handoffRequest, noHandoffPlugin } from "./handoff-plugins.ts";
import { expoSessions, markEnded, markUnrouted, readExpo, stopExpo, verdict, type Ending, type ExpoCandidate, type ObservedExpo } from "./expo.ts";
import { expoEnder } from "./expo-ender.ts";
import { roundReader } from "./round-reader.ts";
import { lineReader } from "./line-reader.ts";
import { readRefreshSnapshot, type RefreshReading } from "./refresh-reading.ts";
import type { RoundInventory } from "./round-inventory.ts";
import { archive as askToArchive, archiveMessage, archiveParked, askToEndAgain, chaseEnds, clearLeftovers, close, discardArchive, emptyBin, expireCheckouts, settleArchiving, unarchive as unarchiveSession } from "./archive.ts";
import { removeCheckout } from "./archive-expiry.ts";
import type { EndsTask } from "./parked.ts";
import { read as archivedRecord } from "./archived.ts";
import { queueReads } from "./queue.ts";
import { readUserQueue as readQueue, userQueue as queue, type Waiting } from "./user-queue.ts";
import { heldForHandoff, movesWaiting, wantMove } from "./border.ts";
import { rehearsing, searchPath, inboxDir, taskHome, themesDir } from "./paths.ts";
import { requestSource } from "./request-source.ts";
import { openSessionRequests } from "./sessions-cli.ts";
import { loginPath } from "./login-path.ts";
import { documentOverMs, phase, recordSlow, slowHostChanges, stallOverMs, timed, watchStalls } from "./slow-log.ts";
import { linked, taskOf, tilde } from "./about.ts";
import {
  logPages as logPagesOf,
  claim as claimLog,
  dir as logDir,
  first as firstLogPage,
  idOf as logId,
  open as openLogFile,
  expoLog,
  sessionLog,
  summaryPath as summaryOf,
  title as logTitle,
  writtenAt as logWrittenAt,
} from "./log.ts";
import { forget as forgetParked, keyOf as parkKeyOf, leaveMessage, read as parkedRecord, sameOwner, scheduled as scheduledRecords, settledParks, unschedule, type Parked, type WakeWords } from "./parked.ts";
import { askToStop, parkCurrentSession, settleParking, unpark as unparkSession, wakeAsParked as wakeScheduled } from "./parking.ts";
import { sameParkingSession } from "./parking-target.ts";
import { pricesPlugin, pricesProblems, usePrices } from "./prices.ts";
import { passConfigFile, passConfigProblems, defaultConfig, loadPassConfig, type PassConfig } from "./passe-config.ts";
import { chooseTabs, compilePanel, linePanelFileIn, type LinePanelRef, type PanelServer, type Tab } from "./panels.ts";
import { repr, usePullRequests } from "./prs.ts";
import { prLinkReporter } from "./pr-link-report.ts";
import { harnessSettingsOf, harnesses, loadHarnesses } from "./harness-plugins.ts";
import { defaultsSource, prepareDefaults } from "./default-plugins.ts";
import { initFileBeside } from "./init-script.ts";
import { builtCommit, ghRunner, newerBuild, startInstall, startRestart, updateCheckMs, updateOffer, type BuildCheck, type Newer } from "./app-update.ts";
import { fseventsdCheckMs, fseventsdFootprint, watchFseventsd } from "./fseventsd-watch.ts";
import { activityRunner } from "./activity-plugins.ts";
import { pluginCodeCheckMs, pluginsChangedCardId, reloadFailedCard, reloadFailedCardId, showUpdateCards, type UpdateCards } from "./plugin-code-watch.ts";
import { pluginReloader, type Reload } from "./plugin-reload.ts";
import { useIssueSources, reticket } from "./tickets.ts";
import { rename as renameTask, type Renamed } from "./rename.ts";
import { holdScreen, noteClosed, stillHere, sourceOwnsWindow } from "./presence.ts";
import type { Log, Owner } from "./logs.ts";
import { logId as validLogId } from "./log-browser.ts";
import { taskReader } from "./task-reader.ts";
import { commandOfChord, registryOf, type Command as RegisteredCommand, type CommandApi, type CommandResult } from "./commands.ts";
import { coreCommands, describedOnly } from "./core-commands.ts";
import { paletteRows, plainPalette } from "./palette.ts";
import { taskIdFor, type Conversation, type TaskHistory } from "./task-history.ts";
import { expireArtifacts } from "./artifact-expiry.ts";
import { endReplacedParks } from "./parked-records.ts";
import { artifactPage, everyArtifact, markdownFile, opensInChrome, taskOfArtifact } from "./artifacts.ts";
import { requireWorktree } from "./worktree.ts";
import { confirmLanded, moved, plainWorktrees, treeAt, worktrees, type Pruned, type Tree } from "./worktrees.ts";
import type { HostUpdate, PastRequest, ReaderProcess, RequestReader } from "./plugin-api.ts";
import { withoutSessionMarkers } from "./session-markers.ts";
import { type Ask, askKey, askOf, markDeclined, markWorking, readAskData, takeReply, writeReply, writeResult } from "./ask.ts";
import { dueNudges, nudged, type IdleCheck, type Nudging } from "./idle-nudge.ts";
import { askCardLayout, documentStage, hasCommandSubtitle, type Rect, relayTextHeight } from "./ask-card.ts";
import { queueNotices, queueCard } from "./card-queue.ts";
import { askWatches, revealAsk } from "./waiting-asks.ts";
import { cardNews, isNews, outcomeAt, settledOutcome, told } from "./card-outcome.ts";
import { cardOwner, closeCardsOf } from "./card-wake.ts";
import { cardName, closeCard } from "./cards.ts";
import { forget, restore } from "./restore.ts";
import { newestTree, reopenConversation, reopenTask } from "./reopen.ts";
import { stage, type Screen } from "./stage.ts";
import { acceptComposition } from "./task.ts";
import { windowLifecycle } from "./window-lifecycle.ts";
import { instantSuggestion, suggestion } from "./condition.ts";
import { tickWorkflows, transcriptOf, type Result } from "./lifecycle.ts";
import { promptUpUpdates } from "./prompt-up.ts";
import { firstLaunchActivity, firstLaunchUpdates, lateLaunches, launchStillRunning, type FirstLaunch } from "./first-launch.ts";
import { refusedRetry, wakeUpdates } from "./wake-launch.ts";
import { workflowsApi } from "./workflow-services.ts";
import { guarded, noWorkflows, useWorkflows, withRunner, workflowChoices, type Runner } from "./workflows-use.ts";
import { atomic } from "./atomic.ts";
import { freshName, listedWorkflows, type Kind } from "./workflow-pick.ts";
import { bundledSettings, editablePlugins, folderSettingsProblems, settingsProblems, type EditablePlugin } from "./plugin-settings.ts";
import { pluginSurfaces } from "./plugin-surface.ts";
import type { SettingsEditorApi, SettingsFile, SettingsHint } from "./plugin-api.ts";
import type { WorkflowSettings } from "./plugin-api.ts";
import { defaultThemeName, loadTheme, sowThemes, themeEntries, themeProblems, themeText, type Loaded } from "./themes.ts";
import { endStray, reviveStray, type Brought, type Ended } from "./stray.ts";
import { closeRequests, removeTree, type Said, type Torn } from "./teardown.ts";
import { randomUUID } from "node:crypto";
import { stableError, type ActivityUpdate } from "./activity.ts";
import { errorOf, reportsOf, type ErrorReport } from "./error-report.ts";
import { errorWork } from "./error-work.ts";
import {
  askCardIn,
  bundledAskCards,
  diffReviewIn,
  settingsEditorIn,
  idleCheckIn,
  workflowsIn,
  namedPicksIn,
  pricesIn,
  doneHistoryIn,
  pullRequestsIn,
  keyed as withKeys,
  errorActionIn,
  lineNavigationActionOf,
  lineNavigationEventOf,
  bundledRowActions,
  rowActionsIn,
  rowMenuOf,
  lineGroupsOf,
  lineIn,
  lineNavigationKeysOf,
  lineNavigationStateOf,
  senderOf,
  loadPlugins,
  commandSourcesIn,
  offeredOf,
  paletteProvider,
  pluginsDir,
  pluginsStamp,
  type AskCardActivity,
  type AskCardContext,
  type EndTarget,
  type Keymap,
  type AskCardFace,
  type AskCardInstance,
  type DiffReviewOptions,
  type DiffReviewResult,
  type PluginDiffReview,
  type AskCardResult,
  type AskCardRunResult,
  type PluginActivityApi,
  type Plugin,
  type Plugins,
  type LineButtonFace,
  type LineNavigationAction,
  type LineNavigationKeys,
  type LineGroup,
  type PluginLine,
  type PluginRowActions,
  type PluginLineNavigation,
  composerIn,
  type Composer,
  panesIn,
  bundledPanes,
  type FramedPane,
} from "./plugins.ts";
import { arrange, minimumWidth, type FramePane } from "./frame.ts";
import { actionOf } from "./keymap.ts";
import { runLineButton } from "./line-buttons.ts";
import { readLineFilters, type LineFilter } from "./line-filters.ts";
import type { Started } from "./start-task.ts";
import { plainTiming, timing } from "./timing.ts";
import { hostWindows } from "./host-windows.ts";
import { terminals } from "./terminal.ts";
import { terminalKey } from "./terminal-keys.ts";
import { fileEditor, type FileDocument } from "./file-editor.ts";
import { roundFileContext } from "./linked-files.ts";
import { focus, killSession, respawn } from "./multiplexer.ts";
import type { Sent } from "./plugin-api.ts";
import { isHost, type SlowHost } from "./session-host.ts";
import { leftTheLine, pasteLater, receipt, rowNow, sizeOf, stillWorking, type SendLater } from "./send.ts";
import { oneSendAtATime } from "./send-turns.ts";
import { usageMonitor, usageProviderIn, type UsageSection } from "./usage.ts";

function updatable() {
  return [...harnesses().values()].filter(p => p.updates && models.some(m => m.agent === p.model.id));
}

function availableCommands(run: typeof describedOnly, loaded: Plugins, runner: Runner | undefined, card: Composer, update: (id: string) => void) {
  const editing = settingsEditorIn(loaded).ok;
  const updates = updatable().map(p => ({ id: p.model.id, label: p.updates!.label, run: () => update(p.model.id) }));
  return coreCommands({
    ...run,
    "new-task": card.page ? run["new-task"] : undefined,
    inbox: card.page ? run.inbox : undefined,
    workflows: runner && editing ? run.workflows : undefined,
    themes: editing ? run.themes : undefined,
    "plugin-settings": editing ? run["plugin-settings"] : undefined,
    settings: editing ? run.settings : undefined,
  }, updates, {
    "new-task": card.keys["open-task"],
    inbox: card.keys["open-inbox"],
  });
}

function usageContext() {
  return { taskHome: taskHome(), ...requestSource()?.session?.usage?.(), ...Object.assign({}, ...[...harnesses().values()].map(p => p.usageContext?.())), models: () => models };
}

moveModelsOnce();
if (["--print", "--usage", "--palette", "--worktrees", "--log", "--time"].some(flag => process.argv.includes(flag))) reloadModels();
settleTasks();

function moveModelsOnce(): void {
  try {
    if (!existsSync(oldModelsFile()) || !Array.isArray(JSON.parse(readFileSync(oldModelsFile(), "utf8"))?.models)) return;
    const owners = [...loadHarnesses(pluginsDir()).values()].map((plugin) => harnessSettingsOf(plugin));
    for (const note of migrateModels(oldModelsFile(), pluginsDir(), owners)) process.stderr.write(`passe: ${note}\n`);
  } catch (e) {
    process.stderr.write(`passe: models.json could not be moved into the harness settings: ${e instanceof Error ? e.message : String(e)}\n`);
  }
}

function settleTasks(): void {
  for (const problem of settleLayout()) process.stderr.write(`passe: could not move ${problem}\n`);
}

const settingsSays: Record<Exclude<Target["kind"], "workflow">, string> = {
  passe: "A saved change takes effect at the next check.",
  plugin: "The plugin uses the saved settings the next time it reads them.",
  theme: "Saving the theme in use recolours passe at once.",
};

const pollMs = 120;
const askCardFitMs = 300;
const loadAborted = -3;
const scanMs = 2_000;
const wakeCheckMs = 5_000;
const cardAskerReadsMs = 5_000;
const cardNewsKeptMs = 30 * 24 * 60 * 60_000;
const inboxCheckMs = 5_000;

const binCheckMs = 60 * 60 * 1000;
const acceptWaitMs = 5_000;
const acceptPollMs = 200;
const redrawMs = 50;
const dark = headless() === "on";
if (!dark) for (const problem of [...migratePauses(taskHome()), ...migrateQueues(taskHome())]) process.stderr.write(`passe: could not move ${problem}\n`);

if (process.argv.includes("--print")) {
  void loadPlugins().then(async loaded => {
    usePullRequests(pullRequestsIn(loaded));
    const seen = scan();
    useIssueSources(sourcesIn(loaded));
    reticket(prCwds(seen));
    await repr(prCwds(seen));
    const runner = workflowsIn(loaded);
    useWorkflows(runner);
    console.log(plainText(withRunner(runner, scan(), undefined, workflowsApi())));
    process.exit(0);
  });
} else if (process.argv.includes("--usage")) {
  void loadPlugins().then(async loaded => {
    for (const problem of loaded.problems) console.error(`passe: ${problem}`);
    const provider = usageProviderIn(loaded);
    if (!provider) throw new Error("No installed plugin provides usage.");
    const report = await provider.read(usageContext());
    if (report.text) console.log(report.text);
    process.exitCode = report.hasValues ? 0 : 1;
  }).catch(error => { console.error(`passe: ${error.message}`); process.exitCode = 1; });
} else if (process.argv.includes("--palette")) {
  void loadPlugins().then(loaded => {
    const core = availableCommands(describedOnly, loaded, workflowsIn(loaded), composerIn(loaded), () => {});
    const registry = registryOf(core, commandSourcesIn(loaded), () => { throw new Error("--palette runs nothing."); });
    const shown = paletteRows(registry.commands, paletteProvider(loaded));
    for (const problem of [...loaded.problems, ...registry.problems, ...shown.problems]) console.error(`passe: ${problem}`);
    console.log(plainPalette(shown.rows));
    process.exit(0);
  }).catch(error => { console.error(`passe: ${error.message}`); process.exit(1); });
} else if (process.argv.includes("--worktrees")) {
  void worktrees(scan().sessions)
    .then(confirmLanded)
    .then((trees) => {
      console.log(plainWorktrees(trees, Date.now()));
      process.exit(0);
    });
} else {
  if (process.argv.includes("--log")) {
    const named = argument("--log");
    const task = taskOf(process.cwd());
    const round = expoLog();
    if (named && !named.startsWith("-")) {
      const id = logId(resolve(named));
      if (!id) {
        process.stderr.write(`passe: ${named} is not a log — ${logDir("<id>")} is the shape of one.\n`);
        process.exit(2);
      }
      if (!linked(task)) {
        process.stderr.write(`passe: ${tilde(task)} is not a worktree, and a log belongs to a worktree.\n`);
        process.exit(2);
      }
      claimLog(task, id);
      console.log(logDir(id));
    } else if (round) {
      console.log(round);
    } else if (!linked(task)) {
      process.stderr.write(`passe: ${tilde(task)} is not a worktree, and a log belongs to a worktree.\n`);
      process.exit(2);
    } else {
      console.log(openLogFile(task));
    }
    process.exit(0);
  }

  if (process.argv.includes("--time")) {
    const asked = argument("--time");
    const where = asked && !asked.startsWith("-") ? resolve(asked) : process.cwd();
    const at = Date.now();
    console.log(plainTiming(timing(() => at, taskOf(where)), at));
    process.exit(0);
  }

  if (process.platform === "darwin") {
    systemPreferences.registerDefaults({ ApplePersistenceIgnoreState: true });
    const locale = process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || "";
    if (!/utf-?8/i.test(locale)) {
      if (process.env.LC_ALL) process.env.LC_ALL = "en_US.UTF-8";
      process.env.LC_CTYPE = "en_US.UTF-8";
    }
  }
  app.setName(process.platform === "darwin" ? "Passe" : "passe");
  protocol.registerSchemesAsPrivileged([{ scheme: uiScheme, privileges: { standard: true, secure: true } }]);

  if (round() === "refused") {
    process.stderr.write(
      "passe: a round with no RELAY_QUEUE_DIR — that is a rehearsal on the human's own queue, holding their presence file and able to start a real session. Point RELAY_QUEUE_DIR somewhere private.\n",
    );
    app.exit(2);
  }

  if (dark) {
    for (const off of [
      "disable-background-timer-throttling",
      "disable-renderer-backgrounding",
      "disable-backgrounding-occluded-windows",
    ])
      app.commandLine.appendSwitch(off);
  }

  const presenceFile = requestSource()?.presence?.file();
  app.setPath("userData", join(presenceFile ? dirname(presenceFile) : taskHome(), "window"));

  for (const event of ["unhandledRejection", "uncaughtException"] as const) {
    process.on(event, (e: unknown) => {
      process.stderr.write(`passe: ${event}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
    });
  }

  if (!app.requestSingleInstanceLock()) {
    process.stderr.write("passe: a window is already up — asked it to come forward\n");
    app.exit(0);
  } else {
    process.env.PATH = loginPath();
    main();
  }
}

function main() {
  let win: BaseWindow | null = null;
  let lineView: WebContentsView | null = null;
  let docView: WebContentsView | null = null;
  type LiveAskCard = Ask & {
    url: string;
    ticketName: string;
    instance: AskCardInstance | null;
    loading: boolean;
    keys?: Keymap;
    error?: string;
    face(): AskCardFace;
  };
  let askCardView: WebContentsView | null = null;
  let askCardFor: LiveAskCard | null = null;
  let shownFace: AskCardFace | null = null;
  let closedCardOnPage = false;
  const liveAskCards = new Map<string, LiveAskCard>();
  let pendingCardJump: { source?: string; ticketName?: string; until: number } | null = null;
  let askCardText: number | null = null;
  let askHeaderHeight: number | null = null;
  let askCardFitting = false;
  let askCardFittedAt = 0;
  const nudging: Nudging = new Map();
  const inTurn = oneSendAtATime(new Set(), deliverLater);
  const reminding = new Set<string>();
  let trackerView: WebContentsView | null = null;
  let usage: UsageSection[] = [];
  const limits = usageMonitor(usageContext(), sections => { usage = sections; pushSpend(); });
  let composerView: WebContentsView | null = null;
  const composerIntake = new ComposerIntake();
  let composing = false;
  let composerMode: "task" | "inbox" = "task";
  let composerDirty = false;
  let composer: Composer = composerIn({ plugins: [], problems: [] });
  let composerPage: string | undefined;
  let framed = panesIn({ plugins: [], problems: [] });
  let frameTrouble = "";
  const paneShown = new Map<string, boolean>();
  const paneViews = new Map<string, { url: string; view: WebContentsView }>();
  let warned = false;
  let booksView: WebContentsView | null = null;
  let browsing = false;
  let browsingTask: string | null = null;
  let browsingDirect = false;
  let treesView: WebContentsView | null = null;
  let pruning = false;
  let treeList: Tree[] | null = null;

  let paletteView: WebContentsView | null = null;
  let paletting = false;
  let actionsView: WebContentsView | null = null;
  let actionsSource: Session | undefined;
  let menuSource: Session | undefined;
  const checkingWakes = new Set<string>();
  const actingOn = new Map<string, Lifecycle>();
  const pressed = new Map<string, string>();
  const wakingKeys = new Set<string>();
  const updating = new Set<string>();
  const updateOffers = new Map<string, string>();
  const offeredHarnessUpdates = new Set<string>();
  let buildOffered: Newer | undefined;
  let installingBuild = false;
  let checkingBuild: Promise<BuildCheck> | undefined;
  const guestHostUpdates = new Map<string, Promise<HostUpdate>>();
  let fseventsdPosted = false;
  let reloadProblems: string[] = [];
  let composerOutdated = false;
  let actionsOutdated = false;
  const plugins = pluginReloader(pluginsDir(), {
    reloaded: usePluginReload,
    failed: problems => { reloadProblems = problems; post(reloadFailedCard(problems)); },
    recovered: () => { reloadProblems = []; post({ id: reloadFailedCardId, state: "attention", title: "", gone: true }); },
  });
  let updateCards: UpdateCards = { restart: false };
  let configComplaint: string | undefined;
  const loadInboxSources = sourceCache();
  let inboxSources: Sources = [];
  const inboxSync = inboxChecks(checkInboxSources);

  let acting = false;
  let actionsReady = false;
  let runner: Runner | undefined;
  const flows = workflowsApi({
    env: toolEnv,
    shown: (path) => tilde(path),
    post: (update) => post(update),
    refresh: () => refresh(),
    resume: (round, record) => lifecycle.resume(round, record),
  });
  const unroutedReported = new Set<string>();
  const routingAgain = new Set<string>();
  const slowHostPlaces = new Set<string>();
  const machineProblems = machineProblemTracker();
  const firstReported = new Map<string, FirstLaunch>();
  const recovering = new Set<string>();
  const wakesReported = new Set<string>();
  const refusedRetries = new Map<string, number>();
  const promptsReported = new Map<string, string>();
  const errorsWorked = errorWork(taskHome, update => trackerView?.webContents.send("line:activity", update));
  const pluginActivityApi: PluginActivityApi = {
    harnessEnabled: id => harnesses().has(id),
    get taskHome() { return taskHome(); },
    linksErrors: true,
    post: (update) => errorsWorked.show(update),
    settingsProblems: dir => folderSettingsProblems(dir),
  };
  const activities = activityRunner(pluginActivityApi, runActivityHook, () => showUpdates());
  function syncActivityPlugins(loaded: Plugins) {
    for (const problem of loaded.problems) process.stderr.write(`passe: ${problem}\n`);
    return activities.sync(loaded);
  }
  async function reloadActivityPlugins() {
    return syncActivityPlugins(await loadPlugins());
  }
  function eachActivityPlugin(run: (plugin: ReturnType<typeof activities.hooks>[number]) => void) {
    const running = activities.hooks();
    if (running.length) running.forEach(run);
    else void reloadActivityPlugins().then(loaded => loaded.forEach(run));
  }
  function usePluginReload({ folders, code }: Reload) {
    if (code) {
      for (const worker of [inventoryReads, lineScans, recordChecks, expoEnds, lifecycle]) worker.renew();
      if (taskReads) {
        taskReads.renew();
        void taskReads.read({ kind: "warm" }).catch(() => {});
      }
      void reloadActivityPlugins();
      void refreshTrackerPlugins();
    }
    for (const { name, dir } of loadedPlugins.plugins) if (folders.has(dir)) paneViews.get(name)?.view.webContents.reload();
    const changed = (page?: string) => page !== undefined && [...folders].some(folder => page.startsWith(join(folder, "/")));
    if (changed(composerPage)) composerOutdated = true;
    if (changed(waitingPage())) {
      actionsOutdated = true;
      renewActionsView();
    }
  }
  function renewActionsView() {
    if (!actionsOutdated || acting) return;
    actionsOutdated = false;
    actionsReady = false;
    actionsView?.webContents.close();
    actionsView = null;
  }
  function runActivityHook(name: string, run: () => void) {
    try { run(); }
    catch (e) { process.stderr.write(`passe: plugin ${name} activity hook failed: ${e instanceof Error ? e.message : String(e)}\n`); }
  }
  for (const event of ["unhandledRejection", "uncaughtException"] as const) {
    process.on(event, (e: unknown) => {
      try {
        const title = "Passe hit an unexpected error";
        const detail = e instanceof Error ? (e.stack ?? e.message) : String(e);
        const top = e instanceof Error ? [e.message, e.stack?.split("\n").find((line) => line.trim().startsWith("at ")) ?? ""].join(" ") : detail;
        post({ id: randomUUID(), state: "attention", title, target: `main process, ${event}`, detail, error: stableError("unexpected", top) });
      } catch {}
    });
  }
  let waking = false;
  let wakePending = false;
  let wakeSent = "";
  let settingsView: WebContentsView | null = null;
  let settling = false;
  let settingsReady = false;
  let readOnTop = false;
  let workflowView: WebContentsView | null = null;
  let editing = false;
  let listing: Kind = "workflow";
  let theme: Loaded = loadTheme(defaultThemeName);
  let themeKey: string | undefined;
  let themeReported: string | undefined;
  const themed = new Map<WebContents, string>();
  let checkingWorkflows = false;
  const stuckLocksPosted = new Set<string>();
  let handedOff: string | null = null;
  let loadedPlugins: Plugins = { plugins: [], problems: [] };
  let registry: RegisteredCommand[] = [];
  let registryProblems: string[] = [];
  let registrySaid = "";
  let books: Log[] | null = null;
  let taskReads: ReturnType<typeof taskReader> | undefined;
  const startTaskReads = () => taskReads ??= taskReader(join(__dirname, "task-worker.cjs"));
  let historyRequest = 0;
  let drawnHistory: TaskHistory | null = null;
  let booksRequest = 0;
  let readView: WebContentsView | null = null;
  let readingRound: PastRequest | null = null;
  let readingUrl: string | null = null;
  let readingPage: PreviewPage | null = null;
  let readRequest = 0;
  let readerChild: ReaderProcess | null = null;
  let tray: Tray | null = null;
  let logPagesView: WebContentsView | null = null;
  let shelved: string | null = null;
  let shelfMark = "";

  let showing: string | null = null;
  let showingTask: string | null = null;
  let docReady = false;
  let docAsked: { at: number; queuedAt: number; url: string } | null = null;
  let showingEmpty = false;
  let composerReady = false;
  let booksReady = false;
  let treesReady = false;
  let paletteReady = false;
  let workflowReady = false;
  let line: Line | null = null;
  const reportPrLinks = prLinkReporter(join(taskHome(), "pr-links.json"));
  const closedExpos = new Set<string>();
  const heldRounds = new Set<string>();
  const lateRoutes = new Map<string, { retryAt: number; why?: string }>();
  let restartWake: ReturnType<typeof setTimeout> | undefined;
  const continuationErrors = new Map<string, string>();
  const askedToScheduleLongWait = new Map<string, number>();
  const lastSeenOnRequest = new Map<string, number>();
  const askedToParkOnRequest = new Set<string>();
  const longWaitErrors = new Map<string, string>();
  const tellingCards = new Set<string>();
  const askedForMove = new Set<string>();
  const moveErrors = new Map<string, string>();
  let everShown = false;
  let up = false;
  let surfaced = 0;
  let release: (() => void) | null = null;
  let quitting = false;
  let putAwayAt = 0;
  let asked: string | null = null;
  let stopStallWatch: (() => void) | undefined;
  const tickTimed = timed("tick", tick);
  const refreshTickets = timed("ticket refresh", reticket);
  const readInboxRequests = timed("inbox requests", openSessionRequests);
  const notifyQueued = queueNotices(async (sessionId, message) => {
    const session = line?.sessions.find(row => row.sessionId === sessionId);
    if (!session?.address) return false;
    const delivered = await inTurn(sessionId, async send => {
      const result = await send(session, message);
      return result.ok || result.uncertain;
    }, "the card queue notice");
    return delivered === true;
  });
  const askWatch = askWatches();
  const waitingReads = queueReads(() => {
    void askWatch.refresh();
    return readQueue(dark ? undefined : notifyQueued);
  }, () => tickTimed(), queue());
  let rowMenuUp = false;
  let lineKeyed = false;
  let activeLineNav: PluginLineNavigation | undefined;
  const emptyLine: PluginLine = { groups: () => [] };
  let activeLine = emptyLine;
  let activeRowActions: PluginRowActions = bundledRowActions.rowActions!;
  let lineTrouble: string | undefined;
  let linePanel: LinePanelRef = { plugin: "line" };
  let idleCheck: IdleCheck | undefined;
  let trackerPluginsStamp: string | undefined;
  let loadingTrackerPlugins = false;
  let tabs: Tab[] | undefined;
  const panelServers = new Map<string, PanelServer | undefined>();
  let activeHistory: DoneHistory | undefined;
  let stopHistoryWatch: (() => void) | undefined;
  let shownHistory: DoneItem[] = [];
  let lineButtons: LineButtonFace[] = [];
  let lineFilters: LineFilter[] = [];
  let movedByHandAt = 0;
  let beating = false;
  let lineReading: RefreshReading | undefined;
  const passeStartedAt = Date.now();
  const takenAtStart = new Set<string>();
  let guestRecoveries = Promise.resolve();
  let readProblem: string | undefined;
  const inventoryReads = roundReader(join(__dirname, "round-worker.cjs"));
  const lineScans = lineReader(join(__dirname, "line-worker.cjs"));
  const recordChecks = recordChecker(join(__dirname, "record-worker.cjs"));
  const expoEnds = expoEnder(join(__dirname, "expo-worker.cjs"));
  const build = builtCommit(__dirname);
  const lifecycle = windowLifecycle(join(__dirname, "lifecycle-worker.cjs"), stale, reading => {
    if (!quitting && reading.ms > stallOverMs) void recordSlow({ what: "lifecycle", build, ...reading });
  });
  const lineReads = refreshQueue({
    read: (signal) => readRefreshSnapshot(signal, inventoryReads.read, (s) => readLineSnapshot(s, { args: scanArgs, scan: scanLine })),
    publish: timed("redraw", redraw),
    timeoutDetail: () => [lineScans.phase(), inventoryReads.busy() && "round inventory"].filter(Boolean).join(", ") || "process or pane snapshot",
    failed: (error) => {
      readProblem = "line refresh failed — retrying";
      process.stderr.write(`passe: ${readProblem}: ${String(error)}\n`);
      push();
    },
  });

  const attachRun = hostWindows(__dirname);
  const terminal = terminals(__dirname, {
    window: () => win,
    cwd: () => (readView ? readingPage?.cwd ?? readingRound?.taskPath : showingTask) ?? homedir(),
    document: () => readView ?? (docReady && !showingEmpty ? docView : null),
    layout: () => { if (win) layout(win); },
    focusDocument: () => (readView ?? docView)?.webContents.focus(),
    keys: claimKeys,
  });

  const shownSurfaces: WebContentsView[] = [];
  const surfaces = pluginSurfaces(__dirname, {
    show: showSurface,
    hide: hideSurface,
    keys: claimKeys,
    background: () => theme.colours.crust,
  });

  const linkedEditor = fileEditor(__dirname, {
    window: () => win,
    document: fileDocument,
    valid: (document) => {
      const now = fileDocument(document.view.webContents);
      return now?.url === document.url && now.source === document.source && now.cwd === document.cwd;
    },
    layout: () => { if (win) layout(win); },
    restore: (document) => {
      if (quitting) return;
      if (document.ticket) asked = document.ticket;
      keepKeys();
    },
    keys: claimKeys,
  });

  function fileDocument(sender: WebContents): FileDocument | null {
    if (quitting || sender.isDestroyed()) return null;
    if (readView?.webContents === sender && sender.getURL() === readingUrl) {
      if (readingPage) return { source: readingPage.source, ...(readingPage.cwd ? { cwd: readingPage.cwd } : {}), view: readView, url: readingUrl };
      return readingRound ? { ...roundFileContext(readingRound.dir), view: readView, url: readingUrl } : null;
    }
    if (sender !== docView?.webContents || !docReady || showingEmpty || sender.getURL() !== showing) return null;
    const ticket = waitingReads.latest().find(t => t.url === showing);
    if (!ticket?.source) return null;
    return { view: docView, url: showing!, source: ticket.source, cwd: ticket.task, ticket: ticket.name };
  }

  app.whenReady().then(() => {
    const defaults = prepareDefaults(pluginsDir(), initFileBeside(pluginsDir()), defaultsSource(__dirname, build));
    void plugins.start().catch(e => process.stderr.write(`passe: plugin reloading did not start: ${String(e)}\n`));
    reloadModels();
    protocol.handle(uiScheme, (request) => {
      const file = uiFile(request.url, __dirname);
      return file && existsSync(file) ? net.fetch(pathToFileURL(file).href) : new Response(null, { status: 404 });
    });
    if (dark) {
      app.dock?.hide();
      process.stderr.write("passe: a headless round — no window, no tray, no dock icon, no card. Reports on stdout, commands on stdin.\n");
    } else {
      app.dock?.setIcon(join(__dirname, "icon.png"));
    }
    rebuildCommands();
    release = holdScreen();
    app.on("web-contents-created", (_event, contents) => {
      contents.on("dom-ready", () => {
        if (contents.getURL().startsWith("file://")) void paintTheme(contents);
      });
    });
    useTheme();
    watchTheme();
    watchFolder(inboxDir(), sendInbox);
    ipcMain.on("models:get", (event) => {
      reloadModels();
      event.returnValue = catalog();
    });
    ipcMain.on("models:open", () => void editListing("plugin"));
    create();
    if (defaults.problems.length) post({ id: "default-plugins", title: "Default plugins need attention", state: "attention", detail: defaults.problems.join("\n") });
    reportTheme();
    createTray();
    setTimeout(() => void startTaskReads().read({ kind: "warm" }).catch(() => {}), 5_000).unref();

    ipcMain.on("line:want", () => push());
    ipcMain.handle("reader:page", (event) => readerPage(event.sender));
    ipcMain.on("reader:open-url", (event, url: unknown) => {
      if (event.sender === readView?.webContents && typeof url === "string" && /^https?:\/\//.test(url)) void shell.openExternal(url);
    });
    ipcMain.on("spend:want", () => pushSpend());
    ipcMain.on("inbox:want", () => sendInbox());
    ipcMain.handle("inbox:refresh", () => dark ? sendInbox() : inboxSync.refresh());
    ipcMain.on("done:want", () => sendDone());
    ipcMain.on("line:panelWant", (event) => {
      if (event.sender === lineView?.webContents) event.sender.send("line:panel", linePanel);
    });
    ipcMain.on("tabs:want", (event) => {
      if (event.sender === trackerView?.webContents && tabs) event.sender.send("tabs:list", tabs);
    });
    ipcMain.handle("panel:send", async (event, id: unknown, message: unknown) => {
      if (event.sender !== trackerView?.webContents || typeof id !== "string") return undefined;
      const server = panelServers.get(id);
      if (!server?.receive) throw new Error(`the ${id} tab's plugin does not receive messages.`);
      return server.receive(message);
    });
    ipcMain.on("panel:openUrl", (event, url: unknown) => {
      if (event.sender === trackerView?.webContents) openPanelUrl(url);
    });
    ipcMain.on("done:open", (_event, id: unknown) => openDoneTask(id));
    ipcMain.on("done:openLink", (_event, id: unknown) => openDoneLink(id));
    ipcMain.on("inbox:open", (_event, id: unknown) => openComposer("inbox", typeof id === "string" ? id : undefined));
    ipcMain.on("inbox:openTicket", (_event, id: unknown) => openInboxTicket(id));

    ipcMain.handle("inbox:add", async (_event, text: unknown) => changeInbox(() => addToInbox(String(text ?? ""))));
    ipcMain.handle("inbox:edit", async (_event, id: unknown, text: unknown) => changeInbox(() => editInInbox(String(id), String(text ?? ""))));
    ipcMain.handle("inbox:remove", async (_event, id: unknown) => changeInbox(() => { removeFromInbox(String(id)); }));
    ipcMain.on("composer:dirty", (_event, dirty: unknown) => { composerDirty = dirty === true; });
    ipcMain.on("line:focus", (_event, target: unknown) => {
      if (typeof target !== "string" || !target) return;
      if (isHost(target) && ![...line?.sessions ?? [], ...line?.expos ?? []].some(row => row.address === target)) return;
      focus(target, attachRun);
    });
    ipcMain.handle("line:menu", (_event, sessionId: unknown) => typeof sessionId === "string" && sessionId ? menuItems(sessionId) : []);
    ipcMain.handle("line:parkedMenu", (_event, key: unknown) => parkedMenuItems(key));
    ipcMain.handle("line:act", async (event, sessionId: unknown, act: unknown) => {
      if (typeof sessionId === "string" && sessionId && typeof act === "string") {
        return rowAct(sessionId, act as Act, saidTo(event.sender));
      }
    });
    ipcMain.handle("line:rename", async (_event, sessionId: unknown, name: unknown) => {
      if (typeof sessionId !== "string" || !sessionId || typeof name !== "string") {
        return { ok: false, why: "That rename did not name a session." };
      }
      return renameRow(sessionId, name);
    });
    ipcMain.on("line:groupMenuOpened", (event) => {
      if (event.sender !== lineView?.webContents) return;
      rowMenuUp = true;
      keepKeys();
    });
    ipcMain.on("line:menuClosed", () => {
      rowMenuUp = false;
      keepKeys();
    });
    ipcMain.on("clipboard:write", (_event, text: unknown) => {
      if (typeof text === "string") clipboard.writeText(text);
    });
    ipcMain.on("line:release", () => {
      keyLine(false);
      keepKeys();
    });
    ipcMain.handle("line:button", async (event, id: unknown, group: unknown): Promise<Result> => {
      if (event.sender !== lineView?.webContents || typeof id !== "string") return { ok: false, why: "Choose an action from a session group’s menu." };
      const title = lineButtons.find(one => one.id === id)?.label ?? id;
      try {
        return await underWay(`line-button:${id}`, title, String(group), async () => {
          const button = (await loadPlugins()).plugins.find(plugin => plugin.name === id)?.lineButton;
          if (!button || button.group !== group) return { ok: false, why: "That group action is no longer available." };
          return await runLineButton(button, sweepLater, lineGroups, row => parkCurrentSession(row, sendFromClick));
        });
      } catch (error) {
        return { ok: false, why: `${id}: ${error instanceof Error ? error.message : String(error)}` };
      } finally {
        refresh();
      }
    });
    ipcMain.on("line:navKeys", (event, state: unknown) => {
      event.returnValue = lineNavigationKeys(state);
    });
    ipcMain.on("line:navPress", (event, press: unknown, state: unknown) => {
      event.returnValue = lineNavigationPress(press, state);
    });
    ipcMain.on("line:restore", (_event, sessionId: unknown) => {
      if (typeof sessionId === "string" && sessionId) void bringBack(sessionId);
    });
    ipcMain.on("line:forget", (_event, sessionId: unknown) => {
      if (typeof sessionId === "string" && sessionId) forgetOne(sessionId);
    });
    ipcMain.handle("parked:unpark", async (_event, key: unknown, choice: unknown, message: unknown) => unparkOne(key, currentPick(choice), typed(message)));
    ipcMain.on("parked:forget", (_event, key: unknown) => forgetParkedRow(key));
    ipcMain.handle("parked:archive", async (_event, key: unknown) => archiveParkedRow(key));
    ipcMain.handle("scheduled:wake", async (_event, key: unknown, message: unknown) => wakeAside(key, undefined, true, typed(message)));
    ipcMain.handle("scheduled:park", (_event, key: unknown, agent: unknown, sessionId: unknown) => parkScheduled(key, { agent, sessionId }));
    ipcMain.on("scheduled:ask", () => openWake(true));
    ipcMain.on("line:openPr", (_event, sessionId: unknown) => {
      if (typeof sessionId === "string" && sessionId) void openPr(sessionId);
    });
    ipcMain.on("line:openUrl", (event, url: unknown) => {
      if (event.sender === lineView?.webContents) openPanelUrl(url);
    });

    ipcMain.handle("stray:end", async (_event, sessionId: unknown) => endOne(sessionId));
    ipcMain.handle("stray:revive", async (_event, sessionId: unknown) => reviveOne(sessionId));

    ipcMain.handle("composer:start", async (event, text: unknown, askedAgent: unknown, askedWorkflow: unknown, fromInbox: unknown, ...pictures: unknown[]) => {
      const submission = composerIntake.submission(event);
      if (!submission) return { ok: false, why: "Start the task from the open task window." };
      reloadModels();
      const missing = modelsTrouble();
      if (missing) return { ok: false, why: missing };
      const agent = askedAgent === undefined ? pickOf() : choiceOf(askedAgent);
      if (!agent) return { ok: false, why: "choose a supported model and effort." };
      if (askedWorkflow !== undefined && askedWorkflow !== null && typeof askedWorkflow !== "string") {
        return { ok: false, why: "a workflow is named by its file." };
      }
      if (askedWorkflow && !runner) return { ok: false, why: noWorkflows };
      if (typeof text !== "string" || (!text.trim() && !pictures.length && !askedWorkflow)) {
        endComposer();
        return { ok: true, dir: "" };
      }
      const sources = await loadInboxSources();
      let reservation: ReturnType<typeof reserveItem> | undefined;
      try {
        if (typeof fromInbox === "string") reservation = reserveItem(fromInbox);
      } catch (error) { return { ok: false, why: String(error) }; }
      const accepted = await acceptComposition(text, askedWorkflow ? { workflow: askedWorkflow } : agent, submission, pictures)
        .catch(error => { reservation?.release(); throw error; });
      if (!accepted.ok) {
        reservation?.release();
        return accepted;
      }
      endComposer();
      void lifecycle.start(accepted).then(result => {
        try {
          const { changed } = finishInboxLaunch(result.ok, text, reservation, undefined, sources);
          if (!result.ok) return postFailure(accepted.dir, "A task did not start");
          if (changed) sendInbox();
        } catch (error) {
          post({ id: `inbox:${accepted.dir}`, state: "attention", title: "Task started but the inbox could not be updated", target: tilde(accepted.dir), detail: String(error) });
        }
      }, error => post({ id: `launch:${accepted.dir}`, state: "attention", title: "Task launch could not be confirmed", target: tilde(accepted.dir), detail: `${String(error)} Check ${accepted.dir} before retrying. The request was kept; no second launch was attempted.` }))
        .finally(() => reservation?.release());
      return { ok: true, dir: accepted.dir };
    });
    ipcMain.handle("composer:suggestWorkflow", async (_event, text: unknown) =>
      typeof text === "string" && runner ? (await suggestion(workflowChoices(runner, flows), text)) ?? null : null);
    ipcMain.handle("composer:instantWorkflow", async (_event, text: unknown) =>
      typeof text === "string" && runner ? (await instantSuggestion(workflowChoices(runner, flows), text)) ?? null : null);
    ipcMain.on("composer:cancel", () => endComposer());
    ipcMain.on("composer:models", () => {
      endComposer();
      void editListing("plugin");
    });

    ipcMain.handle("workflow:pick", async (_event, kind: unknown, name: unknown, fresh: unknown) => pickListing(kind === "theme" || kind === "plugin" ? kind : "workflow", name, fresh === true));
    ipcMain.on("workflow:close", () => endWorkflows());

    ipcMain.handle("palette:run", async (_event, id: unknown) => runCommand(id));
    ipcMain.on("palette:close", () => endPalette());

    ipcMain.handle("actions:run", async (_event, sessionId: unknown, act: unknown, offer: unknown) =>
      runAction(sessionId, act, offer));
    ipcMain.on("actions:close", () => endActions());
    ipcMain.handle("actions:decide", (_event, choices: unknown, until: unknown) => {
      const wait = waiting();
      if (!wait) return { ok: false as const, why: "waiting is turned off." };
      const available = waking ? readyRecords() : [];
      const result = wait.decideWakes(choices, until, available, key => wakeAside(key, undefined, false), wait.snooze);
      if (waking) openWake(true);
      refresh();
      return result;
    });
    ipcMain.handle("actions:wake", async (_event, key: unknown) => wakeAside(key));
    ipcMain.handle("actions:snooze", async (_event, key: unknown, at: unknown) => announced(snoozeOne(key, at)));

    ipcMain.handle("logPages:show", async (_event, path: unknown) => showLogPage(path));
    ipcMain.on("pane:show", (event, shown: unknown) => {
      if (typeof shown === "boolean") showPane(event.sender, shown);
    });

    ipcMain.handle("worktrees:list", async () => listTrees());
    ipcMain.handle("worktrees:landed", async () => landedTrees());
    ipcMain.handle("worktrees:tearDown", async (event, path: unknown) =>
      backgroundCleanup(path, saidTo(event.sender), said => pruneTree(path, said)));
    ipcMain.handle("worktrees:finish", async (event, path: unknown) => finishTree(path, saidTo(event.sender)));
    ipcMain.on("activity:take", (event, id: unknown, secondary: unknown, record: unknown) => {
      if (event.sender !== trackerView?.webContents || typeof id !== "string") return;
      if (guarded(runner, "act", false, workflows => workflows.act(id, Boolean(secondary), record, flows))) return;
      if (id.startsWith("successor:")) {
        if (typeof record === "string" && typeof secondary === "boolean") void resolveFirst(id.slice("successor:".length), record, secondary);
        return;
      }
      if (secondary) {
        if (id.startsWith("retry-wake:")) void updateHostAndRetry(id.slice("retry-wake:".length));
        return;
      }
      if (id.startsWith(guestHostPrefix)) void updateGuestHost(id.slice(guestHostPrefix.length));
      else if (updateOffers.has(id)) void runHarnessUpdate(updateOffers.get(id)!, id);
      else if (id === updateCards.build?.id && buildOffered) installBuild(buildOffered);
      else if (id === pluginsChangedCardId) startRestart();
      else if (id.startsWith("failed:")) void routeAgain(id.slice("failed:".length));
      else if (id.startsWith("retry-wake:")) void retryWake(id.slice("retry-wake:".length));
      else eachActivityPlugin(({ name, activity }) => {
        if (activity.onAction) runActivityHook(name, () => activity.onAction!(id, pluginActivityApi));
      });
    });
    ipcMain.on("activity:dismiss", (event, id: unknown) => {
      if (event.sender !== trackerView?.webContents || typeof id !== "string") return;
      errorsWorked.dismissed(id);
      if (!guarded(runner, "dismiss", false, workflows => workflows.dismiss(id, flows))) eachActivityPlugin(({ name, activity }) => {
        if (activity.onDismiss) runActivityHook(name, () => activity.onDismiss!(id, pluginActivityApi));
      });
    });
    ipcMain.on("activity:say", (event, words: unknown, bad: unknown, quiet: unknown) => {
      if (event.sender !== lineView?.webContents || typeof words !== "string" || !words) return;
      if (typeof bad !== "boolean") return;
      sayActivity(words, bad, quiet === true);
    });
    ipcMain.on("worktrees:activity", (event, update: ActivityUpdate) => {
      if (event.sender !== treesView?.webContents) return;
      if (!update || typeof update.id !== "string" || typeof update.title !== "string") return;
      if (!["running", "success", "attention"].includes(update.state)) return;
      if (update.target !== undefined && typeof update.target !== "string") return;
      if (update.detail !== undefined && typeof update.detail !== "string") return;
      post({ ...update, error: stableError("worktrees", `${update.title} ${update.target ?? ""}`) });
    });
    ipcMain.on("errors:act", (_event, reports: unknown) => {
      const asked = reportsOf(reports);
      if (asked) void actOnErrors(asked);
    });
    ipcMain.handle("errors:action", async () => {
      const loaded = await loadPlugins();
      syncActivityPlugins(loaded);
      const found = errorActionIn(loaded);
      return found.ok ? offeredOf(found.action) : undefined;
    });
    ipcMain.on("worktrees:close", (_event, back: unknown) => endPrune(back !== false));

    ipcMain.handle("logs:list", (_event, refresh: unknown) => listLogs(refresh === true));
    ipcMain.on("logs:cancel-search", () => {
      void taskReads?.read({ kind: "cancelSearch" }).catch(() => {});
    });
    ipcMain.handle("logs:matches", (_event, terms: unknown) => {
      if (!browsing || !books || !taskReads) throw new Error("The task browser is closed.");
      if (!Array.isArray(terms) || !terms.every(term => typeof term === "string" && term.length > 0)) throw new Error("Invalid search terms.");
      return taskReads.read({ kind: "matches", ids: books.map(book => book.id), terms });
    });
    ipcMain.handle("logs:texts", async (_event, ids: unknown) => {
      if (!browsing || !taskReads || !Array.isArray(ids) || ids.length > 16 ||
          !ids.every(id => validLogId(id) && books?.some(book => book.id === id))) throw new Error("Those tasks are not in the current list.");
      return taskReads.read({ kind: "texts", ids });
    });
    ipcMain.handle("logs:show", async (_event, id: unknown) => showLogAt(id));
    ipcMain.on("logs:close", () => endBrowse(true));
    ipcMain.handle("tasks:detail", (_event, id: unknown) => loadHistoryFor(id));
    ipcMain.handle("tasks:log", async (_event, id: unknown) => {
      if (!browsingTask || id !== browsingTask) return { drawn: false, why: "no task is open." };
      return showLogAt(id);
    });
    ipcMain.handle("tasks:focus", async (_event, agent: unknown, sessionId: unknown) => {
      if (!browsingTask) return { drawn: false, why: "no task is open." };
      const history = await historyFor(browsingTask);
      const member = history?.sessions.find(session => session.agent === agent && session.sessionId === sessionId && session.address);
      if (!member?.address) return { drawn: false, why: "that conversation has no live pane." };
      focus(member.address, attachRun);
      endBrowse();
      return { drawn: true };
    });
    ipcMain.handle("tasks:read", async (_event, id: unknown) => {
      if (!browsingTask || typeof id !== "string") return { drawn: false, why: "no task request was named." };
      const round = (await historyFor(browsingTask))?.requests.find(round => round.id === id);
      if (!round) return { drawn: false, why: "that request does not belong to this task." };
      const result = await drawRound(round);
      if (result.drawn) endBrowse();
      return result;
    });
    ipcMain.handle("tasks:artifact", async (_event, name: unknown) => {
      if (!browsingTask || typeof name !== "string") return { drawn: false, why: "no task artifact was named." };
      const task = browsingTask;
      const found = (await historyFor(task))?.artifacts.find(artifact => artifact.name === name);
      if (!found) return { drawn: false, why: "that file is not in this task's artifacts any more." };
      const result = await openArtifact(found.path, task);
      if (result.drawn) endBrowse();
      return result;
    });
    ipcMain.handle("artifacts:list", async () => {
      if (!browsing) return [];
      return everyArtifact(() => new Promise<void>(done => setImmediate(done)));
    });
    ipcMain.handle("usage:list", async () => {
      if (!browsing || !taskReads) throw new Error("The task browser is closed.");
      return taskReads.read({ kind: "usage" });
    });
    ipcMain.handle("artifacts:open", async (_event, path: unknown) => {
      if (!browsing || typeof path !== "string") return { drawn: false, why: "no artifact was named." };
      const task = taskOfArtifact(path);
      if (!task) return { drawn: false, why: "that file is not in any task's artifacts any more." };
      const result = await openArtifact(path, task);
      if (result.drawn) endBrowse();
      return result;
    });
    ipcMain.on("tasks:back", () => backToTasks());
    ipcMain.on("document:slow-input", (_event, name: unknown, ms: unknown) => {
      if (typeof name === "string" && typeof ms === "number" && ms > stallOverMs) void recordSlow({ what: "input", event: name, ms: Math.round(ms) });
    });
    ipcMain.handle("tasks:restore", async (_event, key: unknown, choice: unknown) => {
      if (!browsingTask || !(await historyFor(browsingTask))?.sessions.some(session => session.archived === key)) {
        return { ok: false, why: "that conversation is not archived in this task." };
      }
      return restoreArchived(key, currentPick(choice));
    });
    ipcMain.handle("tasks:reopen", async (_event, id: unknown, choice: unknown) => reopenBrowsed(id, currentPick(choice)));
    ipcMain.handle("tasks:open", async (_event, agent: unknown, sessionId: unknown) => openConversation(agent, sessionId));
    ipcMain.handle("tasks:wake", async (_event, agent: unknown, sessionId: unknown) => {
      const row = await browsedConversation(agent, sessionId);
      if (!row?.schedule || !scheduledSession(row.schedule.key, row)) return { ok: false, why: "that conversation is not available to wake in this task. Refresh to see its current state." };
      const done = wakeAside(row.schedule.key, row);
      if (done.ok) endBrowse();
      return done;
    });
    ipcMain.handle("tasks:park", async (_event, agent: unknown, sessionId: unknown) => {
      const row = await browsedConversation(agent, sessionId);
      if (!row?.schedule || !scheduledSession(row.schedule.key, row)) return { ok: false, why: "that conversation is not scheduled in this task. Refresh to see its current state." };
      return parkScheduled(row.schedule.key, row);
    });
    ipcMain.handle("tasks:forget", async (_event, key: unknown) => {
      if (!browsingTask || !(await historyFor(browsingTask))?.sessions.some(session => session.archived === key)) {
        return { ok: false, why: "that conversation is not archived in this task." };
      }
      return forgetArchived(key);
    });
    ipcMain.handle("logs:requests", async () => requestTextFor());
    ipcMain.handle("parked:task", async (_event, key: unknown) => openParkedTask(key));
    ipcMain.handle("parked:log", async (_event, key: unknown) => openParkedLog(key));
    ipcMain.on("askCard:headerHeight", (event, height: unknown) => {
      if (event.sender !== askCardView?.webContents || typeof height !== "number" || !Number.isSafeInteger(height) || height < 0 || height === askHeaderHeight) return;
      askHeaderHeight = height;
      if (win && hasCommandSubtitle(shownFace)) layout(win);
    });
    ipcMain.handle("askCard:press", async (_event, buttonId: unknown) => pressAskCard(buttonId));


    stopStallWatch = watchStalls(__filename, build);
    void reloadActivityPlugins();
    setInterval(tickTimed, pollMs);
    setInterval(() => void beat(), scanMs);
    if (!dark) setInterval(() => void checkWakes(), wakeCheckMs);
    if (!dark) setInterval(() => void tellCardAnswers(), wakeCheckMs);
    if (!dark) {
      void inboxSync.poll();
      setInterval(inboxSync.poll, inboxCheckMs);
    }

    if (!dark) for (const p of updatable()) setInterval(() => void checkHarness(p.model.id), p.updates!.every);
    if (!dark) setInterval(() => void checkBuild(), updateCheckMs);
    setInterval(() => void plugins.poll().catch(e => process.stderr.write(`passe: plugin reload failed: ${String(e)}\n`)), pluginCodeCheckMs);
    if (!dark) {
      void checkFseventsd();
      setInterval(() => void checkFseventsd(), fseventsdCheckMs);
    }
    if (!dark) void checkGuestHostSupport();
    if (!dark) {
      void sweepBin();
      setInterval(() => void sweepBin(), binCheckMs);
    }
    tick();
    void refreshTrackerPlugins();
    void lineReads.request();

    const capture = argument("--capture");
    if (capture && dark)
      process.stderr.write("passe: --capture wants a window on screen and a headless round has none — pick one.\n");
    else if (capture) captureWhenScanned(capture);

    if (round() === "on") openChannel();
  });

  const drop = () => {
    stopStallWatch?.();
    stopStallWatch = undefined;
    lineReads.stop();
    limits.dispose();
    inventoryReads.stop();
    lineScans.stop();
    recordChecks.stop();
    expoEnds.stop();
    lifecycle.stop();
    taskReads?.stop();
    release?.();
    endRead();
  };
  let goingDown = false;
  powerMonitor.on("shutdown", () => {
    goingDown = true;
  });
  app.on("before-quit", (event) => {
    if (!goingDown && linkedEditor.active()) {
      event.preventDefault();
      linkedEditor.focus();
      void linkedEditor.back();
      return;
    }
    quitting = true;
    terminal.dispose();
    surfaces.dispose();
  });

  app.on("will-quit", drop);
  process.on("exit", drop);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(sig, () => {
      quitting = true;
      linkedEditor.dispose();
      terminal.dispose();
      surfaces.dispose();
      shut();
      drop();
      app.exit(0);
    });
  }

  function shut() {
    putAwayAt = Date.now();
    asked = null;
    pendingCardJump = null;
    noteClosed(showing);
  }

  app.on("window-all-closed", () => {
    if (quitting) return;
    app.exit(1);
  });

  app.on("activate", () => surface());
  app.on("second-instance", (_event, argv) => {
    if (sourceOwnsWindow(argv)) {
      stillHere();
      process.stderr.write(
        "passe: a request source tried to open a second window — this window's heartbeat had gone quiet for ten seconds. Touched the presence file rather than coming forward.\n",
      );
      return;
    }
    process.stderr.write("passe: a second pass was started — coming forward.\n");
    surface();
  });


  function tick() {
    if (quitting || linkedEditor.active()) return;
    if (askCardFor && Date.now() - askCardFittedAt >= askCardFitMs) {
      askCardFittedAt = Date.now();
      void fitAskCard();
    }
    phase("fit");

    waitingReads.request();
    const waiting = waitingReads.latest();
    phase("queue");
    shelve();
    phase("shelve");
    const chosen = front(waiting, putAwayAt, asked);
    asked = chosen.asked;
    const head = chosen.head;
    if (!head) showEmpty();
    else if (head.url && head.url !== showing) show(head.url, head.task, head.at);
    phase("show");
    syncAskCard(waiting);
    phase("askCard");
  }

  function showEmpty() {
    if (showingEmpty || !win || !docView) return;
    showing = null;
    showingTask = null;
    showingEmpty = true;
    docReady = false;
    void docView.webContents.loadFile(join(__dirname, "empty.html"), requestSource() ? { hash: "queue" } : {});
    layout(win);
    if (!everShown) raise();
    refresh();
  }


  function onScreen(): Screen {
    const primary = screen.getPrimaryDisplay();
    if (!rehearsing()) return primary;
    if (dark) {
      const room = stage(screen.getAllDisplays(), primary.id) ?? primary;
      process.stderr.write(`passe: a headless round — nothing opens; sized as ${room.label} would give it.\n`);
      return room;
    }
    const other = stage(screen.getAllDisplays(), primary.id);
    if (!other) {
      process.stderr.write(
        `passe: a rehearsal, but ${primary.label} is the only screen there is — this window is about to land on top of whatever is on it.\n`,
      );
      return primary;
    }
    process.stderr.write(`passe: a rehearsal, so this window opens on ${other.label} rather than ${primary.label}.\n`);
    return other;
  }

  function create() {
    const { workArea } = onScreen();

    const w = new BaseWindow({
      x: workArea.x,
      y: workArea.y,
      width: workArea.width,
      height: workArea.height,
      minWidth: minimumWidth(framePanes()),
      show: false,
      backgroundColor: theme.colours.crust,
      titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
      title: "passe",
    });

    lineView = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    lineView.webContents.loadFile(join(__dirname, "line.html"));
    lineView.webContents.on("focus", keepKeys);
    lineView.webContents.on("blur", () => {
      if (movedByHand()) keyLine(false);
      else if (lineKeyed) setImmediate(keepKeys);
    });
    claimKeys(lineView);

    docView = makeDocView();
    askCardView = makeAskCardView();
    trackerView = makeTrackerView();
    logPagesView = makeLogPagesView();

    w.contentView.addChildView(lineView);
    w.contentView.addChildView(askCardView);
    w.contentView.addChildView(docView);
    w.contentView.addChildView(trackerView);
    w.contentView.addChildView(logPagesView);
    syncPaneViews(w);
    w.on("resize", () => layout(w));
    w.on("focus", keepKeys);
    w.on("blur", closeRowMenu);
    layout(w);

    w.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      if (linkedEditor.active()) {
        linkedEditor.focus();
        void linkedEditor.back();
        return;
      }
      shut();
      putAway();
    });

    w.on("closed", () => {
      win = null;
    });

    win = w;
  }

  function makeTrackerView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    view.webContents.loadFile(join(__dirname, "tracker.html"));
    watchResponsive(view, "line");
    view.webContents.on("did-finish-load", () => {
      guarded(runner, "reset", undefined, workflows => workflows.reset?.());
      firstReported.clear();
      wakesReported.clear();
      promptsReported.clear();
      errorsWorked.reset();
      themeReported = undefined;
      reportTheme();
      void reloadActivityPlugins().then(() => { activities.ready(); showUpdates(); });
      if (reloadProblems.length) post(reloadFailedCard(reloadProblems));
    });
    if (!dark) view.webContents.once("did-finish-load", () => updatable().forEach(p => void checkHarness(p.model.id)));
    if (!dark) view.webContents.on("did-finish-load", () => {
      updateCards = { restart: false };
      void checkBuild();
    });
    view.webContents.on("focus", leaveLine);
    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the usage panel would not load (${code} ${description})\n`);
    });
    claimKeys(view);
    return view;
  }

  function makeAskCardView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        transparent: true,
      },
    });
    view.setBackgroundColor("#00000000");
    view.webContents.loadFile(join(__dirname, "ask-card.html"));
    view.webContents.on("focus", leaveLine);
    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the ask card would not load (${code} ${description})\n`);
    });
    view.setVisible(false);
    claimKeys(view);
    return view;
  }

  function askOnScreen(waiting: readonly Waiting[]): (Ask & { url: string; ticketName: string }) | null {
    if (!showing || showingEmpty) return null;
    const ticket = waiting.find((t) => t.url === showing);
    const ask = askOf(ticket?.source);
    return ticket && ask ? { ...ask, url: showing, ticketName: ticket.name } : null;
  }

  function doneEnding(ask: Ask & { url: string }): { target(): EndTarget; end(seen: EndTarget): Promise<AskCardResult> } {
    const data = readAskData(ask.file);
    let recordId = data && typeof data === "object" && "recordId" in data && typeof data.recordId === "string" ? data.recordId : undefined;
    const expo = !recordId && expoSessions().get(ask.sessionId);
    const target = (sessions: readonly Session[]) => {
      if (!recordId) {
        const owners = sessions.filter(row => row.sessionId === ask.sessionId && row.request?.source === ask.file);
        if (owners.length === 1) recordId = owners[0]!.recordId;
      }
      return doneTarget(ask.sessionId, recordId, sessions);
    };
    let busy = false;
    return {
      target: () => expo ? { kind: "ready" } : endTargetOf(target(line?.sessions ?? [])),
      end: async (seen) => {
        if (busy) return { ok: true };
        if (expo) return seen.kind === "ready" ? endExpoFromCard(expo.dir, ask.file) : { ok: true };
        busy = true;
        try {
          const next = target(line?.sessions ?? []);
          if (askCardFor?.url !== ask.url) return { ok: false, why: "That card is no longer on screen." };
          if (!("session" in next) || !sameTarget(seen, endTargetOf(next))) {
            showAskFace();
            return { ok: true };
          }
          return await endFromDoneCard(next.session, ask, () => {
            const current = target(line?.sessions ?? []);
            return current.kind === "moving" || current.kind === "successor" && current.session.recordId !== next.session.recordId;
          });
        } finally { busy = false; }
      },
    };
  }

  function syncAskCard(waiting: readonly Waiting[] = waitingReads.latest()) {
    if (pendingCardJump) {
      if (Date.now() > pendingCardJump.until) {
        pendingCardJump = null;
      } else {
        const target = pendingCardJump.source
          ? waiting.find((t) => t.source === pendingCardJump!.source)
          : pendingCardJump.ticketName
            ? waiting.find((t) => t.name === pendingCardJump!.ticketName)
            : undefined;
        if (target?.url) {
          pendingCardJump = null;
          asked = target.name;
          if (target.url !== showing) show(target.url, target.task, target.at);
        }
      }
    }
    const activeUrls = new Set(waiting.map((t) => t.url).filter((url): url is string => !!url));
    for (const [url, card] of liveAskCards) {
      if (!activeUrls.has(url)) {
        try { card.instance?.dispose?.(); } catch {}
        liveAskCards.delete(url);
      }
    }
    const now = askOnScreen(waiting);
    if (now?.url === askCardFor?.url) {
      if (now?.kind === "done") showAskFace();
      return;
    }
    const leavingPrompt = !!shownFace?.prompt;
    shownFace = null;
    let next: LiveAskCard | null = null;
    if (now) {
      next = liveAskCards.get(now.url) ?? null;
      if (!next) {
        const created: LiveAskCard = {
          ...now,
          instance: null,
          loading: true,
          face() {
            if (created.instance) return withKeys(created.instance.face(), created.keys);
            return {
              heading: created.error ? created.kind : "Loading…",
              buttons: [{ id: "send-back", label: "Send back" }],
              ...(created.error && { trouble: created.error }),
            };
          },
        };
        liveAskCards.set(now.url, created);
        next = created;
        void mountPluginAskCard(created);
      }
    }
    closedCardOnPage = !next && (closedCardOnPage || !!askCardFor);
    askCardFor = next;
    askCardText = null;
    if (askCardFor) showAskFace();
    if (win) layout(win);
    if (leavingPrompt && win) keepKeys();
  }

  async function drawnSession(sessionId: string): Promise<Session | undefined> {
    const drawn = line?.sessions.find((s) => s.sessionId === sessionId);
    if (drawn) return drawn;
    await lineReads.request();
    return line?.sessions.find((s) => s.sessionId === sessionId);
  }

  async function cardSession(card: LiveAskCard) {
    const known = () => cardOwner(line?.sessions ?? [], card.file) ?? cardOwner(settledParks(), card.file);
    const found = known();
    if (found) return found;
    await lineReads.request();
    return known();
  }

  async function mountPluginAskCard(card: LiveAskCard) {
    try {
      const loaded = await loadPlugins();
      const found = askCardIn(loaded, card.kind, bundledAskCards());
      const reviewer = diffReviewIn(loaded);
      if (!liveAskCards.has(card.url)) return;
      if (!found.ok) {
        card.loading = false;
        card.error = found.why;
        if (askCardFor === card) showAskFace();
        return;
      }
      let end: ReturnType<typeof doneEnding> | undefined;
      const ending = () => end ??= doneEnding(card);
      const ctx: AskCardContext = {
        sessionId: card.sessionId,
        file: card.file,
        data: readAskData(card.file),
        taskHome: taskHome(),
        session: async () => {
          const foundSession = await cardSession(card);
          return foundSession
            ? {
                sessionId: foundSession.sessionId,
                cwd: foundSession.cwd,
                worktree: foundSession.worktree,
                ...("named" in foundSession && typeof foundSession.named === "string" && { named: foundSession.named }),
              }
            : undefined;
        },
        update: (override) => {
          if (askCardFor === card) showAskFace(override && withKeys(override, card.keys));
        },
        decline: () => sendBackAsk(card.file),
        queue: async () => {
          try {
            queueCard(card.file);
            waitingReads.request();
            return { ok: true };
          } catch (e) {
            return { ok: false, why: e instanceof Error ? e.message : String(e) };
          }
        },
        complete: (run, activity) => completeAskCard(card, run, activity),
        openUrl: (url) => {
          if (/^https?:\/\//.test(url)) void shell.openExternal(url);
        },
        ...(reviewer && { reviewDiff: (options: DiffReviewOptions) => reviewCardDiff(card, reviewer, options) }),
        replyAndClose: (text) => replyAndCloseAskCard(card, text),
        text: () => askCardDocumentText(card),
        endTarget: () => ending().target(),
        endTask: (seen) => ending().end(seen),
      };
      card.keys = found.plugin.keys;
      card.instance = found.askCard.open(ctx);
      card.loading = false;
      if (askCardFor === card) showAskFace();
    } catch (e) {
      if (!liveAskCards.has(card.url)) return;
      card.loading = false;
      card.error = e instanceof Error ? e.message : String(e);
      if (askCardFor === card) showAskFace();
    }
  }

  function showAskFace(override?: AskCardFace) {
    const face = override ?? askCardFor?.face() ?? null;
    if (!face || !askCardView || (askCardFor?.kind === "done" && JSON.stringify(face) === JSON.stringify(shownFace))) return;
    const headerChanged = hasCommandSubtitle(shownFace) !== hasCommandSubtitle(face);
    const promptChanged = !!shownFace?.prompt !== !!face.prompt;
    shownFace = face;
    const file = askCardFor?.file;
    whenLoaded(askCardView, () => askCardView?.webContents.send("askCard:set", face, file));
    if ((headerChanged || promptChanged) && win) layout(win);
    if (promptChanged && win) keepKeys();
  }

  async function fitAskCard() {
    const contents = docView?.webContents;
    if (!askCardFor || shownFace?.prompt || !contents || contents.isDestroyed() || askCardFitting) return;
    askCardFitting = true;
    try {
      const height: unknown = await contents.executeJavaScript(relayTextHeight);
      const measured = typeof height === "number" && Number.isFinite(height) ? height : null;
      if (measured !== askCardText) {
        askCardText = measured;
        if (win) layout(win);
      }
    } catch {
    } finally {
      askCardFitting = false;
    }
  }

  async function shownCardText(file: string): Promise<string | undefined> {
    const contents = docView?.webContents;
    if (!askCardFor || askCardFor.file !== file || !contents || contents.isDestroyed()) return undefined;
    try {
      const text: unknown = await contents.executeJavaScript("window.relayText?.()");
      return typeof text === "string" ? text : undefined;
    } catch {
      return undefined;
    }
  }

  async function answerCard(file: string, edits = true): Promise<AskCardResult> {
    try {
      closeCard(file, edits ? await shownCardText(file) : undefined);
      waitingReads.request();
      return { ok: true };
    } catch (e) {
      return { ok: false, why: `the card could not be closed: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  async function sendBackAsk(file: string): Promise<AskCardResult> {
    markDeclined(file);
    return answerCard(file);
  }

  async function askCardDocumentText(card: LiveAskCard): Promise<string | undefined> {
    return askCardFor === card ? shownCardText(card.file) : undefined;
  }

  async function replyAndCloseAskCard(card: LiveAskCard, text: string): Promise<AskCardResult> {
    writeReply(card.file, text);
    const answered = await answerCard(card.file, false);
    if (!answered.ok) takeReply(card.file);
    return answered;
  }



  async function reviewCardDiff(card: LiveAskCard, reviewer: PluginDiffReview, options: DiffReviewOptions): Promise<DiffReviewResult> {
    let source: string | undefined;
    const shown = (file: string) => {
      source = file;
      pendingCardJump = { source: file, until: Date.now() + 15_000 };
    };
    let result: DiffReviewResult;
    try {
      result = await reviewer.open(options, { env: withoutSessionMarkers(toolEnv()), shown });
    } catch (e) {
      result = { error: e instanceof Error ? e.message : String(e) };
    }
    if (source && pendingCardJump?.source === source) pendingCardJump = null;
    if (!("error" in result) && !result.edited && liveAskCards.has(card.url)) {
      pendingCardJump = { ticketName: card.ticketName, until: Date.now() + 5_000 };
      syncAskCard();
    }
    return result;
  }

  async function completeAskCard(
    card: LiveAskCard,
    run: () => Promise<AskCardRunResult>,
    activity: AskCardActivity,
  ): Promise<AskCardResult> {
    const found = cardOwner(line?.sessions ?? [], card.file);
    markWorking(card.file);
    const id = randomUUID();
    const target = found ? (found.named ?? found.worktree) : card.sessionId;
    post({ id, state: "running", title: activity.title, detail: activity.detail, target });
    void Promise.resolve()
      .then(run)
      .catch((e): AskCardRunResult => ({ ok: false, why: e instanceof Error ? e.message : String(e) }))
      .then((result) => {
        post(
          result.ok
            ? { id, state: "success", title: activity.doneTitle, detail: result.note.split("\n")[0] ?? "", target, ...(activity.quiet ? { quiet: true as const } : {}) }
            : { id, state: "running", title: "", gone: true },
        );
        refresh();
        writeResult(card.file, result);
      });
    const answered = await answerCard(card.file, false);
    if (!answered.ok) return { ok: false, why: `Running in the background. ${answered.why}` };
    return { ok: true };
  }

  async function endExpoFromCard(dir: string, file: string) {
    const found = readExpo(dir);
    if (!found) return { ok: false as const, why: "that task's expo is not there any more." };
    let reason: string;
    try { reason = markEnded(dir); }
    catch (e) { return { ok: false as const, why: `the task could not be ended: ${e instanceof Error ? e.message : String(e)}` }; }
    await answerCard(file, false);
    endExpoLater(found);
    post({ id: `ended:${dir}`, state: "success", title: "The expo ended the task", target: tilde(dir), detail: reason, quiet: true });
    refresh();
    return { ok: true as const };
  }

  async function pressAskCard(buttonId: unknown): Promise<AskCardResult> {
    if (typeof buttonId !== "string" || !buttonId) return { ok: false, why: "no button was named." };
    if (!askCardFor) return { ok: false, why: "no ask is on screen." };
    if (!askCardFor.instance) {
      if (buttonId === "send-back") return sendBackAsk(askCardFor.file);
      return { ok: false, why: askCardFor.error ?? "the card is still loading." };
    }
    try {
      return await askCardFor.instance.press(buttonId);
    } catch (e) {
      return { ok: false, why: e instanceof Error ? e.message : String(e) };
    }
  }

  function checkingIdle(found: ReturnType<typeof idleCheckIn>): IdleCheck | undefined {
    if (!found) return undefined;
    let failed: string | undefined;
    return (session) => {
      try {
        return found.idleCheck.nudge(session, { taskHome: taskHome() });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        if (why !== failed) process.stderr.write(`passe: plugin ${found.plugin.name} idle check failed: ${why}\n`);
        failed = why;
        return undefined;
      }
    };
  }

  function nudgeIdle(sessions: readonly Session[]) {
    if (dark) return;
    for (const { session, message } of dueNudges(sessions, nudging, Date.now(), idleCheck)) {
      void inTurn(session.sessionId, async (send) => {
        if ((await send(session, message)).ok) nudged(nudging, session);
      }, "the idle nudge");
    }
  }

  function makeLogPagesView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    view.webContents.loadFile(join(__dirname, "log-pages.html"));
    view.webContents.on("focus", leaveLine);
    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the pages panel would not load (${code} ${description})\n`);
    });
    view.setVisible(false);
    claimKeys(view);
    return view;
  }

  function closedCardGone() {
    if (!closedCardOnPage) return;
    closedCardOnPage = false;
    if (win) layout(win);
  }

  function makeDocView(): WebContentsView {
    closedCardOnPage = false;
    const view = new WebContentsView({
      webPreferences: { preload: join(__dirname, "document-preload.cjs"), contextIsolation: true, nodeIntegration: false },
    });
    view.webContents.on("did-finish-load", () => {
      docReady = true;
      noteDocumentLoaded();
      if (cardName(showing) && view.webContents.getURL() === showing) keepKeys();
    });
    view.webContents.on("dom-ready", () => {
      if (!cardName(view.webContents.getURL())) closedCardGone();
    });
    watchResponsive(view, "document");
    view.webContents.on("focus", () => { terminal.leave(); leaveLine(); });
    view.webContents.on("destroyed", () => {
      if (!quitting) dismissed();
    });
    view.webContents.on("did-fail-load", (_e, code, description, url, isMainFrame) => {
      process.stderr.write(`passe: the document pane would not load ${url} (${code} ${description})\n`);
      if (isMainFrame && code !== loadAborted) closedCardGone();
    });
    claimKeys(view);
    return view;
  }

  function noteDocumentLoaded() {
    if (!docAsked) return;
    const now = Date.now();
    const loadMs = now - docAsked.at;
    if (loadMs > documentOverMs) void recordSlow({ what: "document", loadMs, queuedMs: now - docAsked.queuedAt, url: docAsked.url });
    docAsked = null;
  }

  function dismissed() {
    const gone = waitingReads.latest().find((t) => t.url === showing);
    if (gone) {
      waitingReads.forget(gone.name);
      try {
        process.kill(gone.pid, "SIGTERM");
      } catch {}
    }
    showing = null;
    showingTask = null;
    showingEmpty = false;
    if (!win) return;
    const dead = docView;
    docView = makeDocView();
    win.contentView.addChildView(docView);
    if (dead) {
      try {
        win.contentView.removeChildView(dead);
      } catch {}
    }
    layout(win);
    raiseOverlay();
    keepKeys();
    tick();
  }

  function placeAskCard(w: BaseWindow, card: Rect, covered: boolean) {
    if (!askCardView || !docView) return;
    const { width, height } = w.getContentBounds();
    askCardView.setBounds({ x: 0, y: 0, width, height });
    const children = w.contentView.children;
    const documentAt = children.indexOf(docView);
    const placed = documentAt > 0 && children[documentAt - 1] === askCardView && (covered || documentAt === children.length - 1);
    if (!placed) {
      const typing = docView.webContents.isFocused();
      for (const view of [askCardView, docView]) {
        try {
          w.contentView.removeChildView(view);
          w.contentView.addChildView(view);
        } catch {}
      }
      if (typing) docView.webContents.focus();
      if (covered) raiseOverlay();
    }
    whenLoaded(askCardView, () => askCardView?.webContents.send("askCard:place", card));
  }

  function framePanes(): FramePane[] {
    return framed.panes.map(({ url: _url, ...pane }) => ({ ...pane, shown: paneShown.get(pane.name) ?? pane.shown }));
  }

  const builtInPanes: Record<string, () => WebContentsView | null> = {
    "passe-ui://app/tracker.html": () => trackerView,
    "passe-ui://app/log-pages.html": () => logPagesView,
    "passe-ui://app/line.html": () => lineView,
  };

  function paneOfContents(contents: Electron.WebContents): FramedPane | undefined {
    for (const pane of framed.panes) {
      const view = builtInPanes[pane.url]?.() ?? paneViews.get(pane.name)?.view;
      if (view?.webContents === contents) return pane;
    }
    return undefined;
  }

  function showPane(contents: Electron.WebContents, shown: boolean) {
    const pane = paneOfContents(contents);
    if (!pane || (paneShown.get(pane.name) ?? pane.shown) === shown) return;
    paneShown.set(pane.name, shown);
    if (win) layout(win);
  }

  function makePluginPaneView(url: string): WebContentsView {
    const view = new WebContentsView({
      webPreferences: { preload: join(__dirname, "pane-preload.cjs"), contextIsolation: true, nodeIntegration: false },
    });
    void view.webContents.loadURL(url);
    view.webContents.on("focus", leaveLine);
    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the pane ${url} would not load (${code} ${description})\n`);
    });
    claimKeys(view);
    return view;
  }

  function syncPaneViews(w: BaseWindow) {
    const wanted = new Map(framed.panes.filter((pane) => !builtInPanes[pane.url]).map((pane) => [pane.name, pane.url]));
    for (const [name, { url, view }] of paneViews) {
      if (wanted.get(name) === url) continue;
      try { w.contentView.removeChildView(view); } catch {}
      view.webContents.close();
      paneViews.delete(name);
    }
    for (const [name, url] of wanted) {
      if (paneViews.has(name)) continue;
      const view = makePluginPaneView(url);
      paneViews.set(name, { url, view });
      w.contentView.addChildView(view);
    }
  }

  function useFrame(next: ReturnType<typeof panesIn>) {
    const before = JSON.stringify(framed.panes);
    framed = next;
    const trouble = next.problems.join("\n");
    if (trouble) post({ id: "frame-panes", title: "Window panes", state: "attention", detail: trouble });
    else if (frameTrouble) post({ id: "frame-panes", state: "attention", title: "", gone: true });
    frameTrouble = trouble;
    if (before === JSON.stringify(next.panes) || !win) return;
    for (const name of paneShown.keys()) if (!next.panes.some((pane) => pane.name === name)) paneShown.delete(name);
    syncPaneViews(win);
    layout(win);
  }

  function layout(w: BaseWindow) {
    const { width, height } = w.getContentBounds();
    const panes = framePanes();
    w.setMinimumSize(minimumWidth(panes), 0);
    const arranged = arrange(panes, { width, height });
    const placed = new Set<WebContentsView>();
    for (const pane of framed.panes) {
      const view = builtInPanes[pane.url]?.() ?? paneViews.get(pane.name)?.view;
      const rect = arranged.panes.get(pane.name);
      if (!view || !rect || placed.has(view)) continue;
      placed.add(view);
      view.setBounds(rect);
      view.setVisible(rect.width > 0);
    }
    for (const page of Object.values(builtInPanes)) {
      const view = page();
      if (view && !placed.has(view)) view.setVisible(false);
    }
    const documentWidth = arranged.document.width;
    const documentLeft = arranged.document.x;
    const covered = composing || browsing || pruning || paletting || acting || settling || editing;
    const documentBounds = { x: documentLeft, y: 0, width: documentWidth, height };
    linkedEditor.sync(documentBounds, covered);
    const terminalHeight = terminal.sync(documentBounds, covered || linkedEditor.active());
    const stage = documentStage({ card: !!askCardFor, closedCardOnPage, reading: !!readView, editing: linkedEditor.active() });
    const carded = stage === "card";
    const prompt = carded && !!shownFace?.prompt;
    const documentArea = { x: documentLeft, y: 0, width: documentWidth, height: height - terminalHeight };
    const fitted = carded ? askCardLayout({ width, height }, askCardText, hasCommandSubtitle(shownFace) ? askHeaderHeight : null) : null;
    askCardView?.setVisible(carded);
    docView?.setVisible(!prompt);
    if (fitted) placeAskCard(w, fitted.card, covered);
    if (!linkedEditor.active()) docView?.setBounds(fitted ? fitted.text : stage === "aside" ? { ...documentArea, x: width } : documentArea);
    if (composing) composerView?.setBounds({ x: 0, y: 0, width, height });
    if (browsing) booksView?.setBounds({ x: 0, y: 0, width, height });
    if (pruning) treesView?.setBounds({ x: 0, y: 0, width, height });
    if (paletting) paletteView?.setBounds({ x: 0, y: 0, width, height });
    if (acting) actionsView?.setBounds({ x: 0, y: 0, width, height });
    if (settling) settingsView?.setBounds({ x: 0, y: 0, width, height });
    if (editing) workflowView?.setBounds({ x: 0, y: 0, width, height });
    if (readView) readView.setBounds({ x: documentLeft, y: 0, width: documentWidth, height: height - terminalHeight });
  }


  function useRunner(next: Runner | undefined): boolean {
    const changed = runner?.plugin.dir !== next?.plugin.dir;
    runner = next;
    useWorkflows(next);
    if (changed) guarded(next, "migrate", undefined, workflows => workflows.migrate());
    return changed;
  }

  function composerCancels(input: Electron.Input): boolean {
    return actionOf(input, composer.keys, ["cancel"], process.platform === "darwin") === "cancel";
  }

  function useComposer(next: Composer) {
    const hadTrouble = Boolean(composer.trouble || (!composer.page && next.page));
    composer = next;
    if (next.trouble) post({ id: "composer", title: "Composer", state: "attention", detail: next.trouble });
    else if (hadTrouble) post({ id: "composer", state: "attention", title: "", gone: true });
  }

  function openComposer(mode: "task" | "inbox" = "task", focus?: string) {
    if (!win || quitting) return;
    const page = composer.page;
    if (!page) {
      post({ id: "composer", title: "Composer unavailable", state: "attention", detail: composer.trouble ?? 'Add passe.use("./plugins/composer") to init.ts and restart Passe.' });
      return;
    }
    reloadModels();
    const trouble = modelsTrouble();
    const choice = trouble ? null : pickOf();
    closeRowMenu();
    endWorkflows();
    endBrowse();
    endActions();
    if (composerView && (composerPage !== page || composerOutdated && !composerDirty)) {
      if (composing) {
        try {
          win.contentView.removeChildView(composerView);
        } catch {}
        composing = false;
      }
      composerView.webContents.close();
      composerView = null;
    }
    if (!composerView) composerView = makeComposerView(page);
    if (!composing) {
      composing = true;
      win.contentView.addChildView(composerView);
      layout(win);
    }
    if (!windowUp()) raise();
    warn(false);
    composerMode = mode;
    composerIntake.open(composerView.webContents, pathToFileURL(page).href, mode);
    composerDirty = false;
    const workflows = workflowChoices(runner, flows).map((w) => ({ name: w.name, phases: w.phases }));
    const inbox = mode === "inbox" ? { items: listedInbox(), focus: focus && inboxItem(focus) ? focus : null } : null;
    whenLoaded(composerView, () => composerView?.webContents.send("composer:open", { choice, workflows, catalog: catalog(), trouble, inbox, keys: composer.keys, ...(composer.task && { task: composer.task }), mac: process.platform === "darwin" }));
    composerView.webContents.focus();
  }

  function endComposer() {
    if (!composing) return;
    composing = false;
    composerIntake.close();
    warn(false);
    if (win && composerView) {
      try {
        win.contentView.removeChildView(composerView);
      } catch {}
    }
    afterOverlay();
  }

  function listedInbox() {
    return orderedInbox(inboxList(), inboxSources, inboxContext());
  }

  function sendInbox() {
    const items = listedInbox();
    trackerView?.webContents.send("inbox:items", items);
    if (composing) composerView?.webContents.send("inbox:items", items);
  }

  function changeInbox(change: () => unknown): { ok: true } | { ok: false; why: string } {
    try {
      change();
    } catch (e) {
      return { ok: false, why: e instanceof Error ? e.message : String(e) };
    }
    sendInbox();
    return { ok: true };
  }

  function useDoneHistory(history: DoneHistory | undefined) {
    if (history === activeHistory) return;
    stopHistoryWatch?.();
    stopHistoryWatch = undefined;
    activeHistory = history;
    try {
      const dir = history?.directory?.(taskHome());
      if (dir) stopHistoryWatch = watchFolder(dir, sendDone);
    } catch (e) { process.stderr.write(`passe: could not watch completion history: ${String(e)}\n`); }
    sendDone();
  }

  function sendDone() {
    shownHistory = doneItems(activeHistory, taskHome());
    trackerView?.webContents.send("done:items", activeHistory ? shownHistory : null);
  }

  function openDoneTask(id: unknown) {
    const item = shownHistory.find(row => row.id === id);
    const opened = openTask(item?.task);
    if (!opened.ok) post({ id: randomUUID(), state: "attention", title: "Task unavailable", detail: opened.why, error: stableError("task-unavailable", opened.why) });
  }

  function openDoneLink(id: unknown) {
    const url = shownHistory.find(row => row.id === id)?.link?.url;
    if (url) void shell.openExternal(url);
  }

  function openInboxTicket(id: unknown) {
    const item = typeof id === "string" ? inboxItem(id) : undefined;
    const ticket = item && issueLink(inboxSources, taskHome(), item.text);
    if (ticket) void shell.openExternal(ticket.url);
  }


  function watchFolder(dir: string, changed: () => void) {
    let timer: NodeJS.Timeout | undefined;
    try {
      mkdirSync(dir, { recursive: true });
      const watcher = watch(dir, (_event, file) => {
        if (typeof file !== "string" || !file.endsWith(".json")) return;
        clearTimeout(timer);
        timer = setTimeout(changed, 150);
      }).on("error", () => {});
      return () => { clearTimeout(timer); watcher.close(); };
    } catch (e) { process.stderr.write(`passe: ${tilde(dir)} is not watched: ${String(e)}\n`); }
  }

  function warn(on: boolean) {
    if (warned === on) return;
    warned = on;
    composerView?.webContents.send("composer:warn", on);
  }


  async function editListing(kind: Kind) {
    if (!win || quitting) return;
    if (kind === "workflow" && !(await currentRunner())) {
      post({ id: "workflows", state: "attention", title: "Workflows are not installed", detail: noWorkflows });
      return;
    }
    const entries = await listed(kind);
    if (!win || quitting) return;
    if (editing && listing === kind) { workflowView?.webContents.focus(); return; }
    closeRowMenu();
    endComposer();
    endBrowse();
    endPalette();
    endActions();
    listing = kind;
    if (!workflowView) workflowView = makeWorkflowView();
    if (!editing) {
      editing = true;
      win.contentView.addChildView(workflowView);
      layout(win);
    }
    if (!windowUp()) raise();
    const page = { kind, entries };
    whenLoaded(workflowView, () => workflowView?.webContents.send("workflow:open", page));
    workflowView.webContents.focus();
  }

  async function currentRunner(): Promise<Runner | undefined> {
    const next = workflowsIn(await loadPlugins());
    if (useRunner(next)) rebuildCommands();
    return runner;
  }

  async function editable(): Promise<EditablePlugin[]> {
    const installed = (await loadPlugins()).plugins.flatMap(plugin => plugin.settings ? [{ name: plugin.name, dir: plugin.dir, defaults: {}, ...plugin.settings }] : []);
    return editablePlugins(pluginsDir(), installed);
  }

  async function listed(kind: Kind) {
    if (kind === "plugin") return (await editable()).map((p) => ({ name: p.name, says: p.configured ? "Edit in init.ts" : p.installed ? "installed" : "ships with passe" }));
    if (kind === "workflow") return listedWorkflows(guarded(await currentRunner(), "list", [], workflows => workflows.list(flows)));
    try { sowThemes(); } catch {}
    return themeEntries().map((e) => ({
      name: e.name,
      ...(e.why ? { why: e.why } : { says: e.name === themeKey ? "in use" : e.title ?? "" }),
    }));
  }

  function endWorkflows() {
    if (!editing) return;
    editing = false;
    if (win && workflowView) {
      try {
        win.contentView.removeChildView(workflowView);
      } catch {}
    }
    afterOverlay();
  }

  async function pickListing(kind: Kind, name: unknown, fresh: boolean): Promise<Read> {
    if (typeof name !== "string") return { drawn: false, why: `no ${kind} was named.` };
    if (kind === "theme") return pickTheme(name, fresh);
    if (kind === "plugin") return openSettings({ kind: "plugin", name });
    const found = await currentRunner();
    if (!found) return { drawn: false, why: noWorkflows };
    const workflows = guarded(found, "list", [], flowsOf => flowsOf.list(flows));
    let body: string | undefined;
    let problems: Problem[] | undefined;
    if (fresh) {
      const named = freshName(workflows, name);
      if ("why" in named) return { drawn: false, why: named.why };
      body = found.workflows.settings.blank(flows);
    } else {
      const entry = workflows.find((w) => w.name === name);
      if (!entry) return { drawn: false, why: `there is no workflow called ${name}.` };
      if (entry.why) {
        const read = found.workflows.settings.read(name, flows);
        if ("why" in read) return { drawn: false, why: read.why };
        body = read.text;
        const linted = found.workflows.settings.lint?.(body, flows) ?? [];
        problems = linted.length ? linted : [{ text: `The file is not a valid workflow: ${entry.why}` }];
      }
    }
    return openSettings({ kind: "workflow", name }, problems, body);
  }

  async function pickTheme(name: string, fresh: boolean): Promise<Read> {
    const themes = themeEntries();
    if (fresh) {
      const named = freshName(themes, name, "theme");
      if ("why" in named) return { drawn: false, why: named.why };
      return openSettings({ kind: "theme", name }, undefined, themeText(named.name));
    }
    const entry = themes.find((t) => t.name === name);
    if (!entry) return { drawn: false, why: `there is no theme called ${name}.` };
    return openSettings({ kind: "theme", name }, entry.why ? [{ text: `The file is not a valid theme: ${entry.why}` }] : undefined);
  }

  function useTheme() {
    try { sowThemes(); } catch (e) { process.stderr.write(`passe: ${tilde(themesDir())} could not be written: ${String(e)}\n`); }
    let name = defaultThemeName;
    let trouble: string | undefined;
    try { name = loadPassConfig().theme; }
    catch (e) { trouble = e instanceof Error ? e.message : String(e); }
    const loaded = trouble ? { ...loadTheme(defaultThemeName), trouble } : loadTheme(name);
    themeKey = loaded.trouble ? undefined : name;
    const changed = loaded.css !== theme.css;
    theme = loaded;
    win?.setBackgroundColor(theme.colours.crust);
    settingsView?.setBackgroundColor(theme.colours.crust);
    if (changed) for (const contents of webContents.getAllWebContents()) if (contents.getURL().startsWith("file://")) void paintTheme(contents);
    reportTheme();
  }

  async function paintTheme(contents: WebContents) {
    try {
      const key = await contents.insertCSS(theme.css);
      const old = themed.get(contents);
      themed.set(contents, key);
      if (old) await contents.removeInsertedCSS(old).catch(() => {});
      await contents.executeJavaScript('window.dispatchEvent(new Event("passe:theme"))');
    } catch {}
  }

  function reportTheme() {
    if (!theme.trouble) {
      if (themeReported !== undefined) post({ id: "theme-trouble", state: "attention", title: "", gone: true });
      themeReported = undefined;
      return;
    }
    if (!win || themeReported === theme.trouble) return;
    process.stderr.write(`passe: ${theme.trouble} Using Macchiato.\n`);
    themeReported = theme.trouble;
    post({
      id: "theme-trouble",
      state: "attention",
      title: "Passe is using Macchiato",
      target: "Theme",
      error: "theme",
      detail: `${theme.trouble}\n\nThe theme will apply as soon as the file is fixed.`,
    });
  }

  function watchTheme() {
    let timer: NodeJS.Timeout | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(useTheme, 150);
    };
    for (const [dir, wanted] of [[taskHome(), (f: string) => f === "passe.json"], [themesDir(), (f: string) => f.endsWith(".yaml")]] as const) {
      try {
        watch(dir, (_event, file) => { if (typeof file === "string" && wanted(file)) soon(); }).on("error", () => {});
      } catch (e) { process.stderr.write(`passe: ${tilde(dir)} is not watched for theme changes: ${String(e)}\n`); }
    }
  }

  function makeWorkflowView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        transparent: true,
      },
    });
    view.setBackgroundColor("#00000000");
    view.webContents.loadFile(join(__dirname, "workflow.html"));
    view.webContents.on("did-finish-load", () => {
      workflowReady = true;
    });
    view.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape") {
        event.preventDefault();
        endWorkflows();
      }
    });
    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the workflow list would not load (${code} ${description})\n`);
      endWorkflows();
    });
    claimKeys(view);
    return view;
  }


  async function restoreArchived(key: unknown, choice: ModelPick | null): Promise<Result> {
    if (typeof key !== "string" || !key) return { ok: false, why: "no archived session was named." };
    if (!choice) return { ok: false, why: "choose a supported model and effort." };
    const record = archivedRecord(key);
    if (!record) return { ok: false, why: "that session is not archived any more." };
    const done = await unarchiveSession(record, choice, lifecycle.open);
    if (!done.ok) process.stderr.write(`passe: ${done.why}\n`);
    if (done.ok) endBrowse();
    refresh();
    return done;
  }

  const reopening = new Set<string>();

  async function reopenBrowsed(id: unknown, choice: ModelPick | null): Promise<Result> {
    if (!browsingTask || id !== browsingTask) return { ok: false, why: "no task is open." };
    if (!choice) return { ok: false, why: "choose a supported model and effort." };
    const history = await historyFor(id);
    if (!history) return { ok: false, why: "that task is not in the list any more." };
    const tree = newestTree(history)?.cwd;
    const name = tree ? basename(tree) : id;
    const words = { title: "Reopening", failed: "It was not reopened", doing: `Putting ${name} back and opening a new session in it…` };
    return behindTasks(history, tree, words, async () => reopenTask(await historyNow(history), choice, undefined, lifecycle.open));
  }

  async function openConversation(agent: unknown, sessionId: unknown): Promise<Result> {
    if (!browsingTask) return { ok: false, why: "no task is open." };
    if (!validHarnessId(agent) || typeof sessionId !== "string" || !sessionId) return { ok: false, why: "no conversation was named." };
    const history = await historyFor(browsingTask);
    if (!history) return { ok: false, why: "that task is not in the list any more." };
    const row = history.sessions.find(session => session.agent === agent && session.sessionId === sessionId);
    if (!row) return { ok: false, why: "that conversation is not in this task." };
    const tree = row.worktrees.at(-1);
    const name = tree ? basename(tree) : history.id;
    const words = { title: "Opening", failed: "It was not opened", doing: `Opening a new ${agent} session in ${name} from ${sessionId.slice(0, 8)}…` };
    return behindTasks(history, tree, words, async () => reopenConversation(await historyNow(history), { agent, sessionId }, undefined, lifecycle.open));
  }

  function behindTasks(history: TaskHistory, tree: string | undefined, words: { title: string; failed: string; doing: string }, work: () => Promise<Result>): Result {
    const name = tree ? basename(tree) : history.id;
    if (reopening.has(history.id)) return { ok: true, note: `Already ${words.title.toLowerCase()} ${name}.` };
    reopening.add(history.id);
    endBrowse();
    const activity = randomUUID();
    const tell = (state: ActivityUpdate["state"], title: string, detail: string) =>
      post({ id: activity, state, title, detail, error: `${words.title.toLowerCase()}:${history.id}`, ...(tree ? { target: tree } : {}) });
    tell("running", words.title, words.doing);
    void work()
      .then((done) => {
        if (!done.ok) {
          process.stderr.write(`passe: ${done.why}\n`);
          return tell("attention", words.failed, done.why);
        }
        tell("success", words.title, done.note);
      })
      .catch((e: unknown) => tell("attention", words.failed, e instanceof Error ? e.message : String(e)))
      .finally(() => {
        reopening.delete(history.id);
        refresh();
      });
    return { ok: true, note: `${words.title} ${name}…` };
  }

  async function forgetArchived(key: unknown): Promise<Result> {
    if (typeof key !== "string" || !key) return { ok: false, why: "no archived session was named." };
    const record = archivedRecord(key);
    if (!record) return { ok: false, why: "that session is no longer archived." };
    try { await discardArchive(record, disposeOfCheckout); }
    catch (error) { return { ok: false, why: `The archive was not forgotten: ${error instanceof Error ? error.message : error}` }; }
    return { ok: true, note: `${record.worktree} is forgotten.` };
  }


  function openPalette() {
    if (!win || quitting) return;
    closeRowMenu();
    endComposer();
    endWorkflows();
    endBrowse();
    endPrune();
    endActions();
    handedOff = null;
    if (!paletteView) paletteView = makePaletteView();
    if (!paletting) {
      paletting = true;
      win.contentView.addChildView(paletteView);
      layout(win);
    }
    if (!windowUp()) raise();
    const shown = paletteRows(registry, paletteProvider(loadedPlugins));
    const trouble = [...registryProblems, ...shown.problems].join(" ");
    whenLoaded(paletteView, () => paletteView?.webContents.send("palette:open", { commands: shown.rows, typing: shown.typing, ...(trouble && { trouble }) }));
    paletteView.webContents.focus();
  }

  function endPalette() {
    if (!paletting) return;
    paletting = false;
    if (win && paletteView) {
      try {
        win.contentView.removeChildView(paletteView);
      } catch {}
    }
    afterOverlay();
  }

  function makePaletteView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        transparent: true,
      },
    });
    view.setBackgroundColor("#00000000");
    view.webContents.loadFile(join(__dirname, "palette.html"));
    view.webContents.on("did-finish-load", () => {
      paletteReady = true;
    });
    view.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape") {
        event.preventDefault();
        endPalette();
      }
    });
    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the palette would not load (${code} ${description})\n`);
      endPalette();
    });
    claimKeys(view);
    return view;
  }

  function post(update: ActivityUpdate) {
    let current: ActivityUpdate = update;
    for (const { name, activity } of activities.hooks()) {
      if (!activity.onPost) continue;
      let next: ActivityUpdate | null | undefined;
      try { next = activity.onPost(current, pluginActivityApi); }
      catch (e) {
        process.stderr.write(`passe: plugin ${name} activity.onPost failed: ${e instanceof Error ? e.message : String(e)}\n`);
        continue;
      }
      if (next === null) return;
      if (next !== undefined) current = next;
    }
    errorsWorked.show(current);
  }

  function postFailure(dir: string, title: string) {
    unroutedReported.add(dir);
    postUnrouted(dir, title, failedDetail(dir));
  }

  function postUnrouted(dir: string, title: string, detail: string) {
    const id = `failed:${dir}`;
    post({ id, state: "attention", title, target: tilde(dir), detail, error: id, ...(canRouteAgain(dir) && { action: "Retry" }) });
  }

  async function routeAgain(dir: string) {
    if (!unroutedReported.has(dir) || routingAgain.has(dir)) return;
    routingAgain.add(dir);
    const id = `failed:${dir}`;
    post({ id, state: "running", title: "Routing the task again", target: tilde(dir) });
    try {
      const result = await lifecycle.retryRouting(dir);
      if (result.ok) {
        unroutedReported.delete(dir);
        post({ id, state: "success", title: "Routing the task again", target: tilde(dir), detail: "A new expo has the task." });
      } else postUnrouted(dir, "The task was not routed again", result.why);
    } finally {
      routingAgain.delete(dir);
      refresh();
    }
  }

  async function retryWake(record: string) {
    const wake = line?.failedWakes?.find(one => one.record === record);
    const id = `retry-wake:${record}`;
    if (!wake || !wakesReported.has(record)) {
      wakesReported.delete(record);
      post({ id, state: "attention", title: "", gone: true });
      refresh();
      return;
    }
    if (wakingKeys.has(wake.key)) return;
    wakingKeys.add(wake.key);
    post({ id, state: "running", title: "Retrying wake", target: wake.worktree });
    try {
      const result = await lifecycle.retryWake(record, wake.pane);
      if (result.ok) {
        wakesReported.delete(record);
        refusedRetries.delete(record);
        post({ id, state: "success", title: "Waking", target: wake.worktree, detail: result.note });
      } else {
        const outdated = await outdatedHost(wake.pane);
        if (!wakesReported.has(record)) return;
        const tries = (refusedRetries.get(record) ?? 0) + 1;
        refusedRetries.set(record, tries);
        post(refusedRetry(wake, result.why, tries, outdated));
      }
    } finally {
      wakingKeys.delete(wake.key);
      refresh();
    }
  }

  async function updateHostAndRetry(record: string) {
    const wake = line?.failedWakes?.find(one => one.record === record);
    const machine = wake && machineOfPane(wake.pane);
    if (!wake || !machine || !wakesReported.has(record)) return retryWake(record);
    if (wakingKeys.has(wake.key)) return;
    wakingKeys.add(wake.key);
    post({ id: `retry-wake:${record}`, state: "running", title: `Updating passe-session-host on ${machine}`, target: wake.worktree });
    let updated: HostUpdate;
    try { updated = await updateGuestHost(machine); }
    catch (error) { updated = { ok: false, why: error instanceof Error ? error.message : String(error) }; }
    finally { wakingKeys.delete(wake.key); }
    if (updated.ok) return retryWake(record);
    if (wakesReported.has(record)) post(refusedRetry(wake, `The update failed: ${updated.why}`, refusedRetries.get(record) ?? 1, machine));
    refresh();
  }

  async function resolveFirst(pane: string, record: string, end: boolean) {
    const first = firstReported.get(pane);
    if (!first || first.record !== record || recovering.has(pane) || (end && first.exited)) return;
    if (!line?.firstLaunches?.some(one => one.pane === pane && one.record === record)) return;
    recovering.add(pane);
    try {
      let result: Result;
      if (first.exited) {
        if (!first.replacement) return;
        const { response } = await dialog.showMessageBox({
          type: "warning", buttons: ["Cancel", "Retire"], defaultId: 0, cancelId: 0,
          message: "Retire this failed launch?",
          detail: `${first.replacement} completed the same request. Passe will keep the failure history, move ${first.cwd} to Trash and remove its merged local branch.`,
        });
        if (response !== 1 || firstReported.get(pane) !== first) return;
        post({ id: `successor:${pane}`, state: "running", title: "Retiring launch", target: tilde(first.cwd) });
        const retired = await lifecycle.retireFirst(first, first.replacement);
        result = retired;
        if (retired.ok) {
          try { await shell.trashItem(retired.trash); }
          catch {
            post({ id: `trash:${pane}`, state: "attention", title: "Launch retired, but Trash was unavailable", detail: `The checkout is at ${retired.trash}.` });
          }
        }
      } else {
        post({ id: `successor:${pane}`, state: "running", title: end ? "Ending task" : "Retrying launch", target: tilde(first.cwd) });
        result = await (end ? lifecycle.endFirst : lifecycle.retryFirst)(first.task, record);
      }
      if (firstReported.get(pane) !== first) return;
      if (result.ok) firstReported.delete(pane);
      post(result.ok
        ? { id: `successor:${pane}`, state: "success", title: first.exited ? "Launch retired" : end ? "Task ended without retry" : "Task started", target: tilde(first.cwd), detail: result.note }
        : firstLaunchActivity(first, `${result.why}\n${first.detail}`));
    } finally {
      recovering.delete(pane);
      refresh();
    }
  }

  async function runHarnessUpdate(agent: string, id: string = randomUUID()) {
    const updates = harnesses().get(agent)?.updates;
    if (!updates || updating.has(agent)) return;
    updating.add(agent);
    updateOffers.delete(id);
    post({ id, state: "running", title: updates.label });
    try {
      const done = await updates.run(toolEnv());
      if (done.ok) post({ id, state: "success", title: `${agent} is updated`, detail: done.detail });
      else post({ id, state: "attention", title: `${agent} did not update`, detail: done.why, error: agent + "-update" });
    } finally { updating.delete(agent); }
  }

  async function checkHarness(agent: string) {
    if (updating.has(agent) || !models.some(m => m.agent === agent)) return;
    const offer = await harnesses().get(agent)?.updates?.check(toolEnv());
    if (!offer || updating.has(agent) || offeredHarnessUpdates.has(offer.id)) return;
    offeredHarnessUpdates.add(offer.id);
    updateOffers.set(offer.id, agent);
    post(offer);
  }

  function checkBuild(): Promise<BuildCheck> {
    return checkingBuild ??= newerBuild(ghRunner, builtCommit(__dirname)).then(result => {
      if (!installingBuild && result.state !== "failed") {
        buildOffered = result.state === "available" ? result.build : undefined;
        showUpdates();
      }
      return result;
    }).finally(() => { checkingBuild = undefined; });
  }

  function showUpdates() {
    const shown = showUpdateCards(updateCards, { build: buildOffered && updateOffer(buildOffered), pluginsChanged: activities.needsRestart(), installing: installingBuild });
    updateCards = shown.shown;
    for (const update of shown.posts) post(update);
  }

  function sessionHostAdapter() {
    const adapter = adapters().get("session-host");
    return adapter?.kind === "run" ? adapter : undefined;
  }

  async function checkGuestHostSupport() {
    const support = sessionHostAdapter()?.hostSupport;
    if (!build || !support) return;
    const file = join(taskHome(), checkedFileName);
    const checked = readChecked(file, build);
    const next = await checkGuestHosts({ machines: guestMachines(allRecords()), checked, support, post });
    if (next.length !== checked.length) writeChecked(file, build, next);
  }

  async function outdatedHost(pane: string): Promise<string | undefined> {
    const machine = machineOfPane(pane);
    const found = machine ? await sessionHostAdapter()?.hostSupport?.(machine) : undefined;
    return found?.state === "outdated" ? machine : undefined;
  }

  function updateGuestHost(machine: string): Promise<HostUpdate> {
    const underWay = guestHostUpdates.get(machine);
    if (underWay) return underWay;
    const started = installGuestHost(machine).finally(() => guestHostUpdates.delete(machine));
    guestHostUpdates.set(machine, started);
    return started;
  }

  async function installGuestHost(machine: string): Promise<HostUpdate> {
    const id = guestHostId(machine);
    const update = sessionHostAdapter()?.updateHost;
    const source = hostSource(__dirname);
    if (!update || !source) {
      const why = "This passe has no session host to install.";
      post({ id, state: "attention", title: `Could not update passe-session-host on ${machine}`, detail: why });
      return { ok: false, why };
    }
    post({ id, state: "running", title: `Updating passe-session-host on ${machine}` });
    const done = await update(machine, source, build ?? `unbuilt-${Date.now()}`);
    if (done.ok) post({ id, state: "success", title: `passe-session-host on ${machine} is updated`, detail: "New launches there record how far they got." });
    else post({ ...hostNotice(machine, "did not update"), title: `passe-session-host on ${machine} did not update`, detail: done.why });
    return done;
  }

  async function installUpdate() {
    if (!builtCommit(__dirname)) return post({ id: "build-unknown", state: "attention", title: "This passe has no build commit", detail: "Install a build from GitHub with bin/install-build.", error: "build-unknown" });
    if (installingBuild) return;
    if (buildOffered) return installBuild(buildOffered);
    const result = await checkBuild();
    if (result.state === "available") installBuild(result.build);
    else if (result.state === "failed") post({ id: randomUUID(), state: "attention", title: "Could not check for a passe update", detail: result.why });
    else post({ id: "build-current", state: "success", title: "passe is up to date" });
  }

  async function installBuild(build: Newer) {
    if (installingBuild) return;
    buildOffered = undefined;
    installingBuild = true;
    showUpdates();
    const id = randomUUID();
    post({ id, state: "running", title: "Installing passe", detail: build.tag });
    try {
      await startInstall(build.tag);
      post({ id, state: "success", title: "Installed passe", detail: build.tag });
    } catch (error) {
      buildOffered = build;
      post({ id, state: "attention", title: "Passe installation failed", detail: `${error} Retry with Install or Task → Install Update.` });
    } finally {
      installingBuild = false;
      showUpdates();
    }
  }

  async function checkFseventsd() {
    const watched = watchFseventsd(fseventsdPosted, await fseventsdFootprint());
    fseventsdPosted = watched.posted;
    if (watched.update) post(watched.update);
  }

  async function actOnErrors(reports: ErrorReport[]) {
    reloadModels();
    const id = randomUUID();
    const target = reports.length === 1 ? reports[0].title : `${reports.length} failures`;
    const loaded = await loadPlugins();
    syncActivityPlugins(loaded);
    const found = errorActionIn(loaded);
    if (!found.ok) return post({ id, state: "attention", title: "No error action", target, detail: found.why, error: "error-action-missing" });
    const { plugin, action } = found;
    post({ id, state: "running", title: `Starting ${action.label}`, target, detail: `Plugin ${plugin.name}…` });
    let done: Started;
    try { done = await action.run(reports, { taskHome: taskHome(), startTask: lifecycle.startTask }); }
    catch (e) { done = { ok: false, why: e instanceof Error ? e.message : String(e) }; }
    if (!done?.ok) return post({ id, state: "attention", title: `${action.label} did not start`, target, detail: done?.why ?? `plugin ${plugin.name} returned no session.`, error: "error-action-start" });
    post({ id, state: "success", title: `${action.label} started`, target, detail: tilde(done.worktree) });
    for (const report of reports) {
      if (report.item && !errorsWorked.isOpen(report.item)) post({ id: report.item, state: "attention", title: "", gone: true });
      errorsWorked.started({ error: errorOf(report), task: done.task, worktree: basename(done.worktree), at: Date.now() });
    }
    const handled = {
      reports: reports.map((report) => ({ ...report, error: errorOf(report) })),
      task: done.task,
      worktree: done.worktree,
      dir: done.dir,
      pane: done.pane,
    };
    for (const { name, activity } of activities.hooks()) {
      if (activity.onErrorHandled) runActivityHook(name, () => activity.onErrorHandled!(handled, pluginActivityApi));
    }
  }

  async function openActions(step: Step, sessionId: string, selected?: Session) {
    if (!win || quitting || !waiting()) return;
    const session = selected ?? await drawnSession(sessionId);
    const card = session ? cardOf(session, waitingSteps()) : undefined;
    if (!card || !win || quitting) return;
    if (waking) wakePending = true;
    waking = false;
    wakeSent = "";
    actionsSource = session;
    showActions((view) => view.webContents.send("actions:open", card satisfies Card, step));
  }

  function showActions(send: (view: WebContentsView) => void) {
    if (!win) return;
    closeRowMenu();
    endComposer();
    endPalette();
    if (!actionsView) actionsView = makeActionsView();
    if (!acting) {
      acting = true;
      win.contentView.addChildView(actionsView);
      layout(win);
    }
    if (!windowUp()) raise();
    const view = actionsView;
    whenLoaded(view, () => send(view));
    view.webContents.focus();
  }

  function readyRecords() {
    const occupied = occupiedParkKeys(line);
    return (line?.scheduled ?? []).filter(one => {
      if (line?.failedWakes?.some(wake => wake.key === one.key)) return false;
      if (one.readyAt === undefined || occupied.has(one.key) || wakingKeys.has(one.key)) return false;
      const current = parkedRecord(one.key);
      return current?.wake && current.parkedAt !== undefined && current.mode === "park" && current.readyAt === one.readyAt && current.sessionId === one.sessionId && current.agent === one.agent;
    });
  }

  function openWake(asked = false) {
    if (!win || quitting) return;
    const wait = waiting();
    const ready = wait ? readyOf(readyRecords(), wait.wakeDetail) : [];
    if (ready.length === 0) {
      wakePending = false;
      if (waking) endActions();
      return;
    }
    if (waking) return sendReady(ready, { asked, fresh: false });
    if (!asked && overlayUp()) {
      wakePending = true;
      return;
    }
    wakePending = false;
    waking = true;
    wakeSent = "";
    showActions(() => sendReady(ready, { asked, fresh: true }));
  }

  function sendReady(ready: Ready[], how: { asked: boolean; fresh: boolean }) {
    const text = JSON.stringify(ready);
    if (text === wakeSent && !how.asked) return;
    wakeSent = text;
    actionsView?.webContents.send("actions:ready", ready, how);
  }

  function overlayUp(): boolean {
    return paletting || acting || editing || composing || browsing || pruning || settling || rowMenuUp;
  }

  function announced(done: Result): Result {
    if (done.ok) sayActivity(done.note, false, false);
    return done;
  }

  function endActions() {
    if (!acting) return;
    acting = false;
    actionsSource = undefined;
    waking = false;
    wakeSent = "";
    if (win && actionsView) {
      try {
        win.contentView.removeChildView(actionsView);
      } catch {}
    }
    renewActionsView();
    afterOverlay();
  }

  function makeActionsView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "waiting-preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        transparent: true,
      },
    });
    view.setBackgroundColor("#00000000");
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-navigate", event => event.preventDefault());
    view.webContents.loadFile(waitingPage() ?? join(__dirname, "waiting.html"));
    view.webContents.on("did-finish-load", () => {
      if (view === actionsView) actionsReady = true;
    });
    view.webContents.on("did-fail-load", (_e, code, description) => {
      if (view !== actionsView) return;
      process.stderr.write(`passe: the session actions would not load (${code} ${description})\n`);
      endActions();
    });
    claimKeys(view);
    return view;
  }

  async function runAction(sessionId: unknown, act: unknown, offer?: unknown) {
    if (typeof sessionId !== "string" || !sessionId) return { ok: false as const, why: "no session was named." };
    const found = actionsSource;
    if (!found || found.sessionId !== sessionId || !cardOf(found, waitingSteps())?.actions.some(action => action.act === act)) {
      return { ok: false as const, why: "that action is no longer available for this session." };
    }
    let stop: StopAsk;
    if (act === "snooze" && typeof offer === "number" && Number.isFinite(offer) && offer > Date.now()) stop = { how: act, at: offer };
    else if (act === "schedule" && typeof offer === "string" && offer.trim()) stop = { how: act, condition: offer };
    else return { ok: false as const, why: act === "snooze" ? "choose a time that has not passed yet." : "write what the session should wait for." };
    const already = actingOn.get(sessionId);
    if (already) return { ok: false as const, why: `${found.worktree}: ${underway[already].toLowerCase()} is still running.` };
    endActions();
    void actAside(found, stop);
    return { ok: true as const };
  }

  async function actAside(session: Session, stop: Extract<StopAsk, { how: Step }>) {
    const act = stop.how;
    const id = randomUUID();
    const target = session.named ?? session.worktree;
    const tell = (state: ActivityUpdate["state"], title: string, detail: string) => post({ id, state, title, detail, target, error: `${act}:${session.cwd}` });
    actingOn.set(session.sessionId, act);
    tell("running", underway[act], "Starting…");
    try {
      await redrawn();
      const done = await parkRow(session.sessionId, stop, session);
      if (done && !done.ok) return tell("attention", notDone(act, done), done.why);
      const note = done && "note" in done ? done.note : undefined;
      tell(done && "awaitsNote" in done && done.awaitsNote ? "running" : "success", underway[act], note ?? "Finished.");
    } catch (e) {
      tell("attention", notDone(act), e instanceof Error ? e.message : String(e));
    } finally {
      actingOn.delete(session.sessionId);
    }
  }

  function runCommand(id: unknown): Read {
    if (typeof id !== "string") return { drawn: false, why: "no command was named." };
    const command = registry.find(one => one.id === id);
    if (!command) return { drawn: false, why: `there is no command called \`${id}\`.` };
    endPalette();
    handedOff = id === "tasks" || id === "artifacts" || id === "worktrees" ? id : null;
    void runRegistered(command);
    return { drawn: true };
  }

  function commandApi(): CommandApi {
    return {
      taskHome: taskHome(), startTask: lifecycle.startTask, post, openPalette,
      async confirm(message, detail, action) {
        const { response } = await dialog.showMessageBox({
          type: "warning", message, detail, buttons: [action, "Cancel"], defaultId: 1, cancelId: 1,
        });
        return response === 0;
      },
      paneServer: async id => paneServer(id, (await sweepLater()).sessions, refresh, bringBackAll),
    };
  }

  function rebuildCommands(): void {
    const core = availableCommands({
      "new-task": () => openComposer(),
      inbox: () => openComposer("inbox"),
      tasks: () => browse(),
      artifacts: () => browse(null, "artifacts"),
      worktrees: () => prune(),
      workflows: () => void editListing("workflow"),
      themes: () => editListing("theme"),
      "plugin-settings": () => editListing("plugin"),
      settings: () => showSettings({ kind: "passe" }),
      usage: () => browse(null, "usage"),
      "install-update": () => void installUpdate(),
    }, loadedPlugins, runner, composer, id => void runHarnessUpdate(id));
    const built = registryOf(core, commandSourcesIn(loadedPlugins), commandApi);
    registry = built.commands;
    registryProblems = built.problems;
    const said = registryProblems.join("\n");
    if (said && said !== registrySaid) for (const problem of registryProblems) process.stderr.write(`passe: ${problem}\n`);
    registrySaid = said;
    createMenu(registry, command => void runRegistered(command));
  }

  async function runRegistered(command: RegisteredCommand): Promise<void> {
    let done: unknown;
    try { done = await command.run(); }
    catch (e) { done = { ok: false, why: e instanceof Error ? e.message : String(e) }; }
    if (command.from === "passe" || !done || typeof done !== "object") return;
    const result = done as Partial<CommandResult> & { why?: unknown; note?: unknown };
    const id = `command:${command.from}:${command.id}`;
    if (result.ok === false) post({ id, state: "attention", title: `${command.name} failed`, detail: typeof result.why === "string" ? result.why : "the command gave no reason.", error: id });
    else if (result.ok === true && typeof result.note === "string" && result.note) post({ id, state: "success", title: command.name, detail: result.note });
  }

  function backToPalette(): boolean {
    if (!handedOff) return false;
    handedOff = null;
    openPalette();
    return true;
  }

  function browse(task: string | null = null, mode: "tasks" | "artifacts" | "usage" = "tasks") {
    if (!win || quitting) return;
    readRequest++;
    endWorkflows();
    closeRowMenu();
    endComposer();
    endPrune();
    reloadModels();
    if (!booksView) booksView = makeBooksView();
    if (!browsing) {
      browsing = true;
      win.contentView.addChildView(booksView);
      layout(win);
    }
    if (!windowUp()) raise();
    browsingTask = task;
    books = null;
    startTaskReads();
    historyRequest++;
    const request = ++booksRequest;
    browsingDirect = !!task;
    whenLoaded(booksView, () => {
      if (browsing && request === booksRequest) booksView?.webContents.send("logs:open", { task, mode, catalog: catalog() });
    });
    booksView.webContents.focus();
  }

  function endBrowse(back = false) {
    if (!browsing) return;
    readRequest++;
    browsing = false;
    browsingTask = null;
    books = null;
    booksRequest++;
    historyRequest++;
    browsingDirect = false;
    booksView?.webContents.send("logs:closed");
    if (win && booksView) {
      try {
        win.contentView.removeChildView(booksView);
      } catch {}
    }
    if (back && backToPalette()) return;
    afterOverlay();
  }

  function makeBooksView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        transparent: true,
      },
    });
    view.setBackgroundColor("#00000000");
    view.webContents.loadFile(join(__dirname, "logs.html"));
    view.webContents.on("did-finish-load", () => {
      booksReady = true;
    });

    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the logs card would not load (${code} ${description})\n`);
      endBrowse();
    });
    claimKeys(view);
    return view;
  }

  function prune() {
    if (!win || quitting) return;
    endWorkflows();
    closeRowMenu();
    endComposer();
    endBrowse();
    if (!treesView) treesView = makeTreesView();
    if (!pruning) {
      pruning = true;
      win.contentView.addChildView(treesView);
      layout(win);
    }
    if (!windowUp()) raise();
    whenLoaded(treesView, () => treesView?.webContents.send("worktrees:open"));
    treesView.webContents.focus();
  }

  function endPrune(back = false) {
    if (!pruning) return;
    pruning = false;
    if (win && treesView) {
      try {
        win.contentView.removeChildView(treesView);
      } catch {}
    }
    if (back && backToPalette()) return;
    afterOverlay();
  }

  function makeTreesView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        transparent: true,
      },
    });
    view.setBackgroundColor("#00000000");
    view.webContents.loadFile(join(__dirname, "worktrees.html"));
    view.webContents.on("did-finish-load", () => {
      treesReady = true;
    });
    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the worktrees card would not load (${code} ${description})\n`);
      endPrune();
    });
    claimKeys(view);
    return view;
  }

  async function listTrees(): Promise<Tree[]> {
    treeList = await worktrees((line ?? await sweepLater()).sessions);
    return treeList;
  }

  async function landedTrees(): Promise<Tree[]> {
    const marked = new Map((await confirmLanded(treeList ?? [])).map((t) => [t.path, t] as const));
    treeList = (treeList ?? []).map((t) => {
      const mark = marked.get(t.path);
      return mark && mark.head === t.head && mark.landed !== t.landed ? mark : t;
    });
    return treeList;
  }

  async function backgroundCleanup<T extends Pruned>(path: unknown, said: Said, work: (report: Said) => Promise<T>): Promise<T | Torn> {
    const target = typeof path === "string" ? path.split("/").filter(Boolean).slice(-2).join(" / ") : "Worktree";
    const id = randomUUID();
    const tell = (state: ActivityUpdate["state"], title: string, detail: string) =>
      post({ id, state, title, detail, target, error: `worktree-cleanup:${typeof path === "string" ? path : ""}` });
    tell("running", "Cleaning up worktree", "Starting…");
    try {
      const done = await work(step => {
        said(step);
        tell("running", "Cleaning up worktree", step);
      });
      if ("changed" in done) tell("attention", "Worktree kept", "Changed since confirmation. Reopen Worktrees to review it. Nothing was removed.");
      else if (!done.ok) tell("attention", "Cleanup needs attention", done.why);
      else tell(done.note ? "attention" : "success", "Worktree removed", done.note ?? "The worktree is gone.");
      return done;
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      tell("attention", "Cleanup failed", why);
      return { ok: false, why };
    }
  }

  async function finishTree(path: unknown, said: Said): Promise<Torn> {
    if (typeof path !== "string" || !path) return { ok: false, why: "no worktree was named." };
    const was = treeList?.find((t) => t.path === path);
    if (!was) return { ok: false, why: "it is not in the list any more." };
    try {
      requireWorktree(path);
    } catch (e) {
      return { ok: false, why: e instanceof Error ? e.message : String(e) };
    }
    said("checking it is still finished");
    const now = await treeAt(path, (await sweepLater()).sessions);
    if (!now) return { ok: false, why: "it is not there any more." };
    if (moved(was, now) || !now.finished) {
      treeList = treeList?.map((t) => (t.path === path ? now : t)) ?? null;
      return { ok: false, why: "it changed since the list was read." };
    }
    const done = await removeTree(path, undefined, false, false, true, said);
    if (!done.ok) process.stderr.write(`passe: ${path} was not torn down: ${done.why}\n`);
    else treeList = treeList?.filter((t) => t.path !== path) ?? null;
    refresh();
    return done;
  }

  async function pruneTree(path: unknown, said: Said): Promise<Pruned> {
    if (typeof path !== "string" || !path) return { ok: false, why: "no worktree was named." };
    const was = treeList?.find((t) => t.path === path);
    if (!was) return { ok: false, why: "that worktree is not in the list any more." };
    try {
      requireWorktree(path);
    } catch (e) {
      return { ok: false, why: e instanceof Error ? e.message : String(e) };
    }
    said("reading the worktree");
    const seen = await sweepLater();
    const now = await treeAt(path, seen.sessions);
    if (!now) return { ok: false, why: `${path} is not there any more.` };
    if (moved(was, now)) {
      treeList = treeList?.map((t) => (t.path === path ? now : t)) ?? null;
      return { changed: now };
    }
    const session = now.session
      ? seen.sessions.find((s) => s.sessionId === now.session)
      : undefined;
    const done = await removeTree(path, session, true, false, now.landed === "history" || now.landed === "github", said);
    if (!done.ok) process.stderr.write(`passe: ${path} was not torn down: ${done.why}\n`);
    else treeList = treeList?.filter((t) => t.path !== path) ?? null;
    refresh();
    return done;
  }

  function backToTasks() {
    if (browsingDirect) return endBrowse();
    historyRequest++;
    browsingTask = null;
    booksView?.webContents.send("tasks:back");
  }

  function openTask(id: string | undefined): Result {
    if (!id) return { ok: false, why: "no task log belongs to this session." };
    browse(id);
    return { ok: true, note: "" };
  }

  function openParkedTask(key: unknown): Result {
    const record = typeof key === "string" && key ? parkedRecord(key) : undefined;
    if (!record) return { ok: false, why: "that session is not parked any more." };
    return openTask(parkedTaskId(record));
  }

  async function openParkedLog(key: unknown): Promise<Result> {
    const record = typeof key === "string" && key ? parkedRecord(key) : undefined;
    if (!record) return { ok: false, why: "that session is not parked any more." };
    const id = parkedTaskId(record);
    const path = id ? firstLogPage(id) : undefined;
    if (!id || !path) return { ok: false, why: `${record.worktree} has no log with pages.` };
    const raised = await openPage({ source: path, log: { id }, cwd: existsSync(record.cwd) ? record.cwd : undefined });
    return raised.drawn ? { ok: true, note: "" } : { ok: false, why: raised.why };
  }

  function parkedTaskId(record: { cwd: string; log?: string }): string | undefined {
    return (record.log ? logId(record.log) : null) ?? taskIdFor(record);
  }

  async function requestTextFor(): Promise<Record<string, string>> {
    if (!browsing || !books || !taskReads) throw new Error("The task browser is closed.");
    return taskReads.read({ kind: "requests", ids: books.map(book => book.id) });
  }

  async function loadHistoryFor(id: unknown): Promise<(TaskHistory & { log: Log }) | null> {
    const reader = taskReads;
    if (!browsing || !reader || !validLogId(id) ||
        !(books?.some(book => book.id === id) || browsingDirect && browsingTask === id)) return null;
    const request = ++historyRequest;
    browsingTask = id;
    let book = books?.find(book => book.id === id);
    if (!book) {
      const listing = await reader.read({ kind: "list", owners: line ? owners(line) : [], only: id });
      if (!browsing || request !== historyRequest) return null;
      reportArchiveWarnings(listing.warnings);
      [book] = listing.books;
      if (!book) throw new Error("This task's log is missing or has no pages. Its saved Done entry has not been removed.");
      books = [book];
    }
    const found = await reader.read({ kind: "detail", task: id, sessions: line?.sessions ?? [] });
    if (!browsing || request !== historyRequest) return null;
    drawnHistory = found;
    return { ...found, log: book };
  }

  async function browsedConversation(agent: unknown, sessionId: unknown) {
    const history = browsingTask ? await historyFor(browsingTask) : null;
    return history?.sessions.find(one => one.agent === agent && one.sessionId === sessionId);
  }

  async function historyFor(id: unknown): Promise<TaskHistory | null> {
    const reader = taskReads;
    if (!browsing || !reader || typeof id !== "string" || !books?.some(book => book.id === id)) return null;
    if (drawnHistory?.id === id) return drawnHistory;
    const request = historyRequest;
    const history = await reader.read({ kind: "detail", task: id, sessions: line?.sessions ?? [] });
    return browsing && request === historyRequest ? history : null;
  }

  async function historyNow(drawn: TaskHistory): Promise<TaskHistory> {
    return await taskReads?.read({ kind: "detail", task: drawn.id, sessions: line?.sessions ?? [] }) ?? drawn;
  }

  function reportArchiveWarnings(warnings: string[]) {
    const id = "task-archive-status";
    if (warnings.length) post({ id, state: "attention", title: "Task archive status is incomplete", detail: warnings.sort().join("\n") });
    else post({ id, state: "attention", title: "", gone: true });
  }

  async function listLogs(refresh: boolean): Promise<Log[]> {
    const reader = taskReads;
    if (!browsing || !reader) throw new Error("The task browser is closed.");
    const request = ++booksRequest;
    const found = await reader.read({ kind: "list", owners: line ? owners(line) : [], refresh });
    if (!browsing || request !== booksRequest) throw new Error("The task list changed.");
    reportArchiveWarnings(found.warnings);
    books = found.books;
    return found.books;
  }


  async function drawRound(one: PastRequest): Promise<Read> {
    if (linkedEditor.active()) return { drawn: false, why: "Return from Neovim before opening another document." };
    if (!win || quitting) return { drawn: false, why: "there is no window to draw it in." };
    const request = ++readRequest;
    return drawServed(await serveRound(one), request, one);
  }

  async function openArtifact(path: string, task: string): Promise<Read> {
    if (opensInChrome(path)) {
      readRequest++;
      return openInChrome(path);
    }
    const book = markdownFile(path) ? books?.find(b => b.id === task) : undefined;
    return openPage({ source: path, cwd: book && !book.gone ? book.cwd : undefined });
  }

  async function openPage(page: PreviewPage, request = ++readRequest): Promise<Read> {
    if (linkedEditor.active()) return { drawn: false, why: "Return from Neovim before opening another document." };
    if (!win || quitting) return { drawn: false, why: "there is no window to draw it in." };
    if (request !== readRequest) return { drawn: false, why: "The document is no longer selected." };
    if (!existsSync(page.source)) return { drawn: false, why: `${tilde(page.source)} is gone.` };
    endRead();
    readingPage = page;
    readingUrl = pathToFileURL(join(__dirname, "reader.html")).href;
    readOnTop = true;
    readView = makeReadView(readingUrl, "reader-preload.cjs");
    win.contentView.addChildView(readView);
    layout(win);
    keepKeys();
    return { drawn: true };
  }

  function readerPage(sender: WebContents): { markdown: string; base: string } | { why: string } {
    const page = readingPage;
    if (!page || readView?.webContents !== sender) return { why: "This page is no longer open." };
    try {
      return { markdown: markdownFile(page.source) ? readFileSync(page.source, "utf8") : artifactPage(page.source), base: statSync(page.source).isDirectory() ? page.source : dirname(page.source) };
    } catch (e) {
      return { why: `${tilde(page.source)} could not be read: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  function openInChrome(path: string): Promise<Read> {
    return new Promise(done => {
      const child = spawn("/usr/bin/open", ["-a", "Google Chrome", path], { stdio: ["ignore", "ignore", "pipe"] });
      let said = "";
      child.stderr!.on("data", chunk => { said += chunk; });
      child.on("error", e => done({ drawn: false, why: `Chrome could not be asked to open ${tilde(path)}: ${e.message}` }));
      child.on("close", code => done(code === 0 ? { drawn: true } : { drawn: false, why: `Chrome could not open ${tilde(path)}: ${said.trim() || `open exited ${code}`}` }));
    });
  }

  function drawServed(served: Served, request: number, one: PastRequest): Read {
    if ("why" in served) return { drawn: false, why: served.why };
    if (request !== readRequest || !win || quitting || linkedEditor.active()) {
      stopReader(served.child);
      return { drawn: false, why: "The document is no longer selected." };
    }
    endRead();
    readerChild = served.child;
    readingRound = one;
    readingUrl = served.url;
    readOnTop = true;
    readView = makeReadView(served.url);
    win.contentView.addChildView(readView);
    layout(win);
    keepKeys();
    return { drawn: true };
  }

  function makeReadView(url: string, preload = "document-preload.cjs"): WebContentsView {
    const view = new WebContentsView({
      webPreferences: { preload: join(__dirname, preload), contextIsolation: true, nodeIntegration: false },
    });
    view.webContents.on("focus", () => { terminal.leave(); leaveLine(); });
    view.webContents.on("destroyed", () => {
      if (!quitting && readView === view) endRead();
    });
    view.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || input.key !== "Escape") return;
      if (rowMenuUp || readView !== view) return;
      event.preventDefault();
      endRead();
    });
    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the round would not load ${url} (${code} ${description})\n`);
      if (readView === view) endRead();
    });
    claimKeys(view);
    void view.webContents.loadURL(url);
    return view;
  }

  function endRead() {
    if (linkedEditor.active() && !quitting) return;
    readRequest++;
    const view = readView;
    const child = readerChild;
    if (!view && !child) return;
    readView = null;
    readingRound = null;
    readingUrl = null;
    readerChild = null;
    if (child) stopReader(child);
    readingPage = null;
    if (view) {
      if (win && !win.isDestroyed()) {
        try {
          win.contentView.removeChildView(view);
        } catch {}
      }
      if (view.webContents && !view.webContents.isDestroyed()) view.webContents.close();
    }
    if (quitting || !win || win.isDestroyed()) return;
    layout(win);
    keepKeys();
  }

  function whenLoaded(view: WebContentsView, then: () => void) {
    if (!view.webContents.isLoading()) return then();
    view.webContents.once("did-finish-load", then);
  }

  function raiseOverlay() {
    const over = paletting
      ? paletteView
      : acting
      ? actionsView
      : editing
        ? workflowView
        : composing
          ? composerView
          : browsing
                ? booksView
                : pruning
                  ? treesView
                  : null;
    if (!win || (!over && !readView && !settling)) return;
    const settings = settling ? settingsView : null;
    for (const view of readOnTop ? [settings, readView, linkedEditor.view(), over] : [readView, settings, linkedEditor.view(), over]) {
      if (!view) continue;
      try {
        win.contentView.removeChildView(view);
        win.contentView.addChildView(view);
      } catch {}
    }
    layout(win);
    keepKeys();
  }

  function afterOverlay() {
    if (win) layout(win);
    keepKeys();
  }

  function keepKeys() {
    if (paletting) paletteView?.webContents.focus();
    else if (acting) actionsView?.webContents.focus();
    else if (editing) workflowView?.webContents.focus();
    else if (composing) composerView?.webContents.focus();
    else if (browsing) booksView?.webContents.focus();
    else if (pruning) treesView?.webContents.focus();
    else if (settling && !(readView && readOnTop)) settingsView?.webContents.focus();
    else if (rowMenuUp || lineKeyed) lineView?.webContents.focus();
    else if (linkedEditor.focus()) return;
    else if (readView) readView.webContents.focus();
    else if (askCardFor && shownFace?.prompt) askCardView?.webContents.focus();
    else if (!terminal.focus()) docView?.webContents.focus();
  }


  function logOnScreen(): boolean {
    return !!readingPage?.log && !linkedEditor.active() && !paletting && !acting && !composing && !editing && !browsing && !pruning && !(settling && !readOnTop);
  }

  async function openLog(sessionId: string) {
    const request = ++readRequest;
    try {
      const session = await drawnSession(sessionId);
      if (quitting || request !== readRequest || !session) return;
      const id = logId(sessionLog(session));
      const path = id && firstLogPage(id);
      if (!id || !path) {
        process.stderr.write(`passe: ${session.worktree}'s log lists no pages.\n`);
        return;
      }
      const raised = await openPage({ source: path, cwd: session.cwd, log: { id, owner: sessionId } }, request);
      if (!raised.drawn && request === readRequest) process.stderr.write(`passe: ${raised.why}\n`);
    } catch (e) {
      if (request === readRequest && !quitting) process.stderr.write(`passe: ${e instanceof Error ? e.message : String(e)}\n`);
    }
  }

  async function showLogAt(id: unknown): Promise<Read> {
    if (typeof id !== "string" || !id) return { drawn: false, why: "no log was named." };
    const one = books?.find((b) => b.id === id);
    if (!one) return { drawn: false, why: "that log is not in the list any more." };
    const entry = firstLogPage(id);
    if (!entry) return { drawn: false, why: "that log lists no pages any more." };
    const result = await openPage({ source: entry, cwd: one.cwd && existsSync(one.cwd) ? one.cwd : undefined, log: { id, owner: one.session } });
    if (result.drawn) endBrowse();
    return result;
  }

  async function showLogPage(path: unknown): Promise<Read> {
    if (!readingPage?.log) return { drawn: false, why: "no log is open to turn a page of." };
    if (typeof path !== "string" || !logPagesOf(readingPage.log.id).some(c => c.path === path)) {
      return { drawn: false, why: "that page is not in the summary any more." };
    }
    return openPage({ source: path, cwd: readingPage.cwd, log: readingPage.log });
  }

  function shelve() {
    const page = logOnScreen() ? readingPage : null;
    const path = page?.source ?? null;
    const id = page?.log?.id;
    const mark = id ? `${path}\u0000${logWrittenAt(summaryOf(id))}` : "";
    if (mark === shelfMark) return;
    shelfMark = mark;
    shelved = path;
    paintLogPages();
  }

  function paintLogPages() {
    const view = logPagesView;
    if (!view || view.webContents.isDestroyed()) return;
    const id = shelved ? readingPage?.log?.id : null;
    const page = {
      title: id ? (logTitle(id) ?? id) : null,
      at: shelved,
      logPages: id ? logPagesOf(id).map((c) => ({ title: c.title, depth: c.depth, path: c.path })) : [],
    };
    whenLoaded(view, () => {
      if (!view.webContents.isDestroyed()) view.webContents.send("logPages:set", page);
    });
  }

  function transcriptEnd(session: Session): { transcript: string | undefined; from: number } {
    let transcript: string | undefined;
    try {
      transcript = transcriptOf(session);
    } catch {}
    return { transcript, from: transcript ? sizeOf(transcript) : 0 };
  }

  function noPane(session: Session): Sent {
    return { ok: false, why: `${session.worktree} has no pane to send to.` };
  }

  function sendFromClick(session: Session, text: string): Promise<Sent> {
    return deliverLater(session, text, "a message from passe");
  }

  function sendFromClickWatching(unconfirmed: (received: Promise<boolean>) => void): SendLater {
    return (session, text) => deliverLater(session, text, "a message from passe", unconfirmed);
  }

  async function deliverLater(session: Session, text: string, what: string, unconfirmed?: (received: Promise<boolean>) => void): Promise<Sent> {
    if (!session.address) return noPane(session);
    const { transcript, from } = transcriptEnd(session);
    const sent = await pasteLater(session.address, text);
    if (sent.ok) void confirmReceipt(session, transcript, from, text, what);
    else if (sent.uncertain && unconfirmed) unconfirmed(receipt({ file: transcript ?? (() => transcriptEnd(rowNow(freshLine()?.sessions, session) ?? session).transcript), from, text }, busyOf(session)));
    return sent;
  }

  function busyOf(session: Session): () => boolean {
    return () => {
      const row = rowNow(freshLine()?.sessions, session);
      return row?.status === "starting" || stillWorking(row);
    };
  }

  async function confirmReceipt(session: Session, known: string | undefined, from: number, text: string, what: string) {
    let transcript = known;
    const find = () => transcript ??= transcriptEnd(rowNow(freshLine()?.sessions, session) ?? session).transcript;
    if (await receipt({ file: find, from, text }, busyOf(session))) return;
    const ending = text === archiveMessage(false) || text === archiveMessage(true);
    const sessions = freshLine()?.sessions;
    if (leftTheLine(sessions, rowNow(sessions, session)?.sessionId ?? session.sessionId, ending)) return;
    process.stderr.write(
      `passe: no receipt from ${session.worktree} (pid ${session.pid}) for ${what}; transcript ${transcript ?? "none"} from byte ${from}; first line: ${text.split("\n")[0]}\n`,
    );
    post({
      id: randomUUID(),
      state: "attention",
      title: `${session.worktree} did not show ${what}`,
      detail: transcript
        ? `Passe pasted it into the session, but it is not in the transcript. Go to the session to see whether it is waiting in the input box.\n\n${text}`
        : `Passe pasted it into the session, but found no transcript to check it against.\n\n${text}`,
      target: session.worktree,
      ...(session.address ? { pane: session.address } : {}),
    });
  }

  function savedConfig(target: Target): string | null {
    if (target.kind === "workflow") {
      const read = workflowFiles().read(target.name, flows);
      return "text" in read ? read.text : null;
    }
    try {
      return readFileSync(configFile(target), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      if (target.kind === "theme") return null;
      if (target.kind === "plugin") return JSON.stringify(bundledSettings.find((owner) => owner.name === target.name)?.defaults ?? {}, null, 2) + "\n";
      return JSON.stringify(defaultConfig, null, 2) + "\n";
    }
  }

  async function openSettings(target: Target, problems?: Problem[], body?: string): Promise<Read> {
    if (!win || quitting) return { drawn: false, why: "the window is closing." };
    if (fromScript(target)) return { drawn: false, why: "Edit these settings in init.ts." };
    if (target.kind === "workflow" && !runner) return { drawn: false, why: noWorkflows };
    let text: string;
    try {
      text = body ?? savedConfig(target) ?? "";
    } catch (e) {
      return { drawn: false, why: `${tilde(configFile(target))} could not be read: ${e instanceof Error ? e.message : String(e)}` };
    }
    const file: SettingsFile = {
      key: keyOf(target),
      title: titleOf(target),
      path: tilde(configFile(target, target.kind === "workflow" ? workflowFiles().path(target.name, flows) || undefined : undefined)),
      lang: langOf(target),
      ...(target.kind === "workflow" ? { name: target.name } : {}),
      actions: target.kind === "workflow" ? [{ id: "rename", label: "Rename" }, { id: "history", label: "History" }] : [],
      says: target.kind === "workflow" ? workflowFiles().says : settingsSays[target.kind],
      body: text,
      ...(problems?.length ? { problems } : {}),
      ...hintsFor(target),
    };
    const found = settingsEditorIn(await loadPlugins());
    if (!found.ok) return noSettingsEditor(found.why);
    const dir = found.plugin.dir;
    const api: SettingsEditorApi = {
      save: (key, saved) => saveSettings(key, saved),
      check: (key, body) => lintSettings(key, body),
      act: async (key, action, input) => actOnSettings(key, action, input),
      page: (page) => surfaces.page(dir, page),
      terminal: (command, args, options) => surfaces.terminal(command, args, options),
    };
    try {
      await found.editor.open(file, api);
    } catch (e) {
      return noSettingsEditor(`plugin ${found.plugin.name} could not open ${file.title}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return { drawn: true };
  }

  function hintsFor(target: Target): { hints?: SettingsHint[] } {
    if (target.kind !== "workflow") return {};
    const hints = workflowFiles().hints?.(flows);
    return hints?.length ? { hints } : {};
  }

  async function lintSettings(key: unknown, text: unknown): Promise<Problem[]> {
    const target = targetOf(key);
    if (!target || typeof text !== "string" || fromScript(target)) return [];
    if (target.kind === "passe") return passConfigProblems(text);
    if (target.kind === "theme") return themeProblems(text);
    if (target.kind === "workflow") return runner ? workflowFiles().lint?.(text, flows) ?? [] : [];
    const owner = (await editable()).find((plugin) => plugin.name === target.name);
    return owner ? (await settingsProblems(text, owner)).map((said) => ({ text: said })) : [];
  }

  function workflowFiles(): WorkflowSettings {
    if (!runner) throw new Error(noWorkflows);
    return runner.workflows.settings;
  }

  function noSettingsEditor(why: string): Read {
    post({ id: "settings-editor", state: "attention", title: "The settings editor did not open", detail: why });
    return { drawn: false, why };
  }

  function showSettings(target: Target) {
    void openSettings(target).then((r) => {
      if (!r.drawn) process.stderr.write(`passe: the settings could not be opened: ${r.why}\n`);
    });
  }

  function showSurface(view: WebContentsView) {
    if (!win || quitting) return;
    const at = shownSurfaces.indexOf(view);
    if (at >= 0) shownSurfaces.splice(at, 1);
    shownSurfaces.push(view);
    if (settingsView !== view) {
      if (settling && settingsView) {
        try {
          win.contentView.removeChildView(settingsView);
        } catch {}
      }
      settling = false;
      settingsView = view;
      settingsReady = !view.webContents.isLoading();
      view.webContents.once("did-finish-load", () => {
        if (settingsView === view) settingsReady = true;
      });
    }
    readOnTop = false;
    closeRowMenu();
    endPalette();
    endActions();
    endWorkflows();
    endBrowse();
    endPrune();
    if (!settling) {
      settling = true;
      win.contentView.addChildView(view);
    }
    if (!windowUp()) raise();
    raiseOverlay();
  }

  function hideSurface(view: WebContentsView) {
    const at = shownSurfaces.indexOf(view);
    if (at >= 0) shownSurfaces.splice(at, 1);
    if (view !== settingsView) return;
    endSettings();
    settingsView = null;
    settingsReady = false;
    const under = shownSurfaces.at(-1);
    if (under) showSurface(under);
  }

  function endSettings() {
    if (!settling) return;
    settling = false;
    if (win && settingsView) {
      try {
        win.contentView.removeChildView(settingsView);
      } catch {}
    }
    afterOverlay();
  }

  async function saveSettings(key: unknown, text: unknown): Promise<{ ok: true; unchanged?: boolean } | { ok: false; problems: Problem[] }> {
    const target = targetOf(key);
    if (!target || typeof text !== "string") return { ok: false, problems: [{ text: "Passe does not know this file." }] };
    if (target.kind === "workflow" && !runner) return { ok: false, problems: [{ text: noWorkflows }] };
    if (fromScript(target)) return { ok: false, problems: [{ text: "Edit these settings in init.ts." }] };
    let saved: string | null;
    try {
      saved = savedConfig(target);
    } catch (e) {
      return { ok: false, problems: [{ text: `${tilde(configFile(target))} could not be read: ${e instanceof Error ? e.message : String(e)}` }] };
    }
    if (saved !== null && text.trimEnd() === saved.trimEnd()) return { ok: true, unchanged: true };
    const problems = await checkConfig(target, text, saved);
    if (problems.length) return { ok: false, problems };
    const kept = keepConfig(target, text);
    if (!kept.ok) return { ok: false, problems: [{ text: kept.why }] };
    return { ok: true };
  }

  function actOnSettings(key: unknown, action: unknown, input: unknown): unknown {
    if (action === "rename") return renameSettings(key, input);
    if (action === "revisions") return workflowFiles().revisions(historyName(key), flows);
    if (action === "revision") return workflowFiles().revision(historyName(key), input, flows);
    throw new Error(`Passe has no settings action called ${String(action)}.`);
  }

  function renameSettings(key: unknown, to: unknown): { ok: true; key: string; title: string; path: string; name: string } | { ok: false; why: string } {
    const target = targetOf(key);
    if (target?.kind !== "workflow" || typeof to !== "string") return { ok: false, why: "Passe does not know this file." };
    const renamed = { kind: "workflow" as const, name: to.trim() };
    const moved = workflowFiles().rename(target.name, renamed.name, flows);
    if (!moved.ok) return moved;
    return { ok: true, key: keyOf(renamed), title: titleOf(renamed), path: tilde(moved.file), name: renamed.name };
  }

  function historyName(key: unknown): string {
    const target = targetOf(key);
    if (target?.kind !== "workflow") throw new Error("Only a workflow has a history.");
    return target.name;
  }

  function checkConfig(target: Target, body: string, saved: string | null) {
    const probe = probeWith(toolEnv());
    if (target.kind === "passe") return Promise.resolve(passConfigProblems(body));
    if (target.kind === "theme") return Promise.resolve(themeProblems(body));
    if (target.kind === "plugin") return pluginProblems(target.name, body, probe);
    return workflowFiles().check(body, saved, flows);
  }

  async function pluginProblems(name: string, body: string, probe: Probe): Promise<Problem[]> {
    const owner = (await editable()).find((plugin) => plugin.name === name);
    if (!owner) return [{ text: `Plugin ${name} has no settings.schema.json, so passe cannot check its settings.` }];
    const shaped = (await settingsProblems(body, owner)).map((text) => ({ text }));
    if (!shaped.length && pricesPlugin() === name) shaped.push(...pricesProblems(body));
    if (shaped.length || !(harnessOwning(name) || namedPicksPlugin() === name)) return shaped;
    return catalogProblems({ plugin: name, settings: body }, probe);
  }

  function catalogProblems(edit: CatalogEdit, probe: Probe): Promise<Problem[]> {
    const edited = editedCatalog(edit);
    if ("why" in edited) return Promise.resolve([{ text: edited.why }]);
    return checkModels(edited.text, edited.saved, probe);
  }

  function keepConfig(target: Target, body: string): { ok: true } | { ok: false; why: string } {
    if (target.kind === "workflow") return workflowFiles().save(target.name, body, flows);
    try {
      if (target.kind === "plugin") mkdirSync(dirname(configFile(target)), { recursive: true });
      atomic(configFile(target), body.endsWith("\n") ? body : body + "\n");
      if (target.kind === "plugin" && (harnessOwning(target.name) || namedPicksPlugin() === target.name)) {
        reloadModels();
        limits.modelsChanged();
      }
      if (target.kind === "passe" || target.kind === "theme") useTheme();
      return { ok: true };
    } catch (e) {
      return { ok: false, why: `${tilde(configFile(target))} could not be written: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  function makeComposerView(page: string): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        transparent: true,
      },
    });
    view.setBackgroundColor("#00000000");
    composerPage = page;
    composerOutdated = false;
    composerReady = false;
    view.webContents.loadFile(page);
    view.webContents.on("did-finish-load", () => {
      composerReady = true;
    });
    view.webContents.on("before-input-event", (event, input) => {
      if (composerMode === "task") return;
      const cancels = composerCancels(input);
      if (!composerDirty && input.type === "keyDown" && cancels) {
        event.preventDefault();
        if (!input.isAutoRepeat) endComposer();
        return;
      }
      switch (dismissOf(input, warned, cancels)) {
        case "arm":
          event.preventDefault();
          return warn(true);
        case "close":
          event.preventDefault();
          return endComposer();
        case "hold":
          return event.preventDefault();
        case "reset":
          return warn(false);
      }
    });
    view.webContents.on("did-fail-load", (_e, code, description) => {
      process.stderr.write(`passe: the overlay would not load (${code} ${description})\n`);
      endComposer();
    });
    claimKeys(view);
    return view;
  }

  function claimKeys(view: WebContentsView) {
    view.webContents.on("before-mouse-event", (_event, mouse) => {
      if (mouse.type !== "mouseDown" || view === lineView) return;
      movedByHandAt = Date.now();
      keyLine(false);
    });
    view.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && (input.meta || input.control)) movedByHandAt = Date.now();
      if (input.type !== "keyDown") return;
      if (linkedEditor.owns(view)) {
        if (input.alt) return;
        if ((input.meta || (process.platform !== "darwin" && input.control)) && input.key.toLowerCase() === "w") {
          event.preventDefault();
          void linkedEditor.back();
        }
        return;
      }
      const terminalAction = terminalKey(input, terminal.owns(view));
      if (terminalAction === "swap") {
        event.preventDefault();
        if (!composing && !browsing && !pruning && !paletting && !acting && !settling && !editing && !linkedEditor.active()) terminal.swap(view);
        return;
      }
      if (terminalAction === "close") {
        event.preventDefault();
        terminal.close(view);
        return;
      }
      const keyedOverCard = view === lineView && lineKeyed && !readView && !linkedEditor.active();
      const askButton = askCardFor && !rowMenuUp && (view === docView || view === askCardView || keyedOverCard) ? askKey((shownFace ?? askCardFor.face()).buttons, input) : undefined;
      if (askButton === "hold") return event.preventDefault();
      if (askButton) {
        event.preventDefault();
        return void pressAskCard(askButton);
      }
      const logShortcut = closesLog(input);
      if (logShortcut && logOnScreen()) {
        event.preventDefault();
        return endRead();
      }
      const command = commandOfChord(registry, input, process.platform === "darwin");
      if (command) {
        event.preventDefault();
        void runRegistered(command);
        return;
      }
      if (input.alt || logShortcut) return;
      if (input.key === "Escape") {
        if (!rowMenuUp || composing || view === lineView) return;
        event.preventDefault();
        return closeRowMenu();
      }
      if (!overlayUp() && matchesLineNavChord(input)) {
        event.preventDefault();
        keyLine(true);
        keepKeys();
      }
    });
  }

  function show(url: string, task?: string, queuedAt = Date.now()) {
    const dry = showingEmpty;
    showing = url;
    docAsked = { at: Date.now(), queuedAt, url };
    showingTask = task ?? null;
    showingEmpty = false;
    docReady = false;
    if (!win || !docView) return;
    void docView.webContents.loadURL(url);
    layout(win);
    if (windowUp() && !dry) keepKeys();
    else {
      if (dry) process.stderr.write("passe: the queue had run dry — coming forward with the first document back.\n");
      surface();
    }
    refresh();
  }

  function windowUp(): boolean {
    if (!win) return false;
    return dark ? up : win.isVisible() && !win.isMinimized();
  }

  function raise() {
    if (!win) return;
    everShown = true;
    up = true;
    if (dark) return;
    win.showInactive();
  }

  function takeFront() {
    if (!win) return;
    everShown = true;
    up = true;
    if (dark) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    app.focus({ steal: true });
  }

  function putAway() {
    up = false;
    win?.hide();
  }

  function surface() {
    if (!win) return;
    surfaced++;
    if (rehearsing() && !passEnv("STEAL")) {
      raise();
      keepKeys();
      return;
    }
    takeFront();
    keepKeys();
  }


  function park(w: BaseWindow | null) {
    w?.hide();
  }

  function unpark(w: BaseWindow | null) {
    if (!w || !win || w.isVisible()) return;
    w.setParentWindow(null);
    w.showInactive();
    w.moveAbove(win.getMediaSourceId());
    w.setParentWindow(win);
  }




  async function sweepAsync(): Promise<Line> {
    return withRunner(runner, await scanAsync(showing), undefined, flows);
  }

  async function sweepLater(): Promise<Line> {
    if (await lineReads.request(true)) {
      const seen = freshLine();
      if (seen) return seen;
    }
    return sweepAsync();
  }

  async function beat() {
    if (quitting) return;
    void refreshTrackerPlugins();
    if (readProblem || line && Date.now() - line.scannedAt > readOldMs) push();
    if (beating) return;
    beating = true;
    let seen: Line | undefined;
    try {
      if (!await lineReads.request()) return;
      seen = freshLine();
      if (!seen) return;
      refreshTickets(prCwds(seen));
      if (trackerPluginsStamp !== undefined) void repr(prCwds(seen));
    } finally {
      beating = false;
    }
    if (checkingWorkflows) return;
    checkingWorkflows = true;
    try {
      const results = await tickWorkflows(seen.sessions, undefined, () => freshLine() === seen, lineReading!.inventory.workflows, lineReading!.startedAt, lifecycle.transitions);
      for (const result of results) {
        if (result.stuck) {
          const lock = `${result.stuck.round}@${result.stuck.since}`;
          if (stuckLocksPosted.has(lock)) continue;
          stuckLocksPosted.add(lock);
          post({ id: `failed:${result.stuck.round}`, state: "attention", title: "A workflow lock is stuck", target: tilde(result.stuck.round), detail: result.ok ? result.note : result.why, error: `workflow-lock:${result.stuck.round}` });
        }
        process.stderr.write(`passe: ${result.ok ? result.note : result.why}\n`);
      }
      if (results.some((result) => !result.stuck)) refresh();
    } finally { checkingWorkflows = false; }
  }

  function freshLine(): Line | undefined {
    return !quitting && !readProblem && line && lineReading?.current() ? line : undefined;
  }

  function refresh() {
    stale();
    void lineReads.request(true);
  }

  async function scanLine(input: LineScan, signal?: AbortSignal): Promise<Line> {
    const line = await lineScans.scan(input, signal);
    void recordChecks.check({ line, processes: input.processes, panes: input.panes });
    return line;
  }

  function reportSlowHosts(slow: readonly SlowHost[]) {
    const { slowed, recovered } = slowHostChanges(slow, slowHostPlaces);
    for (const host of slowed) {
      process.stderr.write(`passe: host status: ${host.place} did not answer for ${host.unanswered} session(s) after ${host.ms} ms; other hosts were read\n`);
      void recordSlow({ what: "host status", ...host });
    }
    for (const place of recovered) process.stderr.write(`passe: host status: ${place} answers again\n`);
  }

  function scanArgs(): ScanArgs {
    return [showing];
  }

  function redraw(reading: RefreshReading, followUp: boolean): boolean {
    if (quitting) return true;
    if (!reading.current()) return false;
    const args = scanArgs();
    if (reading.scanned && reading.scanned.key !== scanKey(args)) return false;
    const seen = withRunner(runner, reading.scanned?.line ?? reading.scan(...args), reading.inventory.workflows, flows);
    phase("scan");
    if (!reading.current()) return false;
    if ((!followUp && settle(seen, reading.current, reading.inventory)) || !reading.current()) {
      stale();
      return false;
    }
    line = seen;
    lineReading = reading;
    readProblem = undefined;
    reportSlowHosts(seen.slowHosts ?? []);
    for (const update of machineProblems.read(seen.machineProblems ?? [], seen.slowHosts ?? [])) post(update);
    phase("problems");
    push();
    void reportPrLinks(seen);
    phase("prLinks");
    for (const { round } of line.firstLaunches ?? []) {
      if (unroutedReported.delete(round)) post({ id: `failed:${round}`, state: "attention", title: "", gone: true });
    }
    const launches = line.firstLaunches ?? [];
    const activity = { runs: reading.inventory.workflows, launches, first: firstReported, replacements: reading.inventory.replacements, resumable: reading.inventory.resumable, heldAddresses: machineProblems.heldAddresses() };
    const updates = guarded<ActivityUpdate[] | undefined>(runner, "activity", undefined, workflows => workflows.activity(activity, flows));
    for (const update of updates ?? firstLaunchUpdates(launches, firstReported)) post(update);
    for (const update of wakeUpdates(line.failedWakes ?? [], wakesReported)) post(update);
    for (const update of promptUpUpdates(line.sessions, promptsReported)) post(update);
    errorsWorked.refresh(line.sessions.map(session => ({ sessionId: session.sessionId, worktree: session.named ?? session.worktree, get task() { return taskIdFor(session); }, address: session.address })));
    syncAskCard();
    phase("askCard");
    nudgeIdle([...line.sessions, ...(line.expos ?? [])]);
    if (waking || wakePending) openWake();
    phase("nudge");
    if (!reading.current()) return false;
    tray?.setTitle(menuBarTitle(line));
    const wentDownWithMachine = dark ? [] : line.gone.filter((gone) => gone.record && !takenAtStart.has(gone.record) && ((gone.went === wentDown && (gone.lostAt ?? 0) >= passeStartedAt) || (gone.went === guestRestarted && !gone.why)));
    if (wentDownWithMachine.length > 0) {
      for (const gone of wentDownWithMachine) takenAtStart.add(gone.record!);
      process.stderr.write(`passe: ${wentDownWithMachine.length} session${wentDownWithMachine.length === 1 ? " was" : "s were"} open when the machine went down.\n`);
      queueMicrotask(() => {
        if (freshLine()) void bringBackAll(new Set(wentDownWithMachine.map((gone) => gone.sessionId)));
        else for (const gone of wentDownWithMachine) takenAtStart.delete(gone.record!);
      });
    }
    return true;
  }

  function settle(seen: Line, current: () => boolean, inventory: RoundInventory): boolean {
    failUnroutedRounds(inventory.expos, current, inventory.workflows, seen.hostFacts);
    closeRoutedExpos(inventory.routedExpos);
    phase("rounds");
    if (!current()) return true;
    routeLateLaunches(seen.sessions, inventory.workflows);
    askForMoves(seen);
    phase("moves");
    if (!current()) return true;
    remindToHandOffAll(seen);
    phase("handOffs");
    if (!current()) return true;
    scheduleLongWaits(seen);
    phase("caches");
    if (!current()) return true;
    void settleParking({ sessions: seen.sessions, close: lifecycle.close, current, hostFacts: seen.hostFacts }).then((results) => {
      if (results.length === 0) return;
      for (const result of results) process.stderr.write(`passe: ${result.ok ? result.note : result.why}\n`);
      if (results.some((result) => result.ok)) refresh();
    });
    phase("parking");
    if (!current()) return true;
    let moved = false;
    void settleArchiving({ sessions: seen.sessions, close: lifecycle.close, current, finished: finishDone, hostFacts: seen.hostFacts }).then((results) => {
      if (results.length === 0) return;
      for (const result of results) process.stderr.write(`passe: ${result.ok ? result.note : result.why}\n`);
      refresh();
    });
    if (!current()) return true;
    void chaseEnds({ sessions: seen.sessions, send: sendFromClick, hostFacts: seen.hostFacts }).then((chases) => {
      if (chases.length === 0) return;
      for (const chase of chases) {
        const said = chase.resent ? "was asked again to write its handoff; the first request never reached it" : chase.stalled === "missing" ? "never received the request to write its handoff" : chase.stalled ? "stopped without writing its handoff" : `could not be asked again: ${chase.why}`;
        process.stderr.write(`passe: ${chase.worktree} ${said}.\n`);
      }
      refresh();
    });
    const now = Date.now();
    for (const wanted of restartsWanted(seen.sessions)) {
      if (!current()) return true;
      const session = seen.sessions.find((s) => s.sessionId === wanted.harnessId);
      if (!session) continue;
      if (!session.address) {
        abandonStep(session, `lost its pane before it could restart ${restartWords(wanted.want)}`, {}, ["restart"]);
        process.stderr.write(`passe: ${session.worktree} lost its pane before it could restart ${restartWords(wanted.want)}.\n`);
        continue;
      }
      const next = keep(wanted, session.request !== undefined, now);
      if (!due(next, now)) {
        if (next.answered !== undefined && wanted.answered === undefined) restartAnswered(wanted.id, next.answered);
        if (next.answered !== undefined) wakeForRestart(next.answered + answerGap - now);
        continue;
      }
      if (restartNow(session, next.want, true)) moved = true;
    }
    return moved;
  }

  function wakeForRestart(delay: number) {
    if (restartWake) return;
    restartWake = setTimeout(() => {
      restartWake = undefined;
      refresh();
    }, Math.max(0, delay));
  }

  function closeRoutedExpos(expos: readonly ExpoCandidate[]): void {
    for (const found of expos) {
      if (closedExpos.has(found.sessionId)) continue;
      closedExpos.add(found.sessionId);
      endExpoLater(found);
    }
  }

  function endExpoLater(ending: Ending): void {
    void expoEnds.end(ending).catch((e) => process.stderr.write(`passe: the expo at ${tilde(ending.cwd)} could not be ended: ${String(e)}\n`));
  }

  function routeLateLaunches(sessions: readonly Session[], workflows: RoundInventory["workflows"]): void {
    for (const { round, task, record } of lateLaunches(sessions, heldRounds)) {
      const before = lateRoutes.get(record);
      if (workflows.some(run => run.round === round) || (before && Date.now() < before.retryAt)) continue;
      lateRoutes.set(record, { retryAt: Infinity, why: before?.why });
      void lifecycle.routeLate(task, record).then(result => {
        if (result.ok) {
          lateRoutes.delete(record);
          heldRounds.delete(round);
          unroutedReported.delete(round);
          post({ id: `failed:${round}`, state: "attention", title: "", gone: true });
          process.stderr.write(`passe: ${result.note}\n`);
          return;
        }
        lateRoutes.set(record, { retryAt: Date.now() + 30_000, why: result.why });
        if (result.why === before?.why) return;
        process.stderr.write(`passe: ${tilde(round)} has a running session, but its route could not be recorded: ${result.why}\n`);
        unroutedReported.add(round);
        post({ id: `failed:${round}`, state: "attention", title: "The running session's route was not recorded", target: tilde(round), detail: result.why, error: `failed:${round}` });
      });
    }
  }

  function holdRunningLaunch(candidate: ObservedExpo, detail: string, inWorkflow: boolean): void {
    const { dir } = candidate;
    if (heldRounds.has(dir)) return;
    heldRounds.add(dir);
    endExpoLater({ cwd: candidate.cwd, address: candidate.address });
    process.stderr.write(`passe: ${tilde(dir)} has a running session that has not confirmed readiness.\n`);
    if (inWorkflow) return;
    unroutedReported.add(dir);
    post({ id: `failed:${dir}`, state: "attention", title: "First session has not confirmed readiness", target: tilde(dir), detail: `${detail}\n\nThe session is running. Passe records its route once the host confirms readiness.`, error: `failed:${dir}` });
  }

  function failUnroutedRounds(expos: readonly ObservedExpo[], current: () => boolean, workflows: RoundInventory["workflows"] = [], facts: Line["hostFacts"] = {}): void {
    for (const candidate of expos) {
      if (!current()) return;
      const { dir } = candidate;
      try {
        const found = verdict(candidate);
        if (found === "running") continue;
        if (!current()) return;
        const running = found === "overdue" ? undefined : launchStillRunning(dir, allRecords(), facts);
        if (running) {
          holdRunningLaunch(candidate, running.detail, workflows.some(run => run.round === dir));
          continue;
        }
        heldRounds.delete(dir);
        if (found === "overdue") stopExpo(candidate);
        markUnrouted(dir, found);
        endExpoLater({ cwd: candidate.cwd, address: candidate.address });
      } catch (e) {
        process.stderr.write(`passe: ${tilde(dir)} could not be marked unrouted: ${String(e)}\n`);
        continue;
      }
      process.stderr.write(`passe: ${tilde(dir)} was never routed — see its failed.md.\n`);
      if (!workflows.some(run => run.round === dir && run.status === "blocked" && run.pending?.target)) postFailure(dir, "A task was never routed");
    }
  }

  function sendFromRedraw(session: Session, errors: Map<string, string>, failed: (why: string) => string, act: (send: SendLater) => Promise<unknown>): void {
    void inTurn(session.sessionId, act)?.then(
      () => void errors.delete(session.sessionId),
      (e) => {
        const why = String(e);
        if (errors.get(session.sessionId) !== why) process.stderr.write(`passe: ${failed(why)}\n`);
        errors.set(session.sessionId, why);
      },
    );
  }

  function askForMoves(seen: Line): void {
    const waiting = movesWaiting(seen.sessions);
    for (const session of waiting) {
      sendFromRedraw(session, moveErrors, (why) => `${session.worktree} could not be asked to hand off: ${why}`,
        (send) => askToMove(session, askedForMove, send));
    }
    const ids = new Set(waiting.map((session) => session.sessionId));
    for (const sessionId of [...askedForMove]) if (!ids.has(sessionId)) askedForMove.delete(sessionId);
    for (const sessionId of [...moveErrors.keys()]) if (!ids.has(sessionId)) moveErrors.delete(sessionId);
  }

  function remindToHandOffAll(seen: Line): void {
    const { handoffLimit } = passSettings();
    for (const session of seen.sessions) {
      sendFromRedraw(session, continuationErrors, (why) => `handoff reminder for ${session.worktree}: ${why}`, async (send) => {
        if (reminding.has(session.sessionId)) return;
        reminding.add(session.sessionId);
        try {
          await remindToHandOff(session, send, handoffLimit);
        } finally {
          reminding.delete(session.sessionId);
        }
      });
    }
  }

  function scheduleLongWaits(seen: Line): void {
    const wait = waiting();
    if (!wait) return;
    for (const session of seen.sessions) {
      sendFromRedraw(session, longWaitErrors, (why) => `asking ${session.worktree} to schedule its wait: ${why}`, async (send) => {
        await wait.askToScheduleLongWait(session, askedToScheduleLongWait, lastSeenOnRequest, waitingSend(send));
        await wait.offerPark(session, askedToParkOnRequest, waitingSend(send));
      });
    }
  }

  async function taskIdOf(sessionId: string): Promise<string | undefined> {
    const session = await drawnSession(sessionId);
    return session ? taskIdFor(session) : undefined;
  }

  function menuItems(sessionId: string): Item[] {
    rowMenuUp = true;
    keepKeys();
    const session = line?.sessions.find((s) => s.sessionId === sessionId);
    menuSource = session;
    const expo = session ? undefined : line?.expos?.find((s) => s.sessionId === sessionId);
    if (!session && !expo) return [];
    reloadModels();
    const actions = activeRowActions;
    return rowMenu(() => session ? actions.session(session, { waitingSteps: waitingSteps() }) : actions.expo?.(expo!) ?? []);
  }

  function parkedMenuItems(key: unknown): Item[] {
    rowMenuUp = true;
    keepKeys();
    if (typeof key !== "string" || !key) return [];
    const row = line?.parked.find((one) => one.key === key) ?? line?.scheduled.find((one) => one.key === key);
    if (!row) return [];
    reloadModels();
    const actions = activeRowActions;
    return rowMenu(() => actions.parked(row));
  }

  function rowMenu(build: () => unknown): Item[] {
    try {
      return rowMenuOf(build());
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      post({ id: "row-actions", title: "Row actions unavailable", state: "attention", detail: why });
      return [{ kind: "note", label: `Row actions: ${why}` }];
    }
  }

  function rowName(sessionId: string): string {
    const row = [...line?.sessions ?? [], ...line?.expos ?? []].find(one => one.sessionId === sessionId);
    return row?.named ?? row?.expo?.task ?? row?.worktree ?? "Session";
  }

  async function underWay<T>(key: string, title: string, target: string, work: () => Promise<T>): Promise<T | Result> {
    const already = pressed.get(key);
    if (already) return { ok: true, note: `${target}: ${already.toLowerCase()} is still running.`, quiet: true };
    pressed.set(key, title);
    const id = randomUUID();
    post({ id, state: "running", title, target });
    try {
      return await work();
    } finally {
      pressed.delete(key);
      post({ id, state: "running", title: "", gone: true });
    }
  }

  async function closeExpo(sessionId: string) {
    const expo = (await sweepLater()).expos?.find((s) => s.sessionId === sessionId);
    if (expo?.address) killSession(expo.address);
    else if (expo) stopExpo(expo);
    refresh();
  }

  async function rowAct(sessionId: string, act: Act, said?: Said, activity?: string) {
    rowMenuUp = false;
    keepKeys();
    if (act === "task") return openTask(await taskIdOf(sessionId));
    if (act === "log") return openLog(sessionId);
    if (act === "show") return showDocument(sessionId);
    if (act.startsWith("url:")) return openPanelUrl(act.slice("url:".length));
    if (act === "first") return putFirst(sessionId);
    if (act === "models") {
      void editListing("plugin");
      return;
    }
    const pick = pickFromAct(act);
    if (pick) return moveRow(sessionId, pick);
    const behind = <T>(title: string, work: () => Promise<T>) => underWay(sessionId, title, rowName(sessionId), work);
    if (act === "revive") return behind("Bringing it back", () => reviveOne(sessionId));
    const selected = menuSource?.sessionId === sessionId ? menuSource : undefined;
    menuSource = undefined;
    if (act === "park") return behind(underway.park, () => parkRow(sessionId, { how: "park" }, selected));
    if (act === "snooze" || act === "schedule") return openActions(act, sessionId, selected);
    if (act === "archive") return behind(underway.archive, () => archiveRow(sessionId));
    if (act === "askEndAgain") return behind("Asking again", () => askEndAgainRow(sessionId));
    if (act === "done") return behind(underway.done, () => doneRow(sessionId, said, activity));
    if (act === "close") return behind(underway.close, () => closeRow(sessionId));
    if (act === "closeExpo") return behind(underway.close, () => closeExpo(sessionId));
    return behind("Restarting", () => chooseRestart(sessionId, act));
  }

  async function moveRow(sessionId: string, target: TaskChoice) {
    const session = await drawnSession(sessionId);
    if (!session) return refresh();
    const wish = wantMove(session, target);
    if (wish.kind === "no") {
      refresh();
      return { ok: false as const, why: wish.why };
    }
    if (wish.kind === "cancel") {
      forgetMove(session);
      refresh();
      return { ok: true as const, note: `${session.worktree} stays on ${agentName(session.agent)}.` };
    }
    let handoff: string | undefined;
    try { handoff = handoffRequest(); }
    catch (e) { return { ok: false as const, why: String(e) }; }
    if (!handoff) {
      refresh();
      return { ok: false as const, why: noHandoffPlugin };
    }
    abandonStep(session, `a move to ${agentName(target)} replaced the restart`, {}, ["restart"]);
    const begun = beginStep(session, "move", { detail: { target }, cause: `move to ${agentName(target)} asked` });
    if (!begun.ok) {
      refresh();
      return { ok: false as const, why: `${session.worktree} cannot move now: ${begun.why}` };
    }
    refresh();
    return {
      ok: true as const,
      note: heldForHandoff(session)
        ? `${session.worktree} moves to ${agentName(target)} once you answer its request.`
        : `${session.worktree} moves to ${agentName(target)} once it runs passe handoff.`,
    };
  }

  async function chooseRestart(sessionId: string, act: Act) {
    stale();
    const session = (await sweepLater()).sessions.find((s) => s.sessionId === sessionId);
    const want = restartFor(act, session);
    if (!want) return refresh();
    if (!session?.address) {
      process.stderr.write("passe: that row has no pane to restart.\n");
      return refresh();
    }
    const next = withRestart(restartWanted(session), want);
    if (!next) {
      abandonStep(session, "the restart was taken back", {}, ["restart"]);
      return refresh();
    }
    if (!sessionResumeCommand(session, next.flag)) {
      process.stderr.write(`passe: ${session.worktree} has no transcript to resume ${restartWords(want)}.\n`);
      return refresh();
    }
    forgetMove(session);
    if (session.request) wantRestart(session, next);
    else restartNow(session, next, false);
    refresh();
  }

  function restartNow(session: Session, want: Restart, afterRequest: boolean): boolean {
    const message = cutOff(session, afterRequest) ? want.message ?? (want.chrome ? chromeRestarted : restarted) : undefined;
    if (!relaunch(session, want, message)) return false;
    if (session.workflow && want.choice) keepChoice(session, want.choice);
    return true;
  }

  function forgetMove(session: Session) {
    if (session.moving) abandonStep(session, "the move was taken back", {}, ["move"]);
    askedForMove.delete(session.sessionId);
    moveErrors.delete(session.sessionId);
  }

  function keepChoice(session: Session, choice: ModelPick) {
    try { runner?.workflows.choose(session, { agent: session.agent, flags: pickFlags(choice) }); }
    catch (e) { process.stderr.write(`passe: ${session.worktree} restarted, but its workflow did not keep ${choice.model} ${choice.effort}: ${String(e)}\n`); }
  }

  const hostedRestarts = new Set<string>();

  function relaunchHosted(session: Session, address: string, want: Restart, message: string | undefined): boolean {
    if (hostedRestarts.has(address)) return false;
    hostedRestarts.add(address);
    void lifecycle.restart({ session, want, message }).then(done => {
      if (done.ok) attachRun.follow(address, done.session.address!);
      else {
        process.stderr.write(`passe: ${session.worktree} would not restart ${restartWords(want)}: ${done.why}\n`);
        post({ id: `restart:${session.sessionId}`, state: "attention", title: `Could not restart ${restartWords(want)}`, target: session.worktree, detail: done.why, error: `restart:${session.sessionId}` });
      }
    }).finally(() => {
      hostedRestarts.delete(address);
      refresh();
    });
    return true;
  }

  function relaunch(session: Session, want: Restart, message: string | undefined): boolean {
    if (!session.address) return false;
    if (isHost(session.address)) return relaunchHosted(session, session.address, want, message);
    const record = restartRecord(session, want);
    const resumed = sessionResumeCommand(session, want.flag, message, undefined, record);
    if (!resumed) {
      abandonStep(session, `lost the transcript it would restart ${restartWords(want)}`, {}, ["restart"]);
      process.stderr.write(`passe: ${session.worktree} lost the transcript it would restart ${restartWords(want)}.\n`);
      return false;
    }
    const sent = respawn(session.address, resumed, session.cwd);
    if (sent.ok) {
      restartedRun(record, session, want);
      return true;
    }
    abandonStep(session, `would not restart ${restartWords(want)}: ${sent.why}`, {}, ["restart"]);
    process.stderr.write(`passe: ${session.worktree} would not restart ${restartWords(want)}: ${sent.why}\n`);
    return false;
  }

  async function showDocument(sessionId: string) {
    const session = await drawnSession(sessionId);
    const queued = session?.request?.queued;
    if (!queued) {
      process.stderr.write(
        "passe: that document was answered while the menu was open — nothing to bring forward.\n",
      );
      return;
    }
    endRead();
    asked = queued;
  }

  async function openPr(sessionId: string) {
    const session = await drawnSession(sessionId);
    const url = session?.pr?.url;
    if (!url) {
      process.stderr.write("passe: that row has no pull request to open any more.\n");
      return refresh();
    }
    void shell.openExternal(url);
  }

  function closeRowMenu() {
    const wasOpen = rowMenuUp;
    rowMenuUp = false;
    lineView?.webContents.send("line:menuClose");
    if (wasOpen) keepKeys();
  }

  function openPanelUrl(url: unknown): void {
    if (typeof url === "string" && /^https?:\/\//.test(url)) void shell.openExternal(url);
  }

  function openWaitingAsk(kind: string, file: string): AskCardResult {
    if (linkedEditor.active()) return { ok: false, why: "Return from Neovim before opening a card." };
    try {
      if (!revealAsk(kind, file)) return { ok: false, why: "That card has been answered." };
    } catch (e) {
      return { ok: false, why: `The card could not be opened: ${e instanceof Error ? e.message : String(e)}` };
    }
    endRead();
    pendingCardJump = { source: file, until: Date.now() + 15_000 };
    waitingReads.request();
    syncAskCard();
    return { ok: true };
  }

  function useTabs(loaded: Plugins): void {
    let order: string[] | undefined;
    try { order = loadPassConfig().tabs; } catch {}
    const chosen = chooseTabs(loaded.plugins, order);
    const problems = [...chosen.problems];
    for (const [id, server] of panelServers) {
      try { server?.dispose?.(); } catch (e) { problems.push(`the ${id} tab did not stop: ${e instanceof Error ? e.message : String(e)}`); }
    }
    panelServers.clear();
    const next: Tab[] = [];
    for (const tab of chosen.tabs) {
      let module: string;
      try { module = compilePanel(tab.file); }
      catch (e) {
        problems.push(`plugin ${tab.plugin}: its panel did not load: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      if (tab.panel.serve) {
        try {
          const server = tab.panel.serve({
            taskHome: taskHome(),
            send: (message) => trackerView?.webContents.send("panel:message", tab.id, message),
            openUrl: openPanelUrl,
            asks: { watch: askWatch.watch, open: openWaitingAsk },
          });
          panelServers.set(tab.id, server as PanelServer | undefined);
        } catch (e) { problems.push(`plugin ${tab.plugin}: panel.serve failed: ${e instanceof Error ? e.message : String(e)}`); }
      }
      next.push({ id: tab.id, title: tab.title, plugin: tab.plugin, module });
    }
    tabs = next;
    trackerView?.webContents.send("tabs:list", tabs);
    if (problems.length) post({ id: "tabs", title: "Tabs need attention", state: "attention", detail: problems.join("\n"), error: "tabs" });
  }

  async function refreshTrackerPlugins(): Promise<void> {
    if (loadingTrackerPlugins) return;
    loadingTrackerPlugins = true;
    try {
      const paneSettings = bundledPanes.map(({ name }) => statSync(join(pluginsDir(), name, "plugin.json"), { throwIfNoEntry: false })?.mtimeMs ?? "").join(",");
      const stamp = `${pluginsStamp()}:${statSync(passConfigFile(), { throwIfNoEntry: false })?.mtimeMs ?? ""}:${paneSettings}`;
      if (stamp === trackerPluginsStamp) return;
      const loaded = await loadPlugins();
      if (!dark && !quitting) {
        try { limits.use(usageProviderIn(loaded)); }
        catch (error) { limits.dispose(); console.error(`passe: ${error}`); }
      }
      const problems = loaded.problems.filter(problem => problem.startsWith("init.ts"));
      if (problems.length) post({ id: "init-script", title: "Check init.ts", state: "attention", detail: problems.join("\n") });
      else post({ id: "init-script", state: "attention", title: "", gone: true });
      const chosenLine = lineIn(loaded);
      useLine(chosenLine?.line ?? emptyLine, loaded.problems.filter(problem => problem.startsWith("more than one plugin provides the line")));
      useLinePanel(chosenLine?.plugin);
      activeRowActions = rowActionsIn(loaded).rowActions;
      for (const problem of loaded.problems.filter(problem => problem.startsWith("more than one plugin provides rowActions"))) {
        post({ id: "row-actions-plugin", title: "Row actions plugin conflict", state: "attention", detail: problem });
      }
      idleCheck = checkingIdle(idleCheckIn(loaded));
      useNamedPicks(namedPicksIn(loaded));
      usePrices(pricesIn(loaded));
      reloadModels();
      const previousPage = waitingPage();
      void initWaiting(loaded);
      if (actionsView && (previousPage !== waitingPage() || !waiting())) {
        const previous = actionsView;
        actionsView = null;
        actionsReady = false;
        if (acting && win) win.contentView.removeChildView(previous);
        previous.webContents.close();
        endActions();
      }
      usePullRequests(pullRequestsIn(loaded));
      useIssueSources(sourcesIn(loaded));
      useDoneHistory(doneHistoryIn(loaded));
      for (const id of pendingCompletions()) void deliverDone(id);
      useTabs(loaded);
      loadedPlugins = loaded;
      useComposer(composerIn(loaded));
      useRunner(workflowsIn(loaded));
      rebuildCommands();
      useFrame(panesIn(loaded));
      lineButtons = loaded.plugins.flatMap(({ name, lineButton }) => lineButton ? [{ id: name, label: lineButton.label, group: lineButton.group }] : []);
      trackerPluginsStamp = stamp;
      push();
    } finally {
      loadingTrackerPlugins = false;
      if (!activeLineNav && lineKeyed) {
        keyLine(false);
        keepKeys();
      }
    }
  }

  function lineHook<T>(what: string, read: () => T, fallback: T): T {
    try { return read(); }
    catch (error) {
      post({ id: `line-${what}`, title: `Line ${what} unavailable`, state: "attention", detail: error instanceof Error ? error.message : String(error) });
      return fallback;
    }
  }

  function useLine(next: PluginLine, problems: string[]) {
    activeLine = next;
    lineTrouble = undefined;
    for (const problem of problems) post({ id: "line-plugin", title: "Line plugin conflict", state: "attention", detail: problem });
    activeLineNav = lineHook("navigation", () => next.navigation?.(), undefined);
    lineFilters = lineHook("filters", () => next.filters ? readLineFilters(next.filters()) : [], []);
  }

  function useLinePanel(plugin?: Plugin) {
    let next: LinePanelRef = { plugin: plugin?.name ?? "" };
    const file = plugin && linePanelFileIn(plugin.dir);
    if (plugin && file) {
      try { next = { plugin: plugin.name, module: compilePanel(file) }; }
      catch (e) { post({ id: "line-panel", title: "Line panel unavailable", state: "attention", detail: `plugin ${plugin.name}: its line panel did not load: ${e instanceof Error ? e.message : String(e)}. Passe draws its own line.` }); }
    }
    if (next.plugin === linePanel.plugin && next.module === linePanel.module) return;
    linePanel = next;
    lineView?.webContents.send("line:panel", linePanel);
  }

  function lineGroups(of: Line): LineGroup[] {
    try {
      const groups = lineGroupsOf(activeLine.groups(of));
      lineTrouble = undefined;
      return groups;
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      if (why !== lineTrouble) post({ id: "line-groups", title: "Line groups unavailable", state: "attention", detail: why });
      lineTrouble = why;
      return [];
    }
  }

  function matchesLineNavChord(input: Electron.Input): boolean {
    if (!activeLineNav) return false;
    try {
      return activeLineNav.chord(input, process.platform === "darwin") === true;
    } catch {
      return false;
    }
  }

  function lineNavigationKeys(rawState: unknown): LineNavigationKeys {
    if (!activeLineNav) return {};
    const state = lineNavigationStateOf(rawState);
    if (!state) return {};
    try {
      return lineNavigationKeysOf(activeLineNav.keys(state));
    } catch {
      return {};
    }
  }

  function lineNavigationPress(rawEvent: unknown, rawState: unknown): LineNavigationAction {
    if (!activeLineNav) return { kind: "none" };
    const event = lineNavigationEventOf(rawEvent);
    const state = lineNavigationStateOf(rawState);
    if (!event || !state) return { kind: "none" };
    try {
      return lineNavigationActionOf(activeLineNav.onKey(event, state));
    } catch {
      return { kind: "none" };
    }
  }

  function keyLine(on: boolean) {
    if (lineKeyed === on) return;
    lineKeyed = on;
    lineView?.webContents.send("line:keys", on);
  }

  function movedByHand(): boolean {
    return Date.now() - movedByHandAt < 300 || paletting || acting || editing || composing || browsing || pruning || settling;
  }

  function leaveLine() {
    if ((rowMenuUp || lineKeyed) && !movedByHand()) return keepKeys();
    if (rowMenuUp) closeRowMenu();
    else keepKeys();
  }

  async function renameRow(sessionId: string, name: string): Promise<Renamed> {
    rowMenuUp = false;
    keepKeys();
    const session = await drawnSession(sessionId);
    if (!session) {
      refresh();
      return { ok: false, why: "That session is gone." };
    }
    let named: string | undefined;
    try {
      named = renameTask(taskOf(session.cwd), name);
    } catch (e) {
      return { ok: false, why: `${session.worktree} could not be renamed: ${String(e)}` };
    }
    refresh();
    return { ok: true, named };
  }

  async function putFirst(sessionId: string) {
    const session = await drawnSession(sessionId);
    if (!session) return refresh();
    try {
      requestSource()?.queue.flip?.(taskOf(session.cwd));
    } catch (e) {
      process.stderr.write(`passe: ${session.worktree} could not be marked: ${String(e)}\n`);
    }
    refresh();
  }

  function restoreOne(gone: Line["gone"][number], automatic: boolean, message?: string) {
    if (gone.went !== guestRestarted) return restore(gone, lifecycle.open, message);
    const result = guestRecoveries.then(() => lifecycle.recover(gone, automatic));
    guestRecoveries = result.then(done => {
      if (!done.ok) post({ id: `guest-recovery:${gone.record}`, state: "attention", title: "Guest recovery needs attention", target: gone.worktree, detail: done.why });
    }).catch(error => process.stderr.write(`passe: guest recovery: ${error}\n`)).then(() => {});
    return result;
  }

  async function bringBack(sessionId: string) {
    const drawn = line?.gone.find((g) => g.sessionId === sessionId);
    if (!drawn) return refresh();
    await underWay(sessionId, "Bringing it back", drawn.worktree, async () => {
      const gone = (await sweepLater()).gone.find((g) => g.sessionId === sessionId);
      if (!gone) return;
      const done = await restoreOne(gone, false);
      if (!done.ok) process.stderr.write(`passe: ${gone.worktree} could not be re-opened: ${done.why}\n`);
    });
    refresh();
  }

  async function bringBackAll(only?: ReadonlySet<string>, message?: string): Promise<string[]> {
    const missed: string[] = [];
    for (const gone of (await sweepLater()).gone.filter((one) => !only || only.has(one.sessionId))) {
      const done = await restoreOne(gone, true, message);
      if (done.ok) continue;
      missed.push(`${gone.worktree}: ${done.why}`);
      process.stderr.write(`passe: ${gone.worktree} could not be re-opened: ${done.why}\n`);
    }
    refresh();
    return missed;
  }

  function forgetOne(sessionId: string) {
    const gone = line?.gone.find((g) => g.sessionId === sessionId);
    if (gone) forget(gone);
    refresh();
  }


  async function parkRow(sessionId: string, stop: StopAsk, selected?: Session) {
    const sessions = async () => (await sweepLater()).sessions;
    const found = (await sessions()).find(s => selected ? sameParkingSession(s, selected) : s.sessionId === sessionId);
    const source = found && selected?.recordId ? { ...found, recordId: selected.recordId } : found ?? selected;
    if (!source) return { ok: false as const, why: "that session is not there any more." };
    const lookup = { sessions, missing: !found, acceptOriginal: acceptOnScreen };
    const wait = waiting();
    const done = stop.how === "park" ? await askToStop(source, stop, sendFromClick, lookup) : wait ? await wait.askToWait(source, stop, waitingSend(sendFromClick), lookup) : { ok: false as const, why: "waiting is turned off." };
    if (!done.ok) process.stderr.write(`passe: ${done.why}\n`);
    refresh();
    return done;
  }

  async function askEndAgainRow(sessionId: string) {
    const found = (await sweepLater()).sessions.find((s) => s.sessionId === sessionId);
    if (!found) {
      refresh();
      return { ok: false as const, why: "that session is not there any more." };
    }
    const done = await askToEndAgain(found, sendFromClick);
    if (!done.ok) process.stderr.write(`passe: ${done.why}\n`);
    refresh();
    return done;
  }

  async function archiveRow(sessionId: string, endsTask?: EndsTask) {
    const found = (await sweepLater()).sessions.find((s) => s.sessionId === sessionId);
    if (!found) {
      refresh();
      return { ok: false as const, why: "that session is not there any more." };
    }
    if (found.parking || found.archiving) return { ok: true as const, note: `${found.worktree} is already being ${found.archiving ? "archived" : "parked"}.` };
    const session = await acceptOnScreen(found);
    const done = await askToArchive(session, sendFromClick, false, undefined, endsTask);
    if (!done.ok) process.stderr.write(`passe: ${done.why}\n`);
    refresh();
    return done;
  }

  function sayActivity(words: string, bad: boolean, quiet: boolean) {
    post({
      id: randomUUID(), title: bad ? "Needs attention" : "Done",
      state: bad ? "attention" : "success", detail: words, error: stableError("notice", words),
      ...(quiet ? { quiet: true as const } : {}),
    });
  }

  async function doneRow(sessionId: string, said: Said = () => {}, activity?: string) {
    const found = (await sweepLater()).sessions.find((s) => s.sessionId === sessionId);
    if (!found) {
      refresh();
      return { ok: false as const, why: "that session is not there any more." };
    }
    if (found.request) said("accepting its request");
    let session = await acceptOnScreen(found);
    if (session.request) {
      said("closing its request without a reply");
      if (!closeRequests(session.cwd, taskOf(session.cwd), session)) return { ok: false as const, why: `${found.worktree}'s request would not close, so the session was left open.` };
      session = await requestEnded(session);
    }
    if (session.request) return { ok: false as const, why: `${found.worktree}'s request did not close, so the session was left open.` };
    let keepsHistory: boolean;
    try {
      keepsHistory = runner?.workflows.archive(found, true) ?? false;
    } catch (e) {
      return { ok: false as const, why: `${found.worktree}'s workflow did not finish, so the session was left open: ${e instanceof Error ? e.message : String(e)}` };
    }
    said(keepsHistory ? "archiving" : "closing");
    const task = taskIdFor(found);
    const endsTask: EndsTask = { ...(activity ? { activity } : {}), ...(task ? { task } : {}), session: found };
    const ended = keepsHistory ? await archiveRow(sessionId, endsTask) : await closeRow(sessionId, endsTask);
    if (!ended.ok || ended.awaitsNote) return ended;
    await recordDone(found, endsTask);
    return ended;
  }

  function showLeftover(target: string, result: Result): Result {
    if (!result.ok || !result.left) return result;
    post({ id: randomUUID(), state: "attention", title: endedWithProblem, target, detail: result.note, error: stableError("ended", result.note) });
    return { ...result, quiet: true };
  }

  function finishDone(request: Parked, ended: boolean, result: Result) {
    const ends = request.endsTask;
    const target = ends ? ends.session.named ?? ends.session.worktree : request.worktree;
    if (ended && ends) void recordDone(ends.session, ends);
    if (!ends?.activity) {
      if (ended) showLeftover(target, result);
      return;
    }
    finishedDone.add(ends.activity);
    if (ended && (!result.ok || result.left)) post({ id: ends.activity, state: "attention", title: endedWithProblem, target, detail: result.ok ? result.note : result.why, error: `ended:${ends.session.cwd}` });
    else if (ended) post({ id: ends.activity, state: "success", title: underway.done, target, detail: result.ok ? result.note : result.why, ...(result.ok && result.quiet ? { quiet: true as const } : {}) });
    else post({ id: ends.activity, state: "attention", title: notDone("done"), target, detail: result.ok ? result.note : result.why, error: `done:${ends.session.cwd}` });
  }

  async function recordDone(found: Session, { task, completionId }: EndsTask) {
    closeCardsOf(found);
    if (task) errorsWorked.finished(task);
    if (completionId) await deliverDone(completionId);
  }

  async function deliverDone(id: string) {
    try {
      const loaded = await loadPlugins();
      const history = doneHistoryIn(loaded);
      await deliverCompletion(id, history, syncActivityPlugins(loaded), pluginActivityApi);
      if (history && history === activeHistory && !stopHistoryWatch) sendDone();
    } catch (e) {
      process.stderr.write("passe: completion delivery failed: " + String(e) + "\n");
    }
  }

  const finishedDone = new Set<string>();

  function stillAwaitingNote(found: Session, activity: string): boolean {
    if (finishedDone.has(activity)) return false;
    const request = parkedRecord(parkKeyOf(found.cwd));
    return request?.endsTask?.activity === activity && request.notedAt === undefined;
  }

  function awaitReceipt(id: string, found: Session, target: string, ended: { why: string; uncertain?: true }, received: Promise<boolean>) {
    if (finishedDone.has(id)) return;
    post({ id, state: "running", title: notDone("done", ended), target, detail: `${ended.why} Checking the session's transcript for the request.` });
    void received.catch(() => false).then((got) => {
      if (!stillAwaitingNote(found, id)) return;
      if (got) post({ id, state: "running", title: notDone("done", ended), target, detail: `${target} received the request and is writing its handoff note.` });
      else post({ id, state: "attention", title: notDone("done", ended), target, detail: `${ended.why} The request is not in the session's transcript.`, error: `done:${found.cwd}` });
    });
  }

  async function endFromDoneCard(found: Session, ask: Ask & { url: string }, moved: () => boolean): Promise<AskCardResult> {
    const session = { ...found, request: undefined };
    const task = taskIdFor(found);
    const keepsHistory = runner?.workflows.archive(found, false) ?? false;
    const id = randomUUID();
    const target = found.named ?? found.worktree;
    let claimed = false;
    const beforeEnd = async () => {
      claimed = true;
      if (askCardFor?.url !== ask.url || showing !== ask.url || !docView) throw new Error("That card is no longer on screen.");
      const answered = await answerCard(ask.file, false);
      if (!answered.ok) throw new Error(`The Done card could not be accepted: ${answered.why}`);
      closeRequests(found.cwd, taskOf(found.cwd), found, ask.file);
      if (!await askLeftQueue(ask.file)) throw new Error("The Done card is still open; the session was left running.");
      runner?.workflows.archive(found, true);
      post({ id, state: "running", title: underway.done, quiet: true, target, detail: keepsHistory ? "archiving" : "closing" });
    };
    const endsTask: EndsTask = { activity: id, ...(task ? { task } : {}), session: found };
    let received: Promise<boolean> | undefined;
    const send = sendFromClickWatching((landing) => { received = landing; });
    const ended = keepsHistory ? await askToArchive(session, send, false, beforeEnd, endsTask) : await close(session, send, { beforeEnd, endsTask });
    refresh();
    if (!ended.ok) {
      if (!claimed && moved()) { showAskFace(); return { ok: true }; }
      if (ended.uncertain && received) {
        awaitReceipt(id, found, target, ended, received);
        return ended;
      }
      post({ id, state: "attention", title: notDone("done", ended), target, detail: ended.why, error: `done:${found.cwd}` });
      return ended;
    }
    if (ended.awaitsNote) {
      post({ id, state: "running", title: underway.done, quiet: true, target, detail: ended.note });
      return { ok: true };
    }
    await recordDone(found, endsTask);
    if (ended.left) post({ id, state: "attention", title: endedWithProblem, target, detail: ended.note, error: `ended:${found.cwd}` });
    else post({ id, state: "success", title: underway.done, target, detail: ended.note, ...(ended.quiet ? { quiet: true as const } : {}) });
    return { ok: true };
  }

  async function acceptOnScreen(session: Session): Promise<Session> {
    if (readView || linkedEditor.active() || !session.request?.onScreen || !docView || docView.webContents.isDestroyed()) return session;
    if (cardName(showing) && askCardFor) {
      if (!(await answerCard(askCardFor.file)).ok) return session;
      return requestEnded(session);
    }
    try {
      await docView.webContents.executeJavaScript(`document.getElementById("accept")?.click()`);
    } catch {
      return session;
    }
    return requestEnded(session);
  }

  async function askLeftQueue(source: string): Promise<boolean> {
    for (let waited = 0; waited < acceptWaitMs; waited += acceptPollMs) {
      if (!queue().some((ticket) => ticket.source === source)) return true;
      await new Promise((wake) => setTimeout(wake, acceptPollMs));
    }
    return !queue().some((ticket) => ticket.source === source);
  }

  async function requestEnded(session: Session): Promise<Session> {
    for (let waited = 0; waited < acceptWaitMs; waited += acceptPollMs) {
      await new Promise((wake) => setTimeout(wake, acceptPollMs));
      const now = (await sweepLater()).sessions.find((s) => s.sessionId === session.sessionId);
      if (!now) return session;
      if (!now.request) return now;
    }
    return session;
  }

  function typed(message: unknown): WakeWords | undefined {
    return typeof message === "string" ? { text: message } : undefined;
  }

  async function unparkOne(key: unknown, choice: ModelPick | null, message?: WakeWords): Promise<Result> {
    if (typeof key !== "string" || !key) return { ok: false, why: "no parked session was named." };
    if (!choice) return { ok: false, why: "choose a supported model and effort." };
    const record = parkedRecord(key);
    if (!record) {
      refresh();
      return { ok: false, why: "that session is not parked any more." };
    }
    if (pressed.has(record.key) && message?.text.trim()) return { ok: false, why: `${record.worktree} is already waking. Your message was not sent.` };
    const done = await underWay(record.key, "Waking", record.worktree, () => unparkSession(record, choice, lifecycle.open, message));
    if (!done.ok) process.stderr.write(`passe: ${done.why}\n`);
    refresh();
    return done;
  }

  async function archiveParkedRow(key: unknown): Promise<Result> {
    const record = typeof key === "string" && key ? parkedRecord(key) : undefined;
    if (!record) {
      refresh();
      return { ok: false, why: "that session is not parked any more." };
    }
    const done = await underWay(record.key, underway.archive, record.worktree, () => archiveParked(record).catch(error => ({ ok: false as const, why: String(error) })));
    if (!done.ok) process.stderr.write(`passe: ${done.why}\n`);
    refresh();
    return showLeftover(record.worktree, done);
  }

  function scheduledSession(key: unknown, who?: { agent: unknown; sessionId: unknown }): Parked | undefined {
    const record = typeof key === "string" && key ? parkedRecord(key) : undefined;
    if (!record?.wake || record.parkedAt === undefined || record.mode !== "park" || occupiedParkKeys(line).has(record.key)) return;
    if (who && (record.agent !== who.agent || record.sessionId !== who.sessionId)) return;
    return record;
  }

  function parkScheduled(key: unknown, who: { agent: unknown; sessionId: unknown }): Result {
    const record = scheduledSession(key, who);
    if (!record) return { ok: false, why: "that session is no longer scheduled." };
    if (wakingKeys.has(record.key)) return { ok: false, why: `${record.worktree} is already waking.` };
    if (!unschedule(record.key)) return { ok: false, why: "that session is no longer scheduled." };
    if (waking || wakePending) openWake();
    refresh();
    return { ok: true, note: `${record.worktree} is parked.`, quiet: true };
  }

  async function wakeOne(selected: Parked): Promise<Result> {
    const record = scheduledSession(selected.key, selected);
    if (!record || !sameOwner(record, selected) || record.askedAt !== selected.askedAt) {
      refresh();
      return { ok: false, why: "that session is no longer available to wake." };
    }
    const done = await wakeScheduled(record, lifecycle.open);
    if (!done.ok) process.stderr.write(`passe: ${done.why}\n`);
    refresh();
    return done;
  }

  function wakeAside(key: unknown, who?: Conversation, updateCard = true, message?: WakeWords): Result {
    const record = scheduledSession(key, who);
    if (!record) {
      refresh();
      return { ok: false, why: "that session is no longer available to wake." };
    }
    if (wakingKeys.has(record.key)) {
      if (message?.text.trim()) return { ok: false, why: `${record.worktree} is already waking. Your message was not sent.` };
      return { ok: true, note: `${record.worktree} is already waking.` };
    }
    if (message) leaveMessage(record.key, message);
    wakingKeys.add(record.key);
    if (updateCard) openWake();
    const id = randomUUID();
    const tell = (state: ActivityUpdate["state"], title: string, detail: string) => post({ id, state, title, detail, target: record.worktree, error: `wake:${record.key}` });
    tell("running", "Waking", "Opening a new session from the log and its note…");
    void redrawn()
      .then(() => wakeOne(record))
      .then((done) => {
        if (!done.ok && "failedWake" in done) return post({ id, state: "attention", title: "", gone: true });
        if (!done.ok) return tell("attention", "It was not woken", done.why);
        tell("success", "Waking", done.note);
      })
      .catch((e: unknown) => tell("attention", "It was not woken", e instanceof Error ? e.message : String(e)))
      .finally(() => {
        wakingKeys.delete(record.key);
        openWake();
      });
    return { ok: true, note: `${record.worktree} is waking.`, quiet: true };
  }

  function redrawn(): Promise<void> {
    return new Promise((done) => setTimeout(done, redrawMs));
  }

  function snoozeOne(key: unknown, at: unknown): Result {
    if (typeof key !== "string" || !key) return { ok: false, why: "no scheduled session was named." };
    if (typeof at !== "number" || !Number.isFinite(at) || at <= Date.now()) return { ok: false, why: "choose a time that has not passed yet." };
    const wait = waiting();
    if (!wait) return { ok: false as const, why: "waiting is turned off." };
    const done = wait.snooze(key, at);
    refresh();
    return done;
  }

  function passSettings(): PassConfig {
    try { return loadPassConfig(); }
    catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (why !== configComplaint) process.stderr.write(`passe: ${why} — checking on the defaults.\n`);
      configComplaint = why;
      return defaultConfig;
    }
  }

  function occupiedParkKeys(current: Line | null): Set<string> {
    return new Set((current?.sessions ?? []).map((session) => parkKeyOf(session.cwd)));
  }

  async function tellCardAnswers() {
    for (const file of cardNews()) {
      if (!isNews(file) || settledOutcome(file) === undefined || tellingCards.has(file)) continue;
      const age = Date.now() - (outcomeAt(file) ?? Date.now());
      if (age > cardNewsKeptMs) told([file]);
      if (age < cardAskerReadsMs || age > cardNewsKeptMs) continue;
      const session = cardOwner([...line?.sessions ?? []].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)), file);
      if (!session?.address || session.status === "starting" || session.parking || session.archiving) continue;
      tellingCards.add(file);
      const message = `Passe: Your ${askOf(file)!.kind} card has closed. Its outcome: ${settledOutcome(file)!.trim()}`;
      try {
        const delivered = await inTurn(session.sessionId, async send => {
          const result = await send(session, message);
          return result.ok || result.uncertain;
        }, "the card outcome");
        if (delivered === true) told([file]);
      } catch (e) {
        process.stderr.write(`passe: the card outcome was not delivered: ${String(e)}\n`);
      } finally { tellingCards.delete(file); }
    }
  }

  async function checkWakes() {
    const wait = waiting();
    if (!line || !wait) return;
    const occupied = occupiedParkKeys(line);
    const records = scheduledRecords().filter((one) => !occupied.has(one.key));
    if (records.length === 0) return;
    const woke = await wait.check({ now: Date.now(), busy: checkingWakes, records });
    const stillOccupied = occupiedParkKeys(line);
    const ready = woke.filter((one) => !stillOccupied.has(one.key));
    if (ready.length === 0) return;
    for (const one of ready) process.stderr.write(`passe: ${one.worktree} is ready to wake.\n`);
    const answered = ready.filter((one) => wait.startsAtOnce(one));
    for (const one of answered) wakeAside(one.key);
    if (answered.length < ready.length) wakePending = true;
    refresh();
  }

  async function checkInboxSources(manual: boolean) {
    const sources = await loadInboxSources();
    if (manual || sources !== inboxSources) {
      inboxSources = sources;
      useIssueSources(sources);
      sendInbox();
    }
    const seen = line;
    if (!seen) {
      if (manual && sources.some(source => source.sync)) throw new Error("Inbox sources are not ready yet.");
      return;
    }
    let requests: string[] | undefined;
    const context = { ...inboxContext(), manual, openRequests: () => (requests ??= readInboxRequests(seen)).slice() };
    let failed = false;
    await Promise.all(sources.map(async ({ name, sync }) => {
      try { if (await sync?.(context)) sendInbox(); }
      catch (e) { failed = true; reportSourceError(name, e); }
    }));
    if (manual && failed) throw new Error("Could not refresh all inbox sources.");
  }


  function forgetParkedRow(key: unknown) {

    if (typeof key === "string" && key) forgetParked(key);
    refresh();
  }

  async function closeRow(sessionId: string, endsTask?: EndsTask): Promise<Result> {
    const found = (await sweepLater()).sessions.find((s) => s.sessionId === sessionId);
    if (!found) {
      refresh();
      return { ok: false, why: "that session is not there any more." };
    }
    if (found.bucket === "noWindow") {
      refresh();
      return { ok: false, why: `${found.worktree} has no pane — nothing was closed.` };
    }
    const waiting = waitingFor(found);
    if (waiting) return { ok: false, why: `${found.worktree} is not closed: ${waiting}` };
    const session = await acceptOnScreen(found);
    const done = await close(session, sendFromClick, endsTask ? { endsTask } : {});
    if (!done.ok) process.stderr.write(`passe: ${session.worktree} was not closed: ${done.why}\n`);
    refresh();
    return done;
  }

  const disposeOfCheckout = (path: string) => removeCheckout(path, local => shell.trashItem(local));

  let sweepingBin = false;

  async function sweepBin() {
    if (sweepingBin) return;
    sweepingBin = true;
    const say = (text: string) => process.stderr.write(`passe: ${text}\n`);
    try {
      const binned = await emptyBin(Date.now(), disposeOfCheckout);
      if (binned.gone.length) say(`the bin let go of ${binned.gone.join(", ")}`);
      for (const why of binned.failed) say(`the bin kept ${why}`);
      const checkouts = await expireCheckouts(loadPassConfig().archivedCheckoutDays, disposeOfCheckout);
      if (checkouts.gone.length) say(`archived checkouts expired: ${checkouts.gone.join(", ")}`);
      for (const why of checkouts.failed) say(`an archived checkout was kept: ${why}`);
      const replaced = await endReplacedParks();
      if (replaced.length) say(`closed the records of ${replaced.length} sessions that are no longer parked`);
      const artifacts = await expireArtifacts(loadPassConfig().taskArtifactDays, path => shell.trashItem(path));
      if (artifacts.gone.length) say(`large task artifacts expired: ${artifacts.gone.join(", ")}`);
      for (const why of artifacts.failed) say(`a task artifact was kept: ${why}`);
      await clearLeftovers();
    } catch (e) {
      say(`the archive sweep stopped: ${e instanceof Error ? e.message : String(e)}`);
    } finally { sweepingBin = false; }
  }

  async function endOne(sessionId: unknown): Promise<Ended> {
    if (typeof sessionId !== "string" || !sessionId) return { ok: false, why: "no session was named." };
    const session = (await sweepLater()).sessions.find((s) => s.sessionId === sessionId);
    if (!session) {
      refresh();
      return { ok: false, why: "that session is not there any more." };
    }
    if (session.bucket !== "noWindow") {
      refresh();
      return { ok: false, why: `${session.worktree} has a pane again — nothing was ended.` };
    }
    const done = await endStray(session);
    if (!done.ok) process.stderr.write(`passe: ${done.why}\n`);
    refresh();
    return done;
  }

  async function reviveOne(sessionId: unknown): Promise<Brought> {
    if (typeof sessionId !== "string" || !sessionId) return { ok: false, why: "no session was named." };
    const session = (await sweepLater()).sessions.find((s) => s.sessionId === sessionId);
    if (!session) {
      refresh();
      return { ok: false, why: "that session is not there any more." };
    }
    if (session.bucket !== "noWindow") {
      refresh();
      return { ok: false, why: `${session.worktree} has a pane again — nothing was done.` };
    }
    const done = await reviveStray(session);
    if (!done.ok) process.stderr.write(`passe: ${done.why}\n`);
    refresh();
    return done;
  }

  function push() {
    const age = line ? Date.now() - line.scannedAt : undefined;
    const payload: Line = line
      ? { ...line, readAge: age !== undefined && (readProblem || age > readOldMs) ? Math.max(1, age) : undefined, readProblem }
      : { sessions: [], gone: [], parked: [], scheduled: [], scannedAt: Date.now(), loading: true, readProblem };
    const sender = payload.onScreen && senderOf(activeLine, payload.onScreen);
    phase("sender");
    const groups = lineView ? lineGroups(payload) : [];
    phase("groups");
    lineView?.webContents.send("line", { ...payload, groups, lineButtons, lineFilters, sender });
    phase("send");
  }

  function pushSpend() {
    trackerView?.webContents.send("spend", usage);
  }

  function createTray() {
    if (process.platform !== "darwin") return;
    if (dark) return;
    tray = new Tray(nativeImage.createEmpty());
    tray.setToolTip("passe");
    tray.on("click", () => (windowUp() && app.isActive?.() ? putAway() : surface()));
  }


  let said: string | null = null;

  function openChannel() {
    setInterval(tell, 150);
    void tell();

    process.stdin.setEncoding("utf8");
    let held = "";
    process.stdin.on("data", (chunk: string) => {
      held += chunk;
      const lines = held.split("\n");
      held = lines.pop() ?? "";
      for (const l of lines) obey(l);
    });
    process.stdin.on("end", () => {
      quitting = true;
      app.exit(0);
    });
  }

  function obey(l: string) {
    const c = commandOf(l);
    if (!c) return;
    switch (c.do) {
      case "composer":
        openComposer();
        break;
      case "logs":
        browse();
        break;
      case "worktrees":
        prune();
        break;
      case "palette":
        openPalette();
        break;
      case "workflows":
        void editListing("workflow");
        break;
      case "themes":
        void editListing("theme");
        break;
      case "plugins":
        void editListing("plugin");
        break;
      case "plugin":
        void openSettings({ kind: "plugin", name: c.name }).then((r) => {
          if (!r.drawn) process.stdout.write(`PLUGIN ${JSON.stringify(r)}\n`);
        });
        break;
      case "run":
        void (async () => {
          const r = runCommand(c.id);
          process.stdout.write(`RUN ${c.id} ${JSON.stringify(r)}\n`);
        })();
        break;
      case "esc":
        keyed()?.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
        break;
      case "shut":
        keyed()?.webContents.sendInputEvent({ type: "keyDown", keyCode: "o", modifiers: ["control"] });
        break;
      case "press":
        keyed()?.webContents.sendInputEvent({
          type: "keyDown",
          keyCode: c.keyCode,
          modifiers: c.modifiers as Electron.KeyboardInputEvent["modifiers"],
        });
        break;
      case "type":
        void inView(composerView, `(() => {
          const f = document.getElementById('text');
          if (!f) return 'no field';
          f.focus();
          f.value = ${JSON.stringify(c.text)};
          f.setSelectionRange(f.value.length, f.value.length);
          return 'ok';
        })()`);
        break;
      case "caret":
        void inView(composerView, `(() => {
          const f = document.getElementById('text');
          if (!f) return 'no field';
          f.setSelectionRange(${c.at}, ${c.at});
          return 'ok';
        })()`);
        break;
      case "state":
        said = null;
        void tell();
        break;
      case "ask": {
        const v = viewNamed(c.view);
        void (async () => {
          const r = await inView(v, c.js);
          process.stdout.write(`ASK ${c.view} ${JSON.stringify(r)}\n`);
        })();
        break;
      }
      case "focus": {
        const v = viewNamed(c.view);
        v?.webContents.focus();
        process.stdout.write(`FOCUS ${c.view} ${v ? "given" : "null"}\n`);
        break;
      }
      case "menu":
        void (async () => {
          const r = await inView(lineView, `(() => {
            const rows = [...document.querySelectorAll('[data-session]')];
            const want = ${JSON.stringify(c.row)};
            const el = /^[0-9]+$/.test(want) ? rows[Number(want)] : rows.find((r) => r.dataset.session === want);
            if (!el) return 'no row ' + want + ' among ' + rows.length;
            el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
            return el.dataset.session;
          })()`);
          process.stdout.write(`MENU ${JSON.stringify(r)}\n`);
        })();
        break;
      case "quit":
        quitting = true;
        linkedEditor.dispose();
        terminal.dispose();
        surfaces.dispose();
        app.exit(0);
        break;
      case "unknown":
        process.stderr.write(`passe: a headless round said \`${c.said}\`, which is not a command here.\n`);
        break;
    }
  }

  function viewNamed(name: string): WebContentsView | null {
    return (
      {
        doc: docView,
        askCard: askCardView,
        composer: composerView,
        logs: booksView,
        worktrees: treesView,
        logPages: logPagesView,
        palette: paletteView,
        actions: actionsView,
        workflow: workflowView,
        settings: settingsView,
        read: readView,
        line: lineView,
        tracker: trackerView,
        terminal: terminal.view(),
        editor: linkedEditor.view(),
      }[name] ?? null
    );
  }

  function keyed(): WebContentsView | null {
    if (paletting) return paletteView;
    if (acting) return actionsView;
    if (editing) return workflowView;
    if (composing) return composerView;
    if (browsing) return booksView;
    if (pruning) return treesView;
    if (settling && !(readView && readOnTop)) return settingsView;
    if (rowMenuUp || lineKeyed) return lineView;
    if (linkedEditor.view()) return linkedEditor.view();
    if (readView) return readView;
    if (askCardFor && shownFace?.prompt) return askCardView;
    return terminal.held() ?? docView;
  }

  async function inView(view: WebContentsView | null, js: string): Promise<unknown> {
    if (!view) return null;
    try {
      return await view.webContents.executeJavaScript(js);
    } catch {
      return null;
    }
  }

  async function seen(view: WebContentsView | null): Promise<Seen | undefined> {
    const got = await inView(
      view,
      `(() => {
        const el = document.activeElement;
        const f = document.getElementById('text');
        return {
          keys: document.hasFocus(),
          at: !el ? 'none' : (el.id || String(el.className || '').slice(0, 22) || el.tagName),
          caret: f && f.selectionStart != null ? f.selectionStart : null,
        };
      })()`,
    );
    return (got as Seen | null) ?? undefined;
  }

  function named(url: string): string {
    try {
      const u = new URL(url);
      return u.pathname.split("/").filter(Boolean).pop() ?? u.host;
    } catch {
      return url;
    }
  }

  async function tell() {
    const views: Reading["views"] = {};
    for (const [name, view] of [
      ["doc", docView],
      ["composer", composerView],
      ["logs", booksView],
      ["worktrees", treesView],
      ["palette", paletteView],
      ["actions", actionsView],
      ["workflow", workflowView],
      ["settings", settingsView],
      ["read", readView],
      ["line", lineView],
      ["terminal", terminal.view()],
      ["editor", linkedEditor.view()],
    ] as const) {
      const s = await seen(view);
      if (s) views[name] = s;
    }
    const reading: Reading = {
      showing: showing ? named(showing) : null,
      composing,
      armed: warned,
      browsing,
      pruning,
      paletting,
      acting,
      settling,
      editing,
      reading: readingRound?.id ?? null,
      up: windowUp(),
      surfaced,
      views,
    };
    const spoke = speak(reading, said);
    if (!spoke) return;
    said = spoke.kept;
    process.stdout.write(`${spoke.line}\n`);
  }


  function captureWhenScanned(path: string, attempt = 0) {
    const ready = editing
      ? line && workflowReady
      : composing
      ? line && composerReady
          : browsing
            ? line && booksReady
            : pruning
              ? line && treesReady
              : paletting
              ? line && paletteReady
              : acting
              ? line && actionsReady
              : settling
              ? line && settingsReady
              : line && docReady && !showingEmpty;
    if (!ready && attempt < 40) {
      setTimeout(() => captureWhenScanned(path, attempt + 1), 250);
      return;
    }
    setTimeout(async () => {
      for (const [page, file] of [
        [lineView?.webContents, path],
        [docView?.webContents, path.replace(/(\.png)?$/, "-doc.png")],
        [trackerView?.webContents, path.replace(/(\.png)?$/, "-band.png")],
        [composing ? composerView?.webContents : null, path.replace(/(\.png)?$/, "-composer.png")],
        [browsing ? booksView?.webContents : null, path.replace(/(\.png)?$/, "-logs.png")],
        [pruning ? treesView?.webContents : null, path.replace(/(\.png)?$/, "-worktrees.png")],
        [paletting ? paletteView?.webContents : null, path.replace(/(\.png)?$/, "-palette.png")],
        [acting ? actionsView?.webContents : null, path.replace(/(\.png)?$/, "-actions.png")],
        [editing ? workflowView?.webContents : null, path.replace(/(\.png)?$/, "-workflow.png")],
        [settling ? settingsView?.webContents : null, path.replace(/(\.png)?$/, "-settings.png")],
        [readView?.webContents, path.replace(/(\.png)?$/, "-read.png")],
      ] as const) {
        if (page) await snap(page, file);
      }
      app.quit();
    }, 900);
  }

  function saidTo(page: WebContents): Said {
    return (step) => {
      if (!page.isDestroyed()) page.send("teardown:step", step);
    };
  }

  async function snap(page: WebContents, file: string, attempt = 0): Promise<void> {
    try {
      writeFileSync(file, (await page.capturePage()).toPNG());
    } catch (e) {
      if (attempt < 12) {
        await new Promise((done) => setTimeout(done, 400));
        return snap(page, file, attempt + 1);
      }
      process.stderr.write(`passe: ${file} not written: ${e instanceof Error ? e.message : String(e)}\n`);
    }
  }
}

function createMenu(commands: readonly RegisteredCommand[], run: (command: RegisteredCommand) => void) {
  if (process.platform !== "darwin") return Menu.setApplicationMenu(null);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { label: "Task", submenu: taskMenu(commands, run) },
      {
        label: "Edit",
        submenu: [{ role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }],
      },
      { label: "View", submenu: [{ role: "reload", accelerator: "" }, { role: "toggleDevTools" }] },
      { label: "Window", submenu: [{ role: "zoom" }, { type: "separator" }, { role: "front" }] },
    ]),
  );
}

function prCwds(line: Line): string[] {
  return [...line.sessions, ...line.parked, ...line.scheduled].map((one) => one.cwd);
}

function owners(line: Line): Owner[] {
  return line.sessions.map((s) => ({ sessionId: s.sessionId, task: taskOf(s.cwd) }));
}

function watchResponsive(view: WebContentsView, name: string): void {
  let since = 0;
  view.webContents.on("unresponsive", () => {
    since = Date.now();
    void recordSlow({ what: "unresponsive", view: name });
  });
  view.webContents.on("responsive", () => {
    if (since) void recordSlow({ what: "unresponsive", view: name, ms: Date.now() - since });
    since = 0;
  });
}

function argument(flag: string): string | undefined {
  const at = process.argv.indexOf(flag);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

type PreviewPage = { source: string; cwd?: string; log?: { id: string; owner?: string } };

type Read = { drawn: true } | { drawn: false; why: string };

type Served = RequestReader;

function serveRound(r: PastRequest): Promise<Served> {
  return requestSource()?.history?.serve(r.id, withoutSessionMarkers(toolEnv())) ?? Promise.resolve({ why: "No request reader enabled." });
}

function stopReader(child: ReaderProcess) {
  try {
    child.kill("SIGTERM");
  } catch {}
}

function failedDetail(dir: string): string {
  const path = join(dir, "failed.md");
  try { return readFileSync(path, "utf8").replace(/^# .*\n+/, "").trim(); }
  catch (e) { return `${tilde(path)} could not be read: ${e instanceof Error ? e.message : String(e)}`; }
}

function toolEnv(): NodeJS.ProcessEnv {
  return { ...process.env, PATH: searchPath() };
}

