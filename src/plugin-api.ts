export type Result = { ok: true; note: string; awaitsNote?: true; quiet?: true; left?: true } | { ok: false; why: string; uncertain?: true };

export type PluginSession = {
  agent: string;
  pid: number;
  sessionId: string;
  taskId?: string;
  cwd: string;
  name: string;
  named?: string;
  repo?: string;
  worktree: string;
  status: string;
  model?: string;
  provider?: string;
  effort?: string;
  machine?: string;
  record?: string;
  startedAt?: number;
  workflow?: { name: string; phase: string; status: string; why?: string };
};

export type ActivityWorker = { name: string; pane?: string };

export type ActivityUpdate = {
  id: string;
  title: string;
  state: "running" | "success" | "attention" | "offer" | "standing" | "tracked";
  icon?: string;
  target?: string;
  detail?: string;
  action?: string;
  secondaryAction?: string;
  actionRecord?: string;
  exclusiveAction?: boolean;
  pane?: string;
  error?: string;
  worker?: ActivityWorker;
  gone?: true;
  quiet?: true;
};

export type Activity = ActivityUpdate & { startedAt: number; updatedAt: number; dismissed: boolean };

export type ActivityStore = {
  update(item: ActivityUpdate): void;
  recent(): Activity[];
  live(): Activity[];
  dismiss(id: string): void;
  clearCompleted(): void;
};

export type ErrorReport = { title: string; detail: string; where: string; target?: string; error?: string; item?: string };

export type TaskStart = { request: string; worktree: string; repo: string; model?: string };
export type Started = { ok: true; worktree: string; dir: string; task: string; pane: string } | { ok: false; why: string };
export type PluginApi = { taskHome: string; startTask(start: TaskStart): Promise<Started> };
export type ErrorAction = { label: string; key?: string; run(reports: ErrorReport[], passe: PluginApi): Promise<Started> | Started };

export type PluginAskOptions = { kind: string; message: string; data?: unknown; declinedText?: string };
export type WorkflowOutcome = { ok: true; note: string } | { ok: false; why: string };
export type PhaseEnd = { ok: true; note: string; final: boolean } | { ok: false; why: string };
export type WorkflowCommands = {
  endPhase(message: string, next?: string): Promise<PhaseEnd>;
  retryTask(id: string): Promise<WorkflowOutcome>;
};
export type PluginCliApi = { taskHome: string; caller(): PluginSession; commandIn?(cwd: string, argv: string[]): { cwd: string; argv: string[] }; ask(options: PluginAskOptions): Promise<number>; workflows?: WorkflowCommands; restart?(asked: RestartAsk): Result };
export type RestartAsk = { label: string; message: string };
export type PluginCli = { name: string; summary: string; run(args: string[], passe: PluginCliApi): Promise<number> | number };

export type AskCardButton = { id: string; label: string; key?: string; tone?: "primary" | "default"; disabled?: boolean };
export type AskCardPrompt = { label: string; icon: "key" | "clock"; requester?: string; message: string; note?: string };
export type AskCardFace = {
  heading: string;
  subtitle?: string;
  subtitleKind?: "command";
  prompt?: AskCardPrompt;
  buttons: AskCardButton[];
  trouble?: string;
};
export type AskCardResult = { ok: true } | { ok: false; why: string };
export type AskCardRunResult = { ok: true; note: string } | { ok: false; why: string };
export type DiffReviewResult = { edited: true; diff: string } | { edited: false } | { error: string };
export type DiffReviewOptions = { content: string; name?: string; cwd?: string };
export type DiffReviewContext = { env: NodeJS.ProcessEnv; shown(source: string): void };
export type PluginDiffReview = { open(options: DiffReviewOptions, ctx: DiffReviewContext): Promise<DiffReviewResult> };
export type AskCardActivity = { title: string; detail: string; doneTitle: string; quiet?: true };
export type AskCardSession = { sessionId: string; cwd: string; worktree: string; named?: string };
export type EndTarget =
  | { kind: "ready" }
  | { kind: "successor"; id: string; label: string }
  | { kind: "moving" }
  | { kind: "unavailable" };
export type AskCardContext = {
  sessionId: string;
  file: string;
  data: unknown;
  taskHome: string;
  session(): Promise<AskCardSession | undefined>;
  update(face?: AskCardFace): void;
  decline(): Promise<AskCardResult>;
  queue(): Promise<AskCardResult>;
  complete(run: () => Promise<AskCardRunResult>, activity: AskCardActivity): Promise<AskCardResult>;
  openUrl(url: string): void;
  reviewDiff?(options: DiffReviewOptions): Promise<DiffReviewResult>;
  replyAndClose(text: string): Promise<AskCardResult>;
  text(): Promise<string | undefined>;
  endTarget(): EndTarget;
  endTask(seen: EndTarget): Promise<AskCardResult>;
};
export type AskCardInstance = {
  face(): AskCardFace;
  press(buttonId: string): Promise<AskCardResult> | AskCardResult;
  dispose?(): void;
};
export type PluginAskCard = { kind: string; wakeOnAnswer?: boolean; open(ctx: AskCardContext): AskCardInstance };

export type PluginActivityApi = {
  harnessEnabled(id: string): boolean;
  taskHome: string;
  linksErrors?: true;
  post(update: ActivityUpdate): void;
  settingsProblems(dir: string): string[];
};
export type HandledErrors = {
  reports: ErrorReport[];
  task: string;
  worktree: string;
  dir: string;
  pane: string;
};
export type PluginActivity = {
  onReady?(passe: PluginActivityApi): void;
  onStop?(passe: PluginActivityApi): void;
  onPost?(update: ActivityUpdate, passe: PluginActivityApi): ActivityUpdate | null | undefined;
  onAction?(id: string, passe: PluginActivityApi): void;
  onDismiss?(id: string, passe: PluginActivityApi): void;
  onErrorHandled?(event: HandledErrors, passe: PluginActivityApi): void;
  retryTaskDone?: boolean;
  onTaskDone?(event: { task: string; completionId: string }, passe: PluginActivityApi): void | Promise<void>;
};

export type IdleSession = { sessionId: string; worktree: string; workflow?: { name: string; phase: string; status: string } };
export type IdleNudge = { after: number; message: string };
export type IdleCheckApi = { taskHome: string };
export type PluginIdleCheck = { nudge(session: IdleSession, passe: IdleCheckApi): IdleNudge | undefined };

export type NamedPick = { model: string; effort: string };
export type PluginNamedPicks = { picks(settings: unknown): Readonly<Record<string, NamedPick>> };

export type ModelPrice = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };
export type PluginPrices = { prices(settings: unknown): Readonly<Record<string, ModelPrice>> };

export type Chord = { type: string; key: string; code?: string; meta?: boolean; control?: boolean; shift?: boolean; alt?: boolean };
export type LineNavigationGroup = { id: string; title: string; count: number; active: boolean };
export type LineNavigationRow = { key: string; ended: boolean };
export type LineNavigationState = { groups: LineNavigationGroup[]; rows: LineNavigationRow[] };
export type LineNavigationKeys = { groups?: Record<string, string>; rows?: Record<string, string> };
export type LineNavigationKeyEvent = { key: string; shift: boolean };
export type LineNavigationAction =
  | { kind: "group"; id: string; release?: boolean }
  | { kind: "row"; key: string; release?: boolean }
  | { kind: "release" }
  | { kind: "none" };
