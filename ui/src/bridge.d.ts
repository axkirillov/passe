type Agent = string;
type TaskAgent = string;
type ModelPick = import("../../src/models.ts").ModelPick;
type InboxItem = import("../../src/inbox-item.ts").InboxItem;
type Listed = import("../../src/inbox-item.ts").Listed;
type DoneItem = import("../../src/done-item.ts").DoneItem;
type InboxChanged = { ok: true } | { ok: false; why: string };

type Bucket = "needsYou" | "idle" | "working" | "noWindow";

type Step = {
  label: string;
  at?: number;
  running: boolean;
};

type Pr = { number: number; url: string };

type Ticket = { key: string; url: string };

type Session = {
  agent: Agent;
  driver?: string;
  sessionId: string;
  pid: number;
  cwd: string;
  named?: string;
  repo?: string;
  worktree: string;
  address?: string;
  pane?: string;
  pr?: Pr;
  ticket?: Ticket;
  relay?: { queued?: string; document?: string; since?: number; onScreen: boolean };
  status: string;
  first: boolean;
  steps: Step[];
  context?: number;
  model?: string;
  provider?: string;
  effort?: string;
  tooFull: boolean;
  parking?: boolean;
  scheduling?: boolean;
  waitStep?: { label: string; doing: string; menu: string };
  archiving?: boolean;
  bucket: Bucket;
  since?: number;
  detail: string;
  workflow?: { name: string; phase: string; status: string; why?: string };
  expo?: { dir: string; task: string; unrouted: boolean };
};

type Gone = {
  hostNotice?: boolean;
  sessionId: string;
  agent: string;
  cwd: string;
  repo?: string;
  worktree: string;
  status: string;
  seenAt: number;
  startedAt?: number;
  model?: string;
  provider?: string;
  why?: string;
  went?: string;
};

type Parked = {
  key: string;
  mode: "park" | "archive";
  cwd: string;
  agent: Agent;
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
  wake?: { command: string; waitingOn?: string } | { at: number };
  checkedAt?: number;
  readyAt?: number;
  workflowPhase?: string;
  workflow?: Session["workflow"];
  pr?: Pr;
  ticket?: Ticket;
};

type Line = {
  lineFilters?: import("../../src/line-filters.ts").LineFilter[];
  lineButtons?: import("../../src/plugins.ts").LineButtonFace[];
  sessions: Session[];
  onScreen?: import("../../src/line.ts").OnScreen;
  sender?: import("../../src/plugins.ts").LineSender;
  expos?: Session[];
  gone: Gone[];
  parked: Parked[];
  scheduled: Parked[];
  checkEveryMs?: number;
  scannedAt: number;
  readAge?: number;
  loading?: boolean;
  readProblem?: string;
};

type Archived = {
  key: string;
  cwd: string;
  agent: Agent;
  worktree: string;
  repo?: string;
  main: string;
  sessionId: string;
  log?: string;
  task?: string;
  branch?: string;
  head: string;
  stash?: string;
  stashRef?: string;
  archivedAt: number;
  note?: string;
};

