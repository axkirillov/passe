import { contextBridge, ipcRenderer } from "electron";

import type { Agent, TaskChoice } from "./agent.ts";
import type { DoneItem } from "./done-item.ts";
import type { InboxItem, Listed } from "./inbox-item.ts";
import type {
  AskCardFace,
  LineNavigationAction,
  LineNavigationKeyEvent,
  LineNavigationKeys,
  LineNavigationState,
} from "./plugins.ts";
import { catalog, configureModels, defaultModelId, defaultPick, modelPick, type Catalog, type ModelPick } from "./models.ts";

configureModels(ipcRenderer.sendSync("models:get"));

contextBridge.exposeInMainWorld("passe", {
  modelCatalog: catalog(),
  models(): Catalog | null {
    return ipcRenderer.sendSync("models:get");
  },
  openModels() {
    ipcRenderer.send("models:open");
  },
  onLine(handler: (line: unknown) => void) {
    ipcRenderer.on("line", (_event, line) => handler(line));
    ipcRenderer.send("line:want");
  },
  onSpend(handler: (spend: unknown) => void) {
    ipcRenderer.on("spend", (_event, spend) => handler(spend));
    ipcRenderer.send("spend:want");
  },
  focus(target: string) {
    ipcRenderer.send("line:focus", target);
  },
  menu(sessionId: string) {
    return ipcRenderer.invoke("line:menu", sessionId);
  },
  act(sessionId: string, act: string) {
    return ipcRenderer.invoke("line:act", sessionId, act);
  },
  pressLineButton(id: string, group: string) {
    return ipcRenderer.invoke("line:button", id, group);
  },
  notify(words: string, bad = false) {
    ipcRenderer.send("activity:say", words, bad);
  },
  onActivity(handler: (update: import("./activity.ts").ActivityUpdate) => void) {
    ipcRenderer.on("line:activity", (_event, update: import("./activity.ts").ActivityUpdate) => handler(update));
  },
  takeActivity(id: string, secondary: boolean, record?: string) {
    ipcRenderer.send("activity:take", id, secondary, record);
  },
  dismissActivity(id: string) {
    ipcRenderer.send("activity:dismiss", id);
  },
  onSay(handler: (words: string) => void) {
    ipcRenderer.on("line:say", (_event, words: string) => handler(words));
  },
  onTeardownStep(handler: (step: string) => void) {
    ipcRenderer.on("teardown:step", (_event, step: string) => handler(step));
  },
  rename(sessionId: string, name: string) {
    return ipcRenderer.invoke("line:rename", sessionId, name);
  },
  groupMenuOpened() {
    ipcRenderer.send("line:groupMenuOpened");
  },
  menuClosed() {
    ipcRenderer.send("line:menuClosed");
  },
  copy(text: string) {
    ipcRenderer.send("clipboard:write", text);
  },
  onKeys(handler: (keyed: boolean) => void) {
    ipcRenderer.on("line:keys", (_event, keyed: boolean) => handler(keyed));
  },
  releaseKeys() {
    ipcRenderer.send("line:release");
  },
  lineNav: {
    keys(state: LineNavigationState): LineNavigationKeys {
      return ipcRenderer.sendSync("line:navKeys", state);
    },
    press(event: LineNavigationKeyEvent, state: LineNavigationState): LineNavigationAction {
      return ipcRenderer.sendSync("line:navPress", event, state);
    },
  },
  askWake() {
    ipcRenderer.send("scheduled:ask");
  },
  onMenuClose(handler: () => void) {
    ipcRenderer.on("line:menuClose", () => handler());
  },
  restore(sessionId: string) {
    ipcRenderer.send("line:restore", sessionId);
  },
  forget(sessionId: string) {
    ipcRenderer.send("line:forget", sessionId);
  },
  unpark(key: string, choice: ModelPick) {
    const picked = modelPick(choice);
    if (!picked) return Promise.resolve({ ok: false, why: "choose a supported model and effort." });
    return ipcRenderer.invoke("parked:unpark", key, picked);
  },
  forgetParked(key: string) {
    ipcRenderer.send("parked:forget", key);
  },
  archiveParked(key: string) {
    return ipcRenderer.invoke("parked:archive", key);
  },
  parkScheduled(key: string, agent: Agent, sessionId: string) {
    return ipcRenderer.invoke("scheduled:park", key, agent, sessionId);
  },
  wakeScheduled(key: string) {
    return ipcRenderer.invoke("scheduled:wake", key);
  },
  parkedTask(key: string) {
    return ipcRenderer.invoke("parked:task", key);
  },
  parkedLog(key: string) {
    return ipcRenderer.invoke("parked:log", key);
  },
  openPr(sessionId: string) {
    ipcRenderer.send("line:openPr", sessionId);
  },
  openParkedPr(key: string) {
    ipcRenderer.send("parked:openPr", key);
  },
  openTicket(sessionId: string) {
    ipcRenderer.send("line:openTicket", sessionId);
  },
  openParkedTicket(key: string) {
    ipcRenderer.send("parked:openTicket", key);
  },
  endStray(sessionId: string) {
    return ipcRenderer.invoke("stray:end", sessionId);
  },
  reviveStray(sessionId: string) {
    return ipcRenderer.invoke("stray:revive", sessionId);
  },
  palette: {
    onOpen(handler: (open: unknown) => void) {
      ipcRenderer.on("palette:open", (_event, open: unknown) => handler(open));
    },
    run(id: string) {
      return ipcRenderer.invoke("palette:run", id);
    },
    close() {
      ipcRenderer.send("palette:close");
    },
  },
  actions: {
    onOpen(handler: (card: unknown, step: "snooze" | "schedule" | undefined) => void) {
      ipcRenderer.on("actions:open", (_event, card: unknown, step: unknown) => handler(card, step === "snooze" || step === "schedule" ? step : undefined));
    },
    run(sessionId: string, act: string, offer?: unknown) {
      return ipcRenderer.invoke("actions:run", sessionId, act, offer);
    },
    onReady(handler: (ready: unknown, how: unknown) => void) {
      ipcRenderer.on("actions:ready", (_event, ready: unknown, how: unknown) => handler(ready, how));
    },
    decide(choices: import("./actions.ts").WakeChoice[], until: number) {
      return ipcRenderer.invoke("actions:decide", choices, until);
    },
    wake(key: string) {
      return ipcRenderer.invoke("actions:wake", key);
    },
    snooze(key: string, at: number) {
      return ipcRenderer.invoke("actions:snooze", key, at);
    },
    close() {
      ipcRenderer.send("actions:close");
    },
  },
  errors: {
    act(reports: import("./error-report.ts").ErrorReport | import("./error-report.ts").ErrorReport[]) {
      ipcRenderer.send("errors:act", reports);
    },
    action(): Promise<import("./plugins.ts").OfferedAction | undefined> {
      return ipcRenderer.invoke("errors:action");
    },
  },
  logPages: {
    onSet(handler: (page: unknown) => void) {
      ipcRenderer.on("logPages:set", (_event, page: unknown) => handler(page));
    },
    show(path: string) {
      return ipcRenderer.invoke("logPages:show", path);
    },
  },
  worktrees: {
    onOpen(handler: () => void) {
      ipcRenderer.on("worktrees:open", () => handler());
    },
    list() {
      return ipcRenderer.invoke("worktrees:list");
    },
    landed() {
      return ipcRenderer.invoke("worktrees:landed");
    },
    tearDown(path: string) {
      return ipcRenderer.invoke("worktrees:tearDown", path);
    },
    finish(path: string) {
      return ipcRenderer.invoke("worktrees:finish", path);
    },
    report(update: import("./activity.ts").ActivityUpdate) {
      ipcRenderer.send("worktrees:activity", update);
    },
    close(back = true) {
      ipcRenderer.send("worktrees:close", back);
    },
  },
  tasks: {
    log(id: string) {
      return ipcRenderer.invoke("tasks:log", id);
    },
    focus(agent: string, sessionId: string) {
      return ipcRenderer.invoke("tasks:focus", agent, sessionId);
    },
    detail(id: string) {
      return ipcRenderer.invoke("tasks:detail", id);
    },
    read(id: string) {
      return ipcRenderer.invoke("tasks:read", id);
    },
    artifact(name: string) {
      return ipcRenderer.invoke("tasks:artifact", name);
    },
    restore(key: string, choice: ModelPick) {
      const picked = modelPick(choice);
      if (!picked) return Promise.resolve({ ok: false, why: "choose a supported model and effort." });
      return ipcRenderer.invoke("tasks:restore", key, picked);
    },
    reopen(id: string, choice: ModelPick) {
      const picked = modelPick(choice);
      if (!picked) return Promise.resolve({ ok: false, why: "choose a supported model and effort." });
      return ipcRenderer.invoke("tasks:reopen", id, picked);
    },
    open(agent: Agent, sessionId: string) {
      return ipcRenderer.invoke("tasks:open", agent, sessionId);
    },
    park(agent: Agent, sessionId: string) {
      return ipcRenderer.invoke("tasks:park", agent, sessionId);
    },
    wake(agent: Agent, sessionId: string) {
      return ipcRenderer.invoke("tasks:wake", agent, sessionId);
    },
    forget(key: string) {
      return ipcRenderer.invoke("tasks:forget", key);
    },
    onBack(handler: () => void) {
      ipcRenderer.on("tasks:back", () => handler());
    },
    back() {
      ipcRenderer.send("tasks:back");
    },
  },
  artifacts: {
    list() {
      return ipcRenderer.invoke("artifacts:list");
    },
    open(path: string) {
      return ipcRenderer.invoke("artifacts:open", path);
    },
  },
  usage: {
    list() {
      return ipcRenderer.invoke("usage:list");
    },
  },
  logs: {
    onOpen(handler: (open: { task: string | null; mode: "tasks" | "artifacts" | "usage"; catalog: Catalog | null }) => void) {
      ipcRenderer.on("logs:open", (_event, open: unknown) => {
        const said = (open ?? {}) as { task?: unknown; mode?: unknown; catalog?: unknown };
        configureModels(said.catalog ?? null);
        handler({ task: typeof said.task === "string" ? said.task : null, mode: said.mode === "artifacts" || said.mode === "usage" ? said.mode : "tasks", catalog: catalog() });
      });
    },
    onClose(handler: () => void) {
      ipcRenderer.on("logs:closed", () => handler());
    },
    list() {
      return ipcRenderer.invoke("logs:list");
    },
    texts(ids: string[]) {
      return ipcRenderer.invoke("logs:texts", ids);
    },
    relays() {
      return ipcRenderer.invoke("logs:relays");
    },
    open(id: string) {
      return ipcRenderer.invoke("logs:show", id);
    },
    close() {
      ipcRenderer.send("logs:close");
    },
  },
  workflow: {
    onOpen(handler: (page: unknown) => void) {
      ipcRenderer.on("workflow:open", (_event, page: unknown) => handler(page));
    },
    pick(kind: string, name: string, fresh: boolean) {
      return ipcRenderer.invoke("workflow:pick", kind, name, fresh);
    },
    close() {
      ipcRenderer.send("workflow:close");
    },
  },
  settings: {
    onOpen(handler: (file: unknown) => void) {
      ipcRenderer.on("settings:open", (_event, file: unknown) => handler(file));
    },
    onAsked(handler: (said: unknown) => void) {
      ipcRenderer.on("settings:asked", (_event, said: unknown) => handler(said));
    },
    save(key: string, text: string) {
      return ipcRenderer.invoke("settings:save", key, text);
    },
    rename(key: string, to: string) {
      return ipcRenderer.invoke("settings:rename", key, to);
    },
    revisions(key: string) {
      return ipcRenderer.invoke("settings:revisions", key);
    },
    revision(key: string, at: number) {
      return ipcRenderer.invoke("settings:revision", key, at);
    },
    close() {
      ipcRenderer.send("settings:close");
    },
  },
  ask: {
    onOpen(handler: (open: { title: string; editor: string }) => void) {
      ipcRenderer.on("ask:open", (_event, open: unknown) => {
        const { title, editor } = (open ?? {}) as { title?: unknown; editor?: unknown };
        handler({ title: typeof title === "string" ? title : "", editor: typeof editor === "string" ? editor : "" });
      });
    },
    send(text: string) {
      return ipcRenderer.invoke("ask:send", text);
    },
    cancel() {
      ipcRenderer.send("ask:cancel");
    },
  },
  askCard: {
    onSet(handler: (face: AskCardFace) => void) {
      ipcRenderer.on("askCard:set", (_event, face) => handler(face));
    },
    onPlace(handler: (card: { x: number; y: number; width: number; height: number }) => void) {
      ipcRenderer.on("askCard:place", (_event, card) => handler(card));
    },
    headerHeight(height: number) {
      ipcRenderer.send("askCard:headerHeight", height);
    },
    press(buttonId: string) {
      return ipcRenderer.invoke("askCard:press", buttonId);
    },
  },
  done: {
    onItems(handler: (items: DoneItem[] | null) => void) {
      ipcRenderer.on("done:items", (_event, items: DoneItem[] | null) => handler(items));
      ipcRenderer.send("done:want");
    },
    open(id: string) {
      ipcRenderer.send("done:open", id);
    },
    openLink(id: string) {
      ipcRenderer.send("done:openLink", id);
    },
  },
  inbox: {
    onItems(handler: (items: Listed[]) => void) {
      ipcRenderer.on("inbox:items", (_event, items: Listed[]) => handler(items));
      ipcRenderer.send("inbox:want");
    },
    refresh() {
      return ipcRenderer.invoke("inbox:refresh");
    },
    open(id?: string) {
      ipcRenderer.send("inbox:open", id);
    },
    openTicket(id: string) {
      ipcRenderer.send("inbox:openTicket", id);
    },

    add(text: string) {
      return ipcRenderer.invoke("inbox:add", text);
    },
    edit(id: string, text: string) {
      return ipcRenderer.invoke("inbox:edit", id, text);
    },
    remove(id: string) {
      return ipcRenderer.invoke("inbox:remove", id);
    },
    dirty(dirty: boolean) {
      ipcRenderer.send("compose:dirty", dirty);
    },
  },
  task: {
    onOpen(handler: (open: { choice: ModelPick | null; workflows: unknown[]; catalog: Catalog | null; trouble: string | null; inbox: { items: InboxItem[]; focus: string | null } | null }) => void) {
      ipcRenderer.on("compose:open", (_event, open: unknown) => {
        const said = (open ?? {}) as { choice?: unknown; workflows?: unknown; catalog?: unknown; trouble?: unknown; inbox?: { items: InboxItem[]; focus: string | null } | null };
        configureModels(said.catalog ?? null);
        const loaded = catalog();
        const trouble = loaded ? null : typeof said.trouble === "string" ? said.trouble : "Passe has no model catalog.";
        handler({ choice: loaded ? modelPick(said.choice) ?? defaultPick(defaultModelId()) : null, workflows: Array.isArray(said.workflows) ? said.workflows : [], catalog: loaded, trouble, inbox: said.inbox ?? null });
      });
    },
    openModels() {
      ipcRenderer.send("compose:models");
    },
    start(text: string, agent: TaskChoice, workflow: string | null, fromInbox: string | null = null, ...pictures: ArrayBuffer[]) {
      return ipcRenderer.invoke("compose:start", text, agent, workflow, fromInbox, ...pictures);
    },
    suggestWorkflow(text: string): Promise<string | null> {
      return ipcRenderer.invoke("compose:suggestWorkflow", text);
    },
    instantWorkflow(text: string): Promise<string | null> {
      return ipcRenderer.invoke("compose:instantWorkflow", text);
    },
    cancel() {
      ipcRenderer.send("compose:cancel");
    },
    onWarned(handler: (warned: boolean) => void) {
      ipcRenderer.on("compose:warn", (_event, warned) => handler(!!warned));
    },
  },
});