export type PluginLineNavigation = {
  chord(press: Chord, mac: boolean): boolean;
  keys(state: LineNavigationState): LineNavigationKeys;
  onKey(event: LineNavigationKeyEvent, state: LineNavigationState): LineNavigationAction;
};

export const lineFilterFields = ["group", "workflow.phase", "workflow.name", "status", "agent", "model"] as const;
export type LineFilterField = typeof lineFilterFields[number];
export type LineFilter = { field: LineFilterField; label: string; foldable: boolean };

export type OnScreen = { document?: string; task?: string; sessionId?: string; card?: string };
export type LineSender = { label: string; inlineGroup?: string };

export type EffortId = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type Model = { id: string; label: string; agent: string; spec: string; efforts: readonly EffortId[] };
export type SwitchGroup = { label: string; models: readonly string[] } | { label: string; aliases: readonly string[] };
export type LineSwitcher = (catalog: { models: readonly Model[]; aliases: readonly string[] }) => readonly SwitchGroup[];

export type ModelPick = { model: string; effort: EffortId; chrome?: true };
export type Catalog = { models: readonly Model[]; profiles?: HarnessModel[]; defaults: Record<string, string>; aliases?: Readonly<Record<string, ModelPick>> };

export type PullRequest = { number: number; url: string };
export type PullRequestOwner = { sessionId: string; taskId?: string; recordId?: string };
export type PluginPullRequests = (owner: PullRequestOwner, taskHome: string) => PullRequest[];
type LineLinks = { pr?: PullRequest; prs?: PullRequest[]; ticket?: { key: string; url: string } };

export type LineRequest = {
  hasDoneAsk?: true;
  onlyDoneAsk?: true;
  queued?: string;
  round?: string;
  document?: string;
  source?: string;
  since?: number;
  onScreen: boolean;
};

export type LineSession = PluginSession & LineLinks & {
  driver?: string;
  statusUpdatedAt?: number;
  startedAt?: number;
  address?: string;
  pane?: string;
  waitingFor?: string;
  request?: LineRequest;
  unread?: string[];
  first?: boolean;
  lastWords?: string;
  steps: Step[];
  context?: number;
  cacheLifeMs?: number;
  tooFull: boolean;
  childProcess?: boolean;
  backgroundJob?: boolean;
  restarting?: string;
  pendingRestart?: { flag: string; label: string; choice?: ModelPick; chrome?: true; with?: true; message?: string };
  moving?: string | ModelPick;
  handingOff?: string;
  parking?: boolean;
  scheduling?: boolean;
  waitStep?: WaitStep;
  archiving?: boolean;
  closing?: boolean;
  stalled?: "missing" | "ignored";
  bucket: LineBucket;
  since?: number;
  detail: string;
  expo?: { dir: string; task: string; unrouted: boolean; feedback?: boolean };
  unseen?: boolean;
  recordId?: string;
  host?: HostState;
  origin?: "launched" | "found";
};

export type LineGone = {
  sessionId: string;
  agent: string;
  cwd: string;
  name: string;
  repo?: string;
  worktree: string;
  status: string;
  seenAt: number;
  startedAt?: number;
  lastWords?: string;
  model?: string;
  provider?: string;
  effort?: string;
  why?: string;
  record?: string;
  went?: string;
  lostAt?: number;
  hostNotice?: boolean;
  pane?: string;
};

export type LineParked = LineLinks & {
  key: string;
  mode: "park" | "archive";
  cwd: string;
  agent: string;
  worktree: string;
  repo?: string;
  sessionId: string;
  pid: number;
  log?: string;
  askedAt: number;
  parkedAt?: number;
  note?: string;
  model?: string;
  provider?: string;
  effort?: string;
  wake?: object;
  message?: { text: string; from?: string };
  waitGroup?: string;
  waitText?: string;
  waitStalled?: string;
  checkedAt?: number;
  readyAt?: number;
  workflowPhase?: string;
  workflow?: PluginSession["workflow"];
};

export type LineBucket = "needsYou" | "idle" | "working" | "noWindow";
export type LineSessionView = { sessionId: string; bucket: LineBucket; request?: { round?: string } };
export type LineEntryView = { key: string; wake?: object; waitGroup?: string };
export type LineWaitGroupView = { id: string; title: string };
export type LineView = {
  sessions: readonly LineSessionView[];
  expos?: readonly { sessionId: string }[];
  gone: readonly { sessionId: string }[];
  parked: readonly LineEntryView[];
  scheduled: readonly LineEntryView[];
  waitGroups?: readonly LineWaitGroupView[];
};
export type LineRowRef = { kind: "session" | "expo" | "scheduled" | "parked" | "lost"; id: string };
export type LineGroup = { id: string; title: string; empty: string; leaveWhenEmpty?: boolean; rows: LineRowRef[] };
export type LineContribution = {
  groups?(line: LineView): LineGroup[];
  sender?(onScreen: OnScreen): LineSender | undefined;
};
export type PluginLine = {
  groups(line: LineView, additions?: readonly LineGroup[]): LineGroup[];
  filters?(): readonly LineFilter[];
  sender?(onScreen: OnScreen, caption?: LineSender): LineSender | undefined;
  navigation?(): PluginLineNavigation | undefined;
};

export type RowMenuItem =
  | { kind: "separator" }
  | { kind: "note"; label: string }
  | { kind: "act"; label: string; act: string; key?: string; checked?: boolean }
  | { kind: "submenu"; label: string; key?: string; checked?: boolean; items: RowMenuItem[] };
export type PluginRowActions = {
  session(row: LineSession, context: { waitingSteps: readonly WaitingAction[] }): RowMenuItem[];
  parked(row: LineParked): RowMenuItem[];
  expo?(row: LineSession): RowMenuItem[];
};

export type LineButtonFace = { id: string; label: string; group: string };
export type LineParkSkip = "left-group" | "in-transition";
export type LineParkResult = Result | { ok: false; why: string; skipped: LineParkSkip };
export type LineButtonRow = { worktree: string; park(): Promise<LineParkResult> };
export type LineButton = Omit<LineButtonFace, "id"> & { run(rows: readonly LineButtonRow[]): Result | Promise<Result> };

export type UsageFact = { label: string; value: string };
export type UsageQuota = { label: string; pct: number; notes?: string[]; estimate?: string; detail?: UsageFact };
export type UsageGroup = { label: string; style: "funding" | "additional"; rows: (UsageFact | UsageQuota)[] };
export type UsageSection = {
  name: string;
  why?: string;
  rows: (UsageQuota | UsageFact | UsageGroup)[];
  summary?: { parts: UsageFact[]; title: string };
};
export type UsageContext = { taskHome: string; models(): readonly { agent: string; spec: string }[] };
export type UsageWatch = { dispose(): void; modelsChanged?(): void };
export type UsageProvider = {
  read(ctx: UsageContext): Promise<{ text: string; hasValues: boolean }>;
  watch(ctx: UsageContext, publish: (sections: UsageSection[]) => void): UsageWatch;
};