type Relay = {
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

type Answer = {
  said?: string;
  unchanged?: boolean;
  cwd?: string;
  gone?: boolean;
};

type Read = { drawn: true } | { drawn: false; why: string };

type CommandId = import("../../src/palette.ts").CommandId;
type TaskHistory = import("../../src/task-history.ts").TaskHistory;
type TaskArtifact = import("../../src/artifacts.ts").TaskArtifact;
type LineNavigationState = import("../../src/plugins.ts").LineNavigationState;
type LineNavigationKeys = import("../../src/plugins.ts").LineNavigationKeys;
type LineNavigationKeyEvent = import("../../src/plugins.ts").LineNavigationKeyEvent;
type LineNavigationAction = import("../../src/plugins.ts").LineNavigationAction;

type Command = { id: CommandId; name: string; letter: string; says: string; was: string };

type LogPage = { title: string; depth: number; path: string };

type Shelf = { title: string | null; at: string | null; logPages: LogPage[] };

type Log = {
  id: string;
  path: string;
  entry?: string;
  parts: number;
  title?: string;
  task?: string;
  cwd?: string;
  gone?: boolean;
  session?: string;
  archived?: true;
  binnedAt?: number;
  writtenAt: number;
  text: string;
};

type Landed = "history" | "github" | "no" | "unknown" | "forgotten";

type Tree = {
  path: string;
  repo: string;
  name: string;
  branch?: string;
  head?: string;
  dirty: number;
  unpushed: number;
  committedAt: number;
  session?: string;
  parked: boolean;
  landed: Landed;
  pr?: number;
  finished: boolean;
};

type Pruned = { ok: true; note?: string } | { ok: false; why: string } | { changed: Tree };

type Started = { ok: true; dir: string } | { ok: false; why: string; dir?: string };

type WorkflowPhase = { name: string; agent: TaskAgent; model: string; effort: string; instruction: string };

type WorkflowFile = { name: string; file: string; phases?: WorkflowPhase[]; why?: string };

type WorkflowChoice = { name: string; phases: WorkflowPhase[] };

type ListedFile = { name: string; says?: string; why?: string };

type WorkflowPage = { kind: "workflow" | "theme" | "plugin"; entries: ListedFile[] };

type Problem = { text: string };

type SettingsFile = { key: string; title: string; path: string; lang: "json" | "yaml"; workflow?: string; says: string; body: string; problems?: Problem[] };

type Saved = { ok: true; unchanged?: boolean } | { ok: false; problems: Problem[] };

type RenamedFile = { ok: true; key: string; title: string; path: string; workflow: string } | { ok: false; why: string };

type Item = import("../../src/rowmenu.ts").Item;
type Act = import("../../src/rowmenu.ts").Act;

type Torn = { ok: true; note?: string } | { ok: false; why: string };

type Card = import("../../src/actions.ts").Card;
type Ready = import("../../src/actions.ts").Ready;
type ErrorReport = import("../../src/error-report.ts").ErrorReport;
type OfferedAction = import("../../src/plugins.ts").OfferedAction;

type Renamed = { ok: true; named?: string } | { ok: false; why: string };

type Woken = { ok: true; note: string } | { ok: false; why: string };

type Ended = { ok: true; note: string } | { ok: false; why: string };
type Brought = { ok: true; note: string } | { ok: false; why: string };

declare const passe: {
  modelCatalog: import("../../src/models.ts").Catalog | null;
  models(): import("../../src/models.ts").Catalog | null;
  openModels(): void;
  onLine(handler: (line: Line) => void): void;
  onSpend(handler: (usage: import("../../src/usage.ts").UsageSection[]) => void): void;
  focus(target: string): void;
  menu(sessionId: string): Promise<Item[]>;
  act(sessionId: string, act: Act): Promise<Torn | undefined>;
  onSay(handler: (words: string) => void): void;
  pressLineButton(id: string, group: string): Promise<Woken>;
  notify(words: string, bad?: boolean): void;
  onActivity(handler: (update: import("../../src/activity.ts").ActivityUpdate) => void): void;
  takeActivity(id: string, secondary: boolean, record?: string): void;
  dismissActivity(id: string): void;
  onTeardownStep(handler: (step: string) => void): void;
  rename(sessionId: string, name: string): Promise<Renamed>;
  groupMenuOpened(): void;
  menuClosed(): void;
  copy(text: string): void;
  onKeys(handler: (keyed: boolean) => void): void;
  releaseKeys(): void;
  lineNav?: {
    keys(state: LineNavigationState): LineNavigationKeys;
    press(event: LineNavigationKeyEvent, state: LineNavigationState): LineNavigationAction;
  };
  onMenuClose(handler: () => void): void;
  restore(sessionId: string): void;
  forget(sessionId: string): void;
  unpark(key: string, choice: ModelPick): Promise<Woken>;
  forgetParked(key: string): void;
  archiveParked(key: string): Promise<Woken>;
  parkScheduled(key: string, agent: Agent, sessionId: string): Promise<Woken>;
  wakeScheduled(key: string): Promise<Woken>;
  askWake(): void;
  parkedTask(key: string): Promise<Woken>;
  parkedLog(key: string): Promise<Woken>;
  openPr(sessionId: string): void;
  openParkedPr(key: string): void;
  openTicket(sessionId: string): void;
  openParkedTicket(key: string): void;
  endStray(sessionId: string): Promise<Ended>;
  reviveStray(sessionId: string): Promise<Brought>;
  palette: {
    onOpen(handler: (open: { commands: Command[] }) => void): void;
    run(id: CommandId): Promise<Read>;
    close(): void;
  };
  actions: {
    onOpen(handler: (card: Card, step?: import("../../src/actions.ts").Step) => void): void;
    run(sessionId: string, act: import("../../src/actions.ts").Lifecycle, offer?: number | string): Promise<{ ok: true } | { ok: false; why: string }>;
    onReady(handler: (ready: Ready[], how: { asked: boolean; fresh: boolean }) => void): void;
    decide(choices: import("../../src/actions.ts").WakeChoice[], until: number): Promise<Woken>;
    wake(key: string): Promise<Woken>;
    snooze(key: string, at: number): Promise<Woken>;
    close(): void;
  };
  errors: {
    act(reports: ErrorReport | ErrorReport[]): void;
    action(): Promise<OfferedAction | undefined>;
  };
  pane: {
    show(shown: boolean): void;
  };
  logPages: {
    onSet(handler: (page: Shelf) => void): void;
    show(path: string): Promise<Read>;
  };
  tasks: {
    log(id: string): Promise<Read>;
    focus(agent: Agent, sessionId: string): Promise<Read>;
    detail(id: string): Promise<(TaskHistory & { log?: Log }) | null>;
    read(id: string): Promise<Read>;
    artifact(name: string): Promise<Read>;
    restore(key: string, choice: ModelPick): Promise<Woken>;
    reopen(id: string, choice: ModelPick): Promise<Woken>;
    open(agent: Agent, sessionId: string): Promise<Woken>;
    park(agent: Agent, sessionId: string): Promise<Woken>;
    wake(agent: Agent, sessionId: string): Promise<Woken>;
    forget(key: string): Promise<Woken>;
    onBack(handler: () => void): void;
    back(): void;
  };
  usage: {
    list(): Promise<import("../../src/task-usage.ts").Usage>;
  };
  artifacts: {
    list(): Promise<TaskArtifact[]>;
    open(path: string): Promise<Read>;
  };
  logs: {
    onOpen(handler: (open: { task: string | null; mode: "tasks" | "artifacts" | "usage"; catalog: import("../../src/models.ts").Catalog | null }) => void): void;
    onClose(handler: () => void): void;
    list(): Promise<Log[]>;
    texts(ids: string[]): Promise<import("../../src/log-browser.ts").LogText[]>;
    relays(): Promise<Record<string, string>>;
    open(id: string): Promise<Read>;
    close(): void;
  };
  worktrees: {
    onOpen(handler: () => void): void;
    list(): Promise<Tree[]>;
    landed(): Promise<Tree[]>;
    tearDown(path: string): Promise<Pruned>;
    finish(path: string): Promise<Torn>;
    report(update: import("../../src/activity.ts").ActivityUpdate): void;
    close(back?: boolean): void;
  };
  workflow: {
    onOpen(handler: (page: WorkflowPage) => void): void;
    pick(kind: string, name: string, fresh: boolean): Promise<{ drawn: true } | { drawn: false; why: string }>;
    close(): void;
  };
  panels: {
    onTabs(handler: (tabs: import("../../src/panels.ts").Tab[]) => void): void;
    send(id: string, message: unknown): Promise<unknown>;
    onMessage(handler: (id: string, message: unknown) => void): void;
    openUrl(url: string): void;
  };
  done: {
    onItems(handler: (items: DoneItem[] | null) => void): void;
    open(id: string): void;
    openLink(id: string): void;
  };
  inbox: {
    onItems(handler: (items: Listed[]) => void): void;
    refresh(): Promise<void>;
    open(id?: string): void;
    openTicket(id: string): void;
    add(text: string): Promise<InboxChanged>;
    edit(id: string, text: string): Promise<InboxChanged>;
    remove(id: string): Promise<InboxChanged>;
    dirty(dirty: boolean): void;
  };
  task: {
    onOpen(handler: (open: { choice: ModelPick | null; workflows: WorkflowChoice[]; catalog: import("../../src/models.ts").Catalog | null; trouble: string | null; inbox: { items: InboxItem[]; focus: string | null } | null; keys?: Record<string, string[]>; mac?: boolean }) => void): void;
    openModels(): void;
    start(text: string, choice: ModelPick, workflow: string | null, fromInbox?: string | null, ...pictures: ArrayBuffer[]): Promise<Started>;
    suggestWorkflow(text: string): Promise<string | null>;
    instantWorkflow(text: string): Promise<string | null>;
    cancel(): void;
    onWarned(handler: (warned: boolean) => void): void;
  };
  settings: {
    onOpen(handler: (file: SettingsFile) => void): void;
    save(key: string, text: string): Promise<Saved>;
    rename(key: string, to: string): Promise<RenamedFile>;
    revisions(key: string): Promise<number[]>;
    revision(key: string, at: number): Promise<string>;
    close(): void;
  };
  askCard: {
    onSet(handler: (face: import("../../src/plugins.ts").AskCardFace) => void): void;
    onPlace(handler: (card: { x: number; y: number; width: number; height: number }) => void): void;
    headerHeight(height: number): void;
    press(buttonId: string): Promise<{ ok: true } | { ok: false; why: string }>;
  };
};