export type DoneItem = { id: string; name: string; link?: { label: string; url: string }; task?: string; doneAt: number };
export type Completion = { completionId?: string; session: PluginSession; task?: string; doneAt: number };
export type DoneHistory = {
  list(taskHome: string): DoneItem[];
  record(event: Completion, taskHome: string): void;
  directory?(taskHome: string): string;
};

export type IssueLink = { label: string; url: string };
export type InboxItem = { issue?: IssueLink; id: string; text: string; addedAt: number; editedAt?: number };
export type Inbox = {
  list(): InboxItem[];
  add(text: string, timestampMs: number): InboxItem;
  remove(id: string, keepEdited?: boolean): boolean;
  rewrite(id: string, text: string): boolean;
};
export type InboxContext = { taskHome: string; inbox: Inbox };
export type InboxSyncContext = InboxContext & { openRequests(): string[]; manual?: boolean };
export type InboxSource = {
  issueLink?(context: { taskHome: string }, text: string): IssueLink | undefined;
  sync?(context: InboxSyncContext): Promise<boolean>;
  blocked?(context: InboxContext, items: InboxItem[]): string[];
  priority?(context: InboxContext, items: InboxItem[]): string[];
  take?(context: InboxContext, text: string): boolean;
};

export type PluginComposeCard = { page: string };

export type PaneSide = "left" | "right";
export type PaneSettings = { side: PaneSide; order: number; width: number; shown: boolean };
export type PluginPane = { page: string };

export type WaitingAsk = { file: string; sessionId: string; at: number; hidden: boolean; data?: unknown };
export type WaitingAsks = { asks: WaitingAsk[] };
export type PanelServeApi = {
  taskHome: string;
  send(message: unknown): void;
  openUrl(url: string): void;
  asks: {
    watch(kind: string, handler: (waiting: WaitingAsks) => void): Unsubscribe;
    open(kind: string, file: string): AskCardResult;
  };
};
export type PanelServer = { receive?(message: unknown): unknown; dispose?(): void };
export type PluginPanel = { id: string; title: string; serve?(api: PanelServeApi): PanelServer | void };

export type Unsubscribe = () => void;
export type ListedInboxItem = InboxItem & { onTop?: true; blocked?: true };
export type PanelApi = {
  count(n: number): void;
  hide(hidden: boolean): void;
  style(css: string): void;
  relativeTime(at: number, now: number): { element: HTMLTimeElement; update(now: number): void };
  send(message: unknown): Promise<unknown>;
  onMessage(handler: (message: unknown) => void): Unsubscribe;
  openUrl(url: string): void;
  focus(pane: string): void;
  activity: {
    store: ActivityStore;
    stableError(kind: string, text: string): string;
    onUpdate(handler: (update: ActivityUpdate) => void): Unsubscribe;
    onSay(handler: (words: string) => void): Unsubscribe;
    take(id: string, secondary: boolean, record?: string): void;
    dismiss(id: string): void;
    errorAction(): Promise<{ label: string; key?: string } | undefined>;
    act(reports: ErrorReport[]): void;
  };
  inbox: {
    headingOf(item: InboxItem): { title: string; ticket?: { key: string } };
    age(ms: number): string;
    onItems(handler: (items: ListedInboxItem[]) => void): Unsubscribe;
    open(id?: string): void;
    openTicket(id: string): void;
    refresh(): Promise<void>;
  };
  done: {
    onItems(handler: (items: DoneItem[] | null) => void): Unsubscribe;
    open(id: string): void;
    openLink(id: string): void;
  };
};
export type PanelMount = (element: HTMLElement, api: PanelApi) => void | (() => void);

type Said = { ok: true; note: string; quiet?: true } | { ok: false; why: string };
export type LinePayload = {
  sessions: LineSession[];
  expos?: LineSession[];
  gone: LineGone[];
  parked: LineParked[];
  scheduled: LineParked[];
  onScreen?: OnScreen;
  waitGroups?: LineWaitGroupView[];
  scannedAt: number;
  groups: LineGroup[];
  lineButtons?: LineButtonFace[];
  lineFilters?: LineFilter[];
  sender?: LineSender;
  readAge?: number;
  readProblem?: string;
  loading?: boolean;
};
export type LinePanelApi = {
  style(css: string): void;
  notify(words: string, bad?: boolean, quiet?: boolean): void;
  copy(text: string): void;
  focus(address: string): void;
  onLine(handler: (line: LinePayload) => void): Unsubscribe;
  onKeys(handler: (keyed: boolean) => void): Unsubscribe;
  releaseKeys(): void;
  lineNav?: {
    keys(state: LineNavigationState): LineNavigationKeys;
    press(event: LineNavigationKeyEvent, state: LineNavigationState): LineNavigationAction;
  };
  menu(sessionId: string): Promise<RowMenuItem[]>;
  parkedMenu(key: string): Promise<RowMenuItem[]>;
  openUrl(url: string): void;
  act(sessionId: string, act: string): Promise<{ ok: true; note?: string; quiet?: true } | { ok: false; why: string } | undefined>;
  rename(sessionId: string, name: string): Promise<{ ok: true; named?: string } | { ok: false; why: string }>;
  groupMenuOpened(): void;
  menuClosed(): void;
  onMenuClose(handler: () => void): Unsubscribe;
  models(): Catalog | null;
  openModels(): void;
  pressLineButton(id: string, group: string): Promise<Said>;
  endStray(sessionId: string): Promise<Said>;
  reviveStray(sessionId: string): Promise<Said>;
  restore(sessionId: string): void;
  forget(sessionId: string): void;
  unpark(key: string, choice: ModelPick, message?: string): Promise<Said>;
  forgetParked(key: string): void;
  archiveParked(key: string): Promise<Said>;
  parkScheduled(key: string, agent: string, sessionId: string): Promise<Said>;
  wakeScheduled(key: string, message?: string): Promise<Said>;
  askWake(): void;
  parkedTask(key: string): Promise<Said>;
  parkedLog(key: string): Promise<Said>;
};
export type LinePanelMount = (element: HTMLElement, api: LinePanelApi) => void | (() => void);

export type PluginPage = {
  send(channel: string, data?: unknown): void;
  on(channel: string, handler: (data: unknown) => unknown): void;
  focus(): void;
  close(): void;
  onClose(handler: () => void): void;
};

export type PluginTerminalOptions = { cwd?: string; title?: string };
export type PluginTerminal = {
  onExit(handler: (code: number) => void): void;
  close(): void;
};

export type SettingsProblem = { text: string; line?: number };
export type SettingsHint = { key: string; says: string };
export type SettingsAction = { id: string; label: string };
export type SettingsFile = {
  key: string;
  title: string;
  path: string;
  lang: "json" | "yaml";
  says: string;
  body: string;
  name?: string;
  actions: SettingsAction[];
  problems?: SettingsProblem[];
  hints?: SettingsHint[];
};
export type Saved = { ok: true; unchanged?: boolean } | { ok: false; problems: SettingsProblem[] };

export type SettingsEditorApi = {
  save(key: string, text: string): Promise<Saved>;
  check(key: string, text: string): Promise<SettingsProblem[]>;
  act(key: string, action: string, input?: unknown): Promise<unknown>;
  page(file: string): PluginPage;
  terminal(command: string, args: string[], options?: PluginTerminalOptions): PluginTerminal;
};

export type SettingsEditor = { open(file: SettingsFile, passe: SettingsEditorApi): void };

export type SettingsCheck = (value: unknown) => readonly string[] | Promise<readonly string[]>;

export type WorktreeReady = { worktree: string; main: string; machine?: string; how: "created" | "restored" | "rebuilt" };
export type WorktreeHook = { worktreeReady(event: WorktreeReady): void };

export type LaunchingSession = { harness: string; cwd: string; task?: string; resumed: boolean };
export type LaunchAddition = { flags?: readonly string[]; settings?: Record<string, unknown> };
export type LaunchHookApi = { taskHome: string; settings: unknown };
export type LaunchHook = { sessionLaunch(session: LaunchingSession, passe: LaunchHookApi): LaunchAddition | undefined };

export type CommandResult = { ok: true; note?: string } | { ok: false; why: string };
export type PaneServer = {
  sessions: Session[];
  refresh(): void;
  run: Runner;
  markLost(reason: string): void;
  undoLost(reason: string, cause: string): void;
  reopen(message: string): Promise<string[]>;
};

export type CommandApi = {
  confirm(message: string, detail: string, action: string): Promise<boolean>;
  paneServer(id: string): Promise<PaneServer>;
  taskHome: string;
  startTask(start: unknown): Promise<unknown>;
  post(update: ActivityUpdate): void;
  openPalette(): void;
};
export type PluginCommand = {
  id: string;
  name: string;
  says?: string;
  run(passe: CommandApi): CommandResult | void | Promise<CommandResult | void>;
};

export type PaletteEntry = { id: string; name: string; says: string; keys?: string[] };
export type PaletteChoice = { id: string; letter?: string };
export type PaletteTyping = "search" | "letters";
export type PluginPalette = {
  rows(commands: PaletteEntry[], settings: unknown): PaletteChoice[];
  typing?(settings: unknown): PaletteTyping;
};

export type Keymap = Record<string, string>;

export type OnMachine = { machine: string; inside: string };
export type Places = { root: string; repos: string };
export type RunOptions = { cwd?: string; env?: Record<string, string> };
export type MachineProvider = {
  onMachine(path: string): OnMachine | undefined;
  onMac(machine: string, inside: string): string;
  routeFor(repo: string): string | undefined;
  places(machine: string): Places;
  localPlaces(): Places;
  treeFor(repo: string, machine: string, repos?: string): { clone: string; root: string };
  cloneOnto(source: string, clone: string): void;
  gitArgv(dir: string, args: string[], git?: string, env?: Record<string, string>): [string, string[]];
  macLines(dir: string, output: string): string;
  makeFolder(path: string): void;
  existsThere(path: string): boolean | undefined;
  machineRunning(args: string, agent: string): string | undefined;
  machineOfPidDomain(domain: string | undefined): string | undefined;
  runWords(machine: string, argv: readonly string[], options?: RunOptions): string[];
  sessionEnv(machine: string): Record<string, string>;
  initialPrompt(machine: string): string | undefined;
  launchPrefix?(machine: string): string[];
};

export type PendingStart = {
  key: string;
  worktree: string;
  cwd: string;
  repo?: string;
  agent: string;
  sessionId: string;
  task?: string;
  note?: string;
  parkedAt?: number;
  wake?: unknown;
  wakeRevision?: string;
  waitRequest?: unknown;
  checkedAt?: number;
  readyAt?: number;
};
export type WaitingSession = PluginSession & {
  address?: string;
  recordId?: string;
  statusUpdatedAt?: number;
  cacheLifeMs?: number;
  backgroundJob?: boolean;
  request?: { round?: string; document?: string; hasDoneAsk?: true };
  restarting?: string;
  moving?: unknown;
  handingOff?: string;
  parking?: boolean;
  scheduling?: boolean;
  archiving?: boolean;
  closing?: boolean;
};
export type SendLater = (session: WaitingSession, text: string) => Promise<Sent>;
export type WaitStep = { label: string; doing: string; menu: string };
export type WaitStop = { how: "wait"; verb: string; message: string; asked: string; step: WaitStep; wake?: unknown; waitRequest?: unknown; requestId?: string };
export type WaitAsk = { how: "snooze"; at: number } | { how: "schedule"; condition: string } | { how: "until"; command: string; waitingOn: string; everyMs?: number };
export type WaitCheck = { now: number; busy?: Set<string>; records?: PendingStart[] };
export type WaitGroup = { id: string; title: string; print: string };
export type WakeDetail = { taskTitle?: string; handoff?: string; impact?: string; why?: string };

export type WaitTarget = { kind: "running"; session: WaitingSession } | { kind: "pending"; start: PendingStart };
export type WaitingSettings = { everySeconds: number; timeoutSeconds: number };
export type WakeCondition = {
  matches(wake: unknown): boolean;
  status(record: PendingStart): "waiting" | "ready" | "cancel";
  row(record: PendingStart): string;
  why(record: PendingStart): string;
  message(record: PendingStart): string;
  stopped?(record: PendingStart): string;
  abandoned?(record: PendingStart, session: WaitingSession): boolean;
  immediate?: boolean;
  interrupts?(record: PendingStart): boolean;
  offer?(api: WaitingApi, session: WaitingSession, asked: Set<string>, send: SendLater): Promise<boolean>;
};
export type WaitingApi = {
  taskHome: string;
  settings(): WaitingSettings;
  pending: {
    read(key: string): PendingStart | undefined;
    askedOf(session: WaitingSession): PendingStart | undefined;
    waiting(): PendingStart[];
    setWake(key: string, wake: unknown): PendingStart | undefined;
    clearWake(key: string): PendingStart | undefined;
    checked(key: string, at: number, ready: boolean, expected?: PendingStart): PendingStart | undefined;
    note(key: string): string | undefined;
  };
  taskTitle(path: string): string | undefined;
  isHarness(id: unknown): boolean;
  run(command: string, cwd: string, timeoutMs: number): Promise<boolean>;
  askToStop(session: WaitingSession, stop: WaitStop, send: SendLater, lookup?: unknown): Promise<Result>;
  askThisToStop(session: WaitingSession, stop: WaitStop, send: SendLater): Promise<Result>;
  endCaller(session: WaitingSession, note: string, wake?: unknown): Result;
  caller(): WaitingSession;
  find(names: readonly string[]): Promise<WaitTarget[]>;
  send: SendLater;
  readMessage(file: string): string;
  leaveLines(): string[];
};
export type WaitingStep = "snooze" | "schedule";
export type WaitingAction = { act: WaitingStep; label: string; says: string };
export type WaitingCard = { sessionId: string; cwd: string; title: string; meta: string; note?: string; actions: readonly WaitingAction[] };
export type WakeTarget = Pick<PendingStart, "key" | "agent" | "sessionId"> & { readyAt: number };
export type WakeChoice = WakeTarget & { wake: boolean };
export type ReadyStart = WakeTarget & WakeDetail & { title: string; meta: string; why: string; note?: string };
export type WaitingCardApi = {
  onOpen(handler: (card: WaitingCard, step: WaitingStep) => void): void;
  run(sessionId: string, act: WaitingStep, offer: number | string): Promise<{ ok: true } | { ok: false; why: string }>;
  onReady(handler: (ready: ReadyStart[], how: { asked: boolean; fresh: boolean }) => void): void;
  decide(choices: WakeChoice[], until: number): Promise<Result>;
  wake(key: string): Promise<Result>;
  snooze(key: string, at: number): Promise<Result>;
  park(key: string, agent: string, sessionId: string): Promise<Result>;
  close(): void;
};
export type PluginWaiting = {
  page?: string;
  steps?: readonly WaitingAction[];
  groups: readonly WaitGroup[];
  groupOf(record: PendingStart): string | undefined;
  printLine(record: PendingStart, now: number): string;
  rowText(record: PendingStart): string;
  stalledText(record: PendingStart, now: number): string | undefined;
  historyLabel(record: PendingStart): string;
  stopped(record: PendingStart): string;
  wokenBecause(record: PendingStart): string;
  abandoned(record: PendingStart, live: WaitingSession): boolean;
  startsAtOnce(record: PendingStart): boolean;
  askToWait(session: WaitingSession, ask: WaitAsk, send: SendLater, lookup?: unknown): Promise<Result>;
  check(run: WaitCheck): Promise<PendingStart[]>;
  snooze(key: string, at: number): Result;
  decideWakes(choices: unknown, until: unknown, available: readonly PendingStart[], wake: (key: string) => Result, snooze: (key: string, at: number) => Result): Result;
  wakeDetail(record: PendingStart): WakeDetail;
  askToScheduleLongWait(session: WaitingSession, asked: Map<string, number>, lastSeenOnRequest: Map<string, number>, send: SendLater): Promise<boolean>;
  offerPark(session: WaitingSession, asked: Set<string>, send: SendLater): Promise<boolean>;
  cli?: PluginCli;
};
export type WaitingPlugin = (passe: WaitingApi) => PluginWaiting;

export type PluginModule = {
  waiting?: WaitingPlugin;
  errorAction?: ErrorAction;
  cli?: PluginCli | PluginCli[];
  pullRequests?: PluginPullRequests;
  askCard?: PluginAskCard;
  diffReview?: PluginDiffReview;
  activity?: PluginActivity;
  idleCheck?: PluginIdleCheck;
  namedPicks?: PluginNamedPicks;
  prices?: PluginPrices;
  line?: PluginLine;
  rowActions?: PluginRowActions;
  lineButton?: LineButton;
  usage?: UsageProvider;
  doneHistory?: DoneHistory;
  inboxSource?: InboxSource;
  composeCard?: PluginComposeCard;
  pane?: PluginPane;
  panel?: PluginPanel;
  checkSettings?: SettingsCheck;
  commands?: PluginCommand[];
  palette?: PluginPalette;
  settingsEditor?: SettingsEditor;
};

export type ExpoTask = {
  dir: string;
  request: string;
  workflowOnly: boolean;
  workflowFile: string;
  sessions: readonly string[];
};
export type ExpoPick = { agent: string; spec: string; effort: string; interactive: boolean };
export type ExpoContext = {
  taskHome: string;
  fallback: ExpoPick;
  passeCommands: readonly string[];
  doneCardGuide: string;
};
export type ExpoPlan = ExpoPick & {
  folder: string;
  prompt: string;
  commands: readonly string[];
};
export type ExpoPlugin = {
  version: 1;
  id: string;
  plan(task: ExpoTask, passe: ExpoContext): ExpoPlan;
};

export type Pane = { target: string; pid?: number; cwd?: string; startedAt?: number; journalTranscript?: string };
export type Reading = { live: Set<string> | undefined; panes: Pane[]; takenAt?: number };
export type Sent = { ok: true } | { ok: false; why: string; uncertain?: true };
export type Respawned = { ok: true; address: string } | { ok: false; why: string };
export type Runner = (args: string[], cwd?: string) => string;
export type Runners = Record<string, Runner | undefined>;
export type PaneLaunch = { session: string; window: string; cwd: string; env: Record<string, string>; command: string; alongside: boolean; sized: boolean };
export type Multiplexer = {
  hasSession(name: string): boolean;
  launch(launch: PaneLaunch): string;
  tag(address: string, name: string, value: string): void;
  paneExists(address: string): boolean;
  panePid(address: string): number | undefined;
  screen(address: string): string;
  bringForward(from: string, to: string): void;
  closePane(address: string): void;
  closeSession(name: string): void;
  windowPane(session: string, window: string): string;
};
export type GuestBoot = { machineId: string; bootId: string };
export type LaunchTrace = { stage?: string; exitCode?: number; signal?: string; error?: string };
export type HostState = {
  guestBoot?: GuestBoot;
  phase: "unknown-run" | "started" | "ready" | "stopping" | "ended" | "launch-error" | "outcome-unknown";
  pid?: number; ready?: boolean; exitCode?: number; signal?: number | null; reason?: string; stop?: string;
  launch?: LaunchTrace;
  machineProblem?: string;
};
export type HostSupport = { state: "current" } | { state: "outdated"; why: string } | { state: "unreachable"; why: string };
export type HostUpdate = { ok: true } | { ok: false; why: string };
export type HostScreen = { cols: number; rows: number; ansi: string };
export type HostEvent = { seq: number; type: "snapshot" | "state" | "screen"; screen?: HostScreen; state?: HostState };
export type Viewer = { close(): void; input(data: string): void; resize(cols: number, rows: number): void };
export type RunAdapter = {
  kind: "run";
  sendMessage?(address: string, text: string): Promise<Sent>;
  allocate(cwd: string): string;
  allocateAsync?(cwd: string): Promise<string>;
  inspect(address: string): HostState;
  inspectAsync?(address: string, signal: AbortSignal): Promise<HostState>;
  sealLaunch?(address: string): HostState;
  launch(address: string, cwd: string, argv: string[], env: Record<string, string>): HostState;
  launchAsync?(address: string, cwd: string, argv: string[], env: Record<string, string>): Promise<HostState>;
  stop(address: string): boolean;
  stopAsync?(address: string): Promise<boolean>;
  attach(address: string, event: (e: HostEvent) => void, disconnected: (note: string) => void): Viewer;
  hostSupport?(machine: string): Promise<HostSupport>;
  updateHost?(machine: string, source: string, release: string): Promise<HostUpdate>;
};
export type Paste = { steps: string[][]; run: Runner; runLater: (args: string[]) => Promise<string> };
export type PaneAdapter = {
  run?: Runner;
  kind: "pane";
  guest: boolean;
  panes(run?: Runner): Multiplexer;
  session(address: string): string;
  focus(address: string): void;
  stop(address: string): boolean;
  respawn(address: string, command: string, cwd: string): Respawned;
  read(): Reading | undefined;
  readAsync(signal?: AbortSignal): Promise<Reading | undefined>;
  paste(address: string, file: string, text: string): Paste;
};
export type Adapter = PaneAdapter | RunAdapter;
export type AdapterContext = {
  hostAddress(id: string, machine?: string): string;
  hostLocation(address: string): { id: string; machine?: string };
  hostDetail(state: HostState): string;
  hostLive(state: HostState): boolean;
  searchPath(path?: string): string;
  taskHome(): string;
  onMachine(path: string): OnMachine | undefined;
  runWords(machine: string, argv: readonly string[], options?: RunOptions): string[];
  sessionEnv(machine: string): Record<string, string>;
  machineStateEnv(machine: string, env: Record<string, string>): Record<string, string>;
  launchPrefix(machine: string): string[];
  withoutSessionMarkers(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
  unsettingSessionMarkers(command: readonly string[]): string[];
  forgetPanes(): void;
  quote(word: string): string;
};
export type MultiplexerPlugin = { version: 1; id: string; create(context: AdapterContext): Adapter };

export type HarnessModel = {
  id: string;
  label: string;
  effortFlag: string;
  efforts: string[];
  pattern: string;
  chrome?: boolean;
  explicitDefault?: boolean;
  badge?: readonly (readonly [string, string])[];
  maker?: string;
  requireModel?: boolean;
  aliases?: Record<string, string>;
};
export type Spec = { argv: string[]; env: Record<string, string> };
export type PluginSkillDir = { name: string; pluginDir: string; skillsDir: string; manifest?: boolean };
export type LaunchDirs = { extensions?: readonly string[]; agent: string; extra?: readonly PluginSkillDir[] };
export type Launch = {
  role: "session" | "expo";
  model?: string;
  effort?: string;
  flags: readonly string[];
  settings?: readonly Record<string, unknown>[];
  sessionId?: string;
  resume?: string;
  message?: string;
  interactive: boolean;
  commands?: readonly string[];
  record?: string;
  dirs: LaunchDirs;
  taskHome: string;
  sessionsDir: string;
  stateDir: string;
};
export type SessionRecord = {
  agent?: string;
  pid: number;
  sessionId: string;
  cwd: string;
  name?: string;
  status?: string;
  kind?: string;
  tmux?: string;
  waitingFor?: string;
  statusUpdatedAt?: number;
  startedAt?: number;
  pidDomain?: string;
  file: string;
  seenAt: number;
  machine?: string;
  live?: boolean;
};
export type Step = { label: string; at?: number; running: boolean };
export type Tail = {
  lastWords?: string;
  spokeAt?: number;
  steps: Step[];
  context?: number;
  model?: string;
  provider?: string;
  effort?: string;
  cacheLifeMs?: number;
};
export type Turn = { start: number; end: number };
export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };
export type ModelCount = { tokens: Tokens; recordedCost?: number };
export type TranscriptCount = Record<string, ModelCount>;
export type HarnessUpdates = {
  label: string;
  every: number;
  check(env: NodeJS.ProcessEnv): Promise<ActivityUpdate | undefined>;
  run(env: NodeJS.ProcessEnv): Promise<{ ok: true; detail: string } | { ok: false; why: string }>;
};
export type HarnessHost = {
  agentDir(): string;
  recordDir(id: string): string;
  mainCheckout(repo: string): string;
  onMachine(path: string): OnMachine | undefined;
  insidePath(path: string): string;
  machinePath(key: string, machine: string): string;
  withoutSessionMarkers(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
  condense(text: string): string;
  labelOf(name: string, input: Record<string, unknown>, cwd: string): string;
  when(stamp: string | undefined): number | undefined;
  addTo(into: Tokens, more: Tokens): Tokens;
  lines(text: string): string[];
  noTokens(): Tokens;
  number(value: unknown): number;
};

export type HarnessPlugin = {
  bind?(api: HarnessHost): void;
  version: 1;
  model: HarnessModel;
  resumeBy: "id" | "transcript";
  beforeWorktree?(target: { machine?: string; taskHome: string; run(argv: string[]): Promise<string> }): Promise<void>;
  launch(request: Launch): Spec;
  matches(args: string): boolean;
  sessionsDir?(): string;
  stateDir?(): string;
  trust?(cwd: string, expo: boolean): void;
  defaultModel?(): { provider: string; model: string } | undefined;
  resumeArgument?(args: string): string | undefined;
  legacyOwners?: string[];
  legacyAgent?: string;
  legacySessionsDir?(): string;
  legacyStateDir?(): string;
  legacyEffortFlag?: string;
  machineCommand?: string;
  records?(): SessionRecord[];
  transcriptFile?(sessionId: string, cwd: string): string;
  tail?(file: string, cwd: string): Tail;
  forget?(session: { pid: number; record?: string; machine?: string }): void;
  dropProjectLink?(worktree: string): void;
  turns?(cwds: string[], since: number): Turn[];
  count?(text: string): TranscriptCount;
  additionalTranscripts?(path: string): string[];
  prepareSkills?(staging: string, name: string): void;
  usageContext?(): Record<string, string>;
  updates?: HarnessUpdates;
  legacyDefault?: boolean;
  apiError?(text: string): string | undefined;
  env?(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
  probe?: { list: string[] } | { args(spec: string): string[]; label: string };
};

export type NewSessionKind = "start" | "handoff" | "wake" | "reopen";

export type NewSession = {
  kind: NewSessionKind;
  task?: string;
  transcripts?: string;
  workflow: boolean;
  note?: string;
  said?: string;
  unread?: string;
};

export type SessionPluginContext = { taskHome: string };

export type HandoffPlugin = {
  version: 1;
  id: string;
  prompt(session: NewSession, passe: SessionPluginContext): string;
  request(before: string, passe: SessionPluginContext): string;
};

export type NewLog = { title: string; request?: string };

export type TaskLog = { dir: string; artifacts: string };

export type LogPlugin = {
  version: 1;
  id: string;
  newLog(task: NewLog, passe: SessionPluginContext): Record<string, string>;
  prompt(log: TaskLog, passe: SessionPluginContext): string;
  beforeLeaving(passe: SessionPluginContext): string;
};

export type Agent = string;
export type TaskAgent = string;
export type Session = LineSession;
export type Identity = Pick<Session, "pid" | "sessionId" | "address" | "cwd" | "agent">;
export type Owner = Omit<Identity, "pid">;
export type ParkedRow = Owner & { workflowPhase?: string; workflow?: Session["workflow"] };
export type Line = { sessions: Session[]; gone: LineGone[]; scheduled: ParkedRow[]; parked: ParkedRow[] };
export type Condition = { match: string; command?: string; output?: string };
export type FirstLaunch = LaunchAttempt & { task: string; record: string; detail: string; exited?: true; grouped?: true; replacement?: string };
export type Ticked = Result & { stuck?: { round: string; since: number } };

export type Probe = {
  list(agent: string, command: string[]): Promise<Set<string> | { why: string }>;
  ask(agent: string, spec: string, command: string[]): Promise<string | null>;
};

export type WorkflowTransitions = {
  retire(round: string, source: Identity, target: Session, forward: boolean): Promise<Result>;
  advance(round: string, index: number, source: Session): Promise<Result>;
};

export type RecordState = "starting" | "live" | "leaving" | "parked" | "archived" | "ended" | "lost";
export type RecordIntent = "park" | "schedule" | "archive" | "close" | "handoff" | "move" | "restart";
export type RecordStep = "asked" | "noted" | "successor-ready" | "closed";
export type RecordBy = "window" | "command" | "session" | "check";
export type RecordDifference = "not-in-scan" | "unreported" | "pane-gone" | "worktree-gone" | "scan-differs" | "report-differs";

export type RecordLeaving = { intent: RecordIntent; step: RecordStep; askedAt: number; deadline: number; by: RecordBy; detail?: Record<string, unknown> };

export type RecordRun = {
  worktree: string;
  machine?: string;
  pane?: string;
  hostExit?: HostState;
  wake?: { key: string; fingerprint: string; choice: ModelPick };
  guestBoot?: HostState["guestBoot"];
  expectedExit?: true;
  pid?: number;
  processStartedAt?: number;
  startedAt: number;
};

export type WorkflowSessionRecord = {
  version: 1;
  id: string;
  origin: "launched" | "found";
  agent: Agent;
  harnessId?: string;
  transcript?: string;
  task?: string;
  previous?: string;
  handedToHarness?: string;
  model?: string;
  effort?: string;
  state: RecordState;
  since: number;
  reason?: string;
  leaving: RecordLeaving | null;
  run: RecordRun;
  runs: number;
  reporting?: boolean;
  leftPane?: string;
  differences?: Partial<Record<RecordDifference, number>>;
  dismissed?: number;
  restoreProblem?: string;
};

export type WorkflowSessions = {
  timeout: number;
  validate(cwd: string): string;
  sessions(): Session[];
  received(session: Session, prompt: string): boolean;
  handoff(source: Session, options: { advance?: boolean; retireAfterTurn?: boolean; expectedPhase?: ExpectedHandoff }): Promise<Result>;
  launch(request: {
    cwd: string;
    agent: Agent;
    flags?: string[];
    log?: string;
    message?: string;
    launchId?: string;
    source?: Session;
    requireNew?: boolean;
    targeted?(pane: string): void;
  }): Promise<{ ok: true; session: Session; reused: boolean } | { ok: false; why: string }>;
  retire(source: Identity, target: Session, forward?: boolean): Result;
  window(pending: { cwd: string; id: string }): string | undefined;
  closeUnstarted(target: string, harness: () => Agent): void;
  recordSuccessor(round: string, log: string, source: Identity, target: Session): void;
  recordRetired(log: string, source: Identity, target: Session): void;
  leftOpen(target: Session, why: string): Result;
  awayWorktrees(): Map<string, "parked" | "archived" | "binned">;
  sameRun(session: Identity, owner?: Identity): boolean;
};

export type WorkflowHost = {
  stamped(name: string): boolean;
  taskOf(cwd: string): string;
  harnessOf(choice: TaskAgent | ModelPick): Agent;
  atomic(file: string, text: string, durable?: boolean): void;
  heldByRequest(session: Session): boolean;
  heldForAnswer(session: Session): boolean;
  heldForHandoff(session: Session): boolean;
  conditionProblem(value: unknown): { why: string; key?: string } | undefined;
  fit(condition: Condition, text: string): Promise<{ at: number; checks: number } | undefined>;
  problems(uses: { who: string; agent: string; spec: string }[], saved: { agent: string; spec: string }[], probe: Probe): Promise<SettingsProblem[]>;
  preparedMessage(session: Pick<Session, "agent" | "sessionId">): string | undefined;
  saveMessage(session: Pick<Session, "agent" | "sessionId">, message: string): void;
  exitConfirmed(record: WorkflowSessionRecord): boolean;
  firstLaunchUpdates(launches: readonly FirstLaunch[], reported: Map<string, FirstLaunch>): ActivityUpdate[];
  lockFolder(folder: string, name: string, what: string): () => void;
  lockFolderAsync(folder: string, name: string, what: string): Promise<() => Promise<void>>;
  betweenTurns(session: Session): boolean;
  profile(id: string): HarnessModel | undefined;
  requireProfile(id: string): HarnessModel;
  validHarnessId(id: unknown): id is string;
  harnesses(): ReadonlyMap<string, HarnessPlugin>;
  resumeFlags(agent: string, flags?: readonly string[]): string[];
  flagValue(flags: readonly string[], name: string): string | undefined;
  claimed(task: string): string | undefined;
  roundFor(task: string): string | undefined;
  reloadModels(): void;
  catalog(): object | null;
  defaultModelId(agent?: string): string;
  modelAlias(name: string): ModelPick | undefined;
  modelAliases(): string[];
  modelFor(id: string): Model;
  readonly models: readonly Model[];
  logDir(id: string): string;
  logsDir(): string;
  taskRounds(): string;
  requestOf(id: string): string;
  roundDir(id: string): string;
  roundIdOf(round: string): string;
  roundIds(strict?: boolean): string[];
  workflowDir(id: string): string;
  workflowsDir(): string;
  leftPaneOf(session: Identity): string | undefined;
  canSealHostLaunch(address: string): boolean;
  isHost(address?: string): boolean;
  matches(session: Owner, owner?: Owner): boolean;
  allRecords(): WorkflowSessionRecord[];
  recordsAt(worktree: string, among?: readonly WorkflowSessionRecord[]): WorkflowSessionRecord[];
  readStateText(path: string, now?: number): string;
  moveIn(from: string, to: string): boolean;
  yaml(text: string): {
    errors: readonly { message: string; line?: number }[];
    warnings: readonly { message: string; line?: number }[];
    line(path: (string | number)[]): number;
    value(): unknown;
  };
  stringify(value: unknown): string;
};

export type Renamed = { ok: true; file: string } | { ok: false; why: string };
export type Kept = { ok: true } | { ok: false; why: string };
export type Resumed = Kept;

export type Phase = { name: string; agent: TaskAgent; model: string; effort: string; instruction: string };
export type Workflow = { name: string; file: string; phases: Phase[]; suggestWhen?: Condition };
export type Entry = Omit<Workflow, "phases"> & { phases?: Phase[]; why?: string };
export type WorkflowRow = { id: string; round: string; status: string; pending?: { target?: string } };
export type WorkflowInventory<R = WorkflowRow> = {
  workflows: R[];
  replacements?: Record<string, string>;
  resumable?: Record<string, string>;
};
export type Recovery = { release(): void; ready(session: Session): void };
export type RetirementPlan = Pick<FirstLaunchRun, "waitingFor" | "ended"> & { stateFile: string };
export type WorkflowActivity<Run = WorkflowRow> = {
  runs: readonly Run[];
  launches: readonly FirstLaunch[];
  first: Map<string, FirstLaunch>;
  replacements?: Record<string, string>;
  resumable?: Record<string, string>;
  heldAddresses?: ReadonlySet<string>;
};

export type Harness = Session["agent"];

export type WorkflowStart = {
  name: string;
  first: { agent: Harness; model?: string; effort?: string };
  requiresText: boolean;
  admits(text: string): Promise<string | undefined>;
  create(round: string, log: string): void;
};

export type StartingRun = {
  routed(expo: Identity): void;
  failed(why: string): void;
};

export type LaunchAttempt = { round: string; cwd: string; pane: string; expo?: Identity };

export type FirstLaunchRun = {
  log: string;
  admit(expo: Identity): string | undefined;
  agent(): Harness;
  waitingFor(attempt: LaunchAttempt): boolean;
  launch(expo: Identity, cwd: string, message: string): { agent: Harness; flags: string[]; prompt: string; launchId?: string };
  targeted(pane: string): void;
  failed(why: string): void;
  ready(session: Session): void;
  settled(): void;
  ended(): void;
};

export type ExpectedHandoff = { round: string; index: number };
export type HandoffRun = Pick<FirstLaunchRun, "log" | "targeted" | "ready"> & {
  round: string;
  advancing: boolean;
  agent(): Harness;
  launch(cwd: string, message: string, chosen?: { agent: Harness; flags: string[] }): ReturnType<FirstLaunchRun["launch"]>;
  settled(afterTurn: boolean): void;
  failed(why: string, beforeLaunch: boolean): void;
  retired(): void;
  release(): void;
};

export type WorkflowTick<Run = WorkflowRow> = {
  sessions: Session[];
  current(): boolean;
  candidates?: readonly Run[];
  sessionsReadAt: number;
  transitions?: WorkflowTransitions;
};

export type WorkflowsApi = {
  taskHome: string;
  sessions: WorkflowSessions;
  probe: Probe;
  shown(path: string): string;
  post(update: ActivityUpdate): void;
  refresh(): void;
  resume(round: string, record: string): Promise<Resumed>;
};

export type WorkflowSettings = {
  says: string;
  path(name: string, passe: WorkflowsApi): string;
  read(name: string, passe: WorkflowsApi): { text: string } | { why: string };
  blank(passe: WorkflowsApi): string;
  check(body: string, saved: string | null, passe: WorkflowsApi): Promise<SettingsProblem[]>;
  lint?(body: string, passe: WorkflowsApi): SettingsProblem[];
  hints?(passe: WorkflowsApi): SettingsHint[];
  save(name: string, body: string, passe: WorkflowsApi): Kept;
  rename(from: string, to: string, passe: WorkflowsApi): Renamed;
  revisions(name: string, passe: WorkflowsApi): number[];
  revision(name: string, at: unknown, passe: WorkflowsApi): Promise<string>;
};

export type PluginWorkflows<Run extends WorkflowRow = WorkflowRow> = {
  bind(host: WorkflowHost): void;
  definition(round: string): string | undefined;
  lock(round: string): () => void;
  migrate(): void;
  inventory(names: string[]): WorkflowInventory<Run>;
  wake(round: string, from: Owner): Recovery | undefined;
  woken(from: Owner, to: Session): void;
  recover(round: string, from: Owner, exited: boolean): Promise<Recovery | undefined>;
  exited(round: string, records: () => readonly WorkflowSessionRecord[]): WorkflowSessionRecord | undefined;
  retire(round: string, replacement: string): RetirementPlan | undefined;
  choose(session: Session, choice: { agent: Agent; flags: string[] }): void;
  archive(session: Session, finish: boolean): boolean;
  history(round: string): Session["workflow"];
  handoff(source: Session, advance: boolean, expected: ExpectedHandoff | undefined, passe: WorkflowsApi): HandoffRun | undefined;
  canRetire(round: string, source: Identity, target: Session, passe: WorkflowsApi): boolean;
  tick(input: WorkflowTick<Run>, passe: WorkflowsApi): Promise<Ticked[]>;
  endPhase(source: Session, note: string, next: string | undefined, passe: WorkflowsApi): Promise<PhaseEnd>;
  retry(round: string, target: string | undefined, passe: WorkflowsApi): WorkflowOutcome;
  list(passe: WorkflowsApi): Entry[];
  start(name: string, passe: WorkflowsApi): WorkflowStart;
  starting(round: string, passe: WorkflowsApi): StartingRun | undefined;
  firstLaunch(round: string, passe: WorkflowsApi): FirstLaunchRun | undefined;
  line<L extends Line>(line: L, runs: readonly Run[] | undefined, passe: WorkflowsApi): L;
  activity(input: WorkflowActivity<Run>, passe: WorkflowsApi): ActivityUpdate[];
  act(id: string, secondary: boolean, record: unknown, passe: WorkflowsApi): boolean;
  dismiss(id: string, passe: WorkflowsApi): boolean;
  reset?(): void;
  settings: WorkflowSettings;
};

export type PasseInit = {
  readonly home: string;
  use(folder: string, settings?: unknown): void;
};

export type QueuedRequest = {
  name: string;
  at: number;
  pid: number;
  client?: number;
  rank: "top" | "normal";
  id?: string;
  source?: string;
  session?: string;
  task?: string;
  url?: string;
};
export type PastRequest = {
  id: string;
  dir: string;
  title?: string;
  document: string;
  task?: string;
  taskPath?: string;
  openedAt: number;
  answeredAt?: number;
  unseen?: boolean;
};
export type RequestAnswer = { said?: string; unchanged?: boolean; cwd?: string; gone?: boolean };
export type ReaderProcess = { kill(signal: "SIGTERM"): boolean };
export type RequestReader = { url: string; child: ReaderProcess } | { why: string };
export type RequestSource = {
  queue: {
    list(): QueuedRequest[];
    read(): Promise<QueuedRequest[]>;
    title(id: string): string;
    marked?(task: string): boolean;
    flip?(task: string): void;
  };
  session?: {
    directories?(): Record<string, string>;
    env?(id: string): Record<string, string>;
    usage?(): Record<string, string>;
  };
  presence?: {
    file(): string;
    hold(): () => void;
    closed(url: string | null): void;
    touch(): void;
    owns(argv: readonly string[]): boolean;
  };
  history?: {
    list(beat?: () => void, strict?: boolean): PastRequest[];
    sliced(pause: () => Promise<void>, beat?: () => void): Promise<PastRequest[]>;
    filedUnder(wanted: (path: string) => boolean): PastRequest[];
    answer(id: string): RequestAnswer;
    from(id: string): string | null;
    serve(id: string, env: NodeJS.ProcessEnv): Promise<RequestReader>;
    rounds(task: string): { id: string; at: Date }[];
    tasksDir(): string;
  };
  replies?: {
    unread(continuation: string, open: string[], spokeAt?: number): string[];
    prompt(ids: string[]): string | undefined;
    acceptedAt(id: string): number | undefined;
  };
  timing?: {
    queue(windows: {start: number; end: number}[]): {id: string; opened: number; end: number}[];
    details(id: string): { draft?: string; opened?: number; accepted?: number; abandoned?: number };
  };
};
