import { actionOf, keyLabel, type ActionKeys } from "../../src/keymap.ts";
import { headingOf, type InboxItem } from "../../src/inbox-item.ts";
import { pictureLimit, supportedPicture, unsupportedPicture } from "../../src/task-pictures.ts";

import { ago } from "../../ui/src/say.ts";
import { configureModels, defaultModelId, defaultPick, effortLabel, modelFor } from "../../src/models.ts";
import { detailOf, kindOf, matching, nameOf, opening, picks, same, settle, steppedEffort, type Flow, type Pick } from "../../ui/src/picks.ts";
import { isActionKey, markedLabel, offerFix, showAction } from "../../ui/src/fix-line.ts";
import { hitsOf } from "../../ui/src/hits.ts";
import { makerMark, makerOf } from "../../ui/src/maker.ts";

const field = document.getElementById("text") as HTMLTextAreaElement;
const trouble = document.getElementById("trouble")!;
offerFix(trouble, "New task (⌘N)", markedLabel);
const scrim = document.getElementById("scrim")!;
const card = document.getElementById("card")!;
const cancelKey = document.getElementById("cancel");
const discardKey = document.getElementById("discard")!;
const howPick = document.getElementById("how-pick")!;
const howMark = document.getElementById("how-mark");
const startButton = document.getElementById("start") as HTMLButtonElement | null;
const picker = document.getElementById("picker");
const saveButton = document.getElementById("save") as HTMLButtonElement | null;
const startListedButton = document.getElementById("start-listed") as HTMLButtonElement | null;
const howName = document.getElementById("how-name")!;
const howDetail = document.getElementById("how-detail")!;
const queryShown = document.getElementById("query")!;
const list = document.getElementById("list")!;
const fix = document.getElementById("fix")!;
const openModels = document.getElementById("models")!;
const label = document.getElementById("label")!;
const total = document.getElementById("total")!;
const inboxList = document.getElementById("inbox")!;
const previews = document.getElementById("pictures")!;
openModels.addEventListener("click", () => passe.task.openModels());

type Step = "write" | "pick" | "inbox";

let starting: symbol | null = null;
let workflows: Flow[] = [];
let all: Pick[] = picks([]);
let picked: Pick | null = null;
let opened: Pick | null = null;
let byHand = false;
let proposed = false;
let shown: Pick[] = [];
let on = 0;
let query = "";
let missing: string | null = null;
let keys: ActionKeys = {};
let mac = true;
let step: Step = "write";
let inbox: InboxItem[] = [];
let at = -1;
let editing: string | null = null;
let single: string | null = null;
let fromInbox: string | null = null;
const draft = { text: "", pictures: [] as File[] };
let writing = draft;
const previewUrls: string[] = [];
let proposedFor: string | null = null;
let proposing: Promise<void> | null = null;
const instants = new Map<string, Promise<string | null>>();
const suggestions = new Map<string, Promise<string | null>>();

passe.task.onOpen((open) => {
  keys = open.keys ?? {};
  mac = open.mac ?? true;
  drawKeys();
  configureModels(open.catalog);
  starting = null;
  writing = open.inbox ? { text: "", pictures: [] } : draft;
  field.value = writing.text;
  drawPictures();
  workflows = open.workflows;
  all = picks(workflows);
  byHand = false;
  proposed = false;
  proposedFor = null;
  proposing = null;
  instants.clear();
  suggestions.clear();
  opened = open.choice ? settle(all, opening(open.choice, open.task)) : null;
  picked = null;
  if (opened) all = all.map((known) => (same(known, opened!) ? opened! : known));
  shown = all;
  on = 0;
  query = "";
  if (opened) select(opened);
  go("write");
  missing = open.trouble;
  fromInbox = null;
  editing = null;
  inbox = open.inbox?.items ?? [];
  at = open.inbox?.focus ? inbox.findIndex((item) => item.id === open.inbox!.focus) : -1;
  single = at >= 0 ? inbox[at]!.id : null;
  card.toggleAttribute("data-single", Boolean(single));
  if (open.inbox) go("inbox");
  drawInbox();
  card.toggleAttribute("data-missing", Boolean(missing));
  if (missing) showMissing(missing);
  else hideTrouble();
  sayWarned(false);
  grow();
  field.focus();
  if (!open.inbox && !missing) void propose();
});

passe.task.onWarned(sayWarned);

passe.inbox.onItems((items) => {
  const on = inbox[at]?.id;
  inbox = items;
  if (single && step === "inbox" && !inbox.some((item) => item.id === single)) return passe.task.cancel();
  if (on) {
    const still = inbox.findIndex((item) => item.id === on);
    at = still >= 0 ? still : Math.min(at, inbox.length - 1);
  }
  if (editing && !inbox.some((item) => item.id === editing)) editing = null;
  drawInbox();
});

function act<A extends string>(e: KeyboardEvent, among: readonly A[]): A | undefined {
  return actionOf({ key: e.key, code: e.code, meta: e.metaKey, control: e.ctrlKey, shift: e.shiftKey, alt: e.altKey }, keys, among, mac);
}

function typed(e: KeyboardEvent): boolean {
  return !e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1;
}

function labelOf(actions: string): string {
  return actions.split(" ").map((action) => keys[action]?.[0]).filter((spec): spec is string => Boolean(spec)).map((spec) => keyLabel(spec, mac)).join("");
}

function drawKeys(): void {
  for (const kbd of Array.from(document.querySelectorAll<HTMLElement>("kbd[data-keys]"))) {
    kbd.textContent = labelOf(kbd.dataset.keys ?? "");
    kbd.parentElement?.toggleAttribute("data-unbound", !kbd.textContent);
  }
  const models = keys.models?.[0];
  if (models) marked(openModels as HTMLButtonElement, "Open plugin settings", keyLabel(models, mac));
  else openModels.textContent = "Open plugin settings";
}

document.addEventListener("keydown", (e) => {
  if (!missing) return;
  const action = act(e, ["cancel", "models"] as const);
  if (action === "cancel") return passe.task.cancel();
  if (action === "models") openModels.click();
  else if (typed(e) && isActionKey(e.key.toLowerCase())) fix.click();
  else return;
  e.preventDefault();
});

scrim.addEventListener("mousedown", () => {
  if (step === "pick") go("write");
  else passe.task.cancel();
});

card.addEventListener("mousedown", (e) => {
  if (step === "pick" && !howPick.contains(e.target as Node)) go("write");
});

picker?.addEventListener("mousedown", (e) => e.preventDefault());

field.addEventListener("paste", (event) => {
  const data = event.clipboardData;
  if (!data || step !== "write" || missing || starting || data.types.includes("text/plain")) return;
  const files = Array.from(data.files).filter(file => file.type.startsWith("image/"));
  if (!files.length) return;
  event.preventDefault();
  if (!files.every(file => supportedPicture(file.type))) return showTrouble({ why: unsupportedPicture });
  const why = pictureLimit([...writing.pictures, ...files].map(file => file.size));
  if (why) return showTrouble({ why });
  writing.pictures.push(...files);
  hideTrouble();
  drawPictures();
  previews.scrollLeft = previews.scrollWidth;
});

function drawPictures(): void {
  for (const url of previewUrls) URL.revokeObjectURL(url);
  previewUrls.length = 0;
  previews.replaceChildren(...writing.pictures.map((file, i) => {
    const item = document.createElement("div");
    const image = document.createElement("img");
    image.alt = `Pasted picture ${i + 1}`;
    image.src = URL.createObjectURL(file);
    previewUrls.push(image.src);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "action";
    remove.title = `Remove picture ${i + 1}`;
    remove.setAttribute("aria-label", remove.title);
    remove.textContent = "×";
    remove.addEventListener("click", () => removePicture(i));
    item.append(image, remove);
    return item;
  }));
  drawStart();
}

function removePicture(index: number): void {
  if (starting) return;
  writing.pictures.splice(index, 1);
  drawPictures();
  hideTrouble();
  field.focus();
}

field.addEventListener("input", () => {
  grow();
  if (step === "write") writing.text = field.value;
  drawStart();
  drawSave();
  if (step === "inbox") passe.inbox.dirty(Boolean(field.value.trim()));
  else void propose();
  if (!missing) hideTrouble();
});

field.addEventListener("mousedown", () => {
  if (step === "inbox" && single && !editing) return;
  if (step === "inbox") return land(-1);
  if (step !== "write") go("write");
});

howPick.addEventListener("click", () => {
  if (starting) return;
  go(step === "pick" ? "write" : "pick");
  field.focus();
});

startButton?.addEventListener("click", () => {
  if (starting) return;
  field.focus();
  void start();
});

saveButton?.addEventListener("click", () => {
  field.focus();
  saveToInbox();
});

startListedButton?.addEventListener("click", () => {
  const item = inbox[at];
  field.focus();
  if (item) startFromInbox(item);
});

field.addEventListener("keydown", (e) => {
  if (missing) return;
  if (step === "inbox") return onInbox(e);
  if (step === "write") return onWriting(e);
  onPicking(e);
});

function onWriting(e: KeyboardEvent): void {
  const action = act(e, ["start", "newline", "hold", "cancel", "erase"] as const);
  if (action === "erase") {
    if (field.value || !writing.pictures.length || e.repeat || e.isComposing) return;
    e.preventDefault();
    return removePicture(writing.pictures.length - 1);
  }
  if (!action) return;
  if (action === "newline") {
    if (e.key !== "Enter") newline(e);
    return;
  }
  e.preventDefault();
  if (action === "cancel") return passe.task.cancel();
  if (starting) return;
  if (action === "hold") return go("pick");
  void start();
}

function newline(e: KeyboardEvent): void {
  e.preventDefault();
  field.setRangeText("\n", field.selectionStart, field.selectionEnd, "end");
  field.dispatchEvent(new Event("input"));
}

function onPicking(e: KeyboardEvent): void {
  const picking = act(e, ["start", "cancel", "up", "down", "less", "more", "erase", "hold"] as const);
  if (!picking) {
    if (!typed(e)) return;
    e.preventDefault();
    return find(query + e.key);
  }
  e.preventDefault();
  if (picking === "hold") return;
  if (picking === "cancel") return go("write");
  if (picking === "up") return move(on - 1);
  if (picking === "down") return move(on + 1);
  if (picking === "erase") return find(query.slice(0, -1));
  const row = shown[on];
  if (!row) return;
  if (picking === "start") return take(row);
  if ("model" in row) retune(steppedEffort(row, picking === "more" ? 1 : -1));
}

function find(next: string): void {
  query = next;
  shown = matching(workflows, all, query);
  on = 0;
  drawList();
}

function move(next: number): void {
  if (!shown.length) return;
  on = (next + shown.length) % shown.length;
  drawList();
}

function retune(pick: Pick): void {
  all = all.map((known) => (same(known, pick) ? pick : known));
  shown = shown.map((known) => (same(known, pick) ? pick : known));
  drawList();
}

function take(pick: Pick): void {
  byHand = true;
  proposed = false;
  retune(pick);
  select(pick);
  go("write");
  field.focus();
}

function onInbox(e: KeyboardEvent): void {
  if (at < 0) return onInboxField(e);
  const listing = act(e, ["start", "up", "down", "remove", "edit"] as const);
  const write = !listing && typed(e);
  if (single && (write || listing === "up" || listing === "down")) return e.preventDefault();
  if (write) return land(-1);
  if (!listing) return;
  e.preventDefault();
  if (listing === "up") return land(at - 1);
  if (listing === "down") return land(at + 1);
  const item = inbox[at];
  if (!item) return;
  if (listing === "start") return startFromInbox(item);
  if (listing === "edit") return beginEdit(item);
  void changed(passe.inbox.remove(item.id)).then((ok) => {
    if (ok && single) passe.task.cancel();
  });
}

function onInboxField(e: KeyboardEvent): void {
  const intent = act(e, ["down", "hold", "start"] as const);
  if (intent === "down" && inbox.length && field.selectionStart === field.value.length) {
    e.preventDefault();
    return land(0);
  }
  if (intent === "hold") return e.preventDefault();
  if (intent !== "start") return;
  e.preventDefault();
  saveToInbox();
}

function saveToInbox(): void {
  const text = field.value.trim();
  if (!text) return;
  const saving = editing;
  void changed(saving ? passe.inbox.edit(saving, text) : passe.inbox.add(text)).then((ok) => {
    if (!ok) return;
    editing = null;
    field.value = "";
    passe.inbox.dirty(false);
    grow();
    if (single) land(inbox.findIndex((item) => item.id === single));
    else drawInbox();
  });
}

function land(next: number): void {
  at = Math.max(-1, Math.min(inbox.length - 1, next));
  if (at < 0) field.focus();
  drawInbox();
  const row = inboxList.children[at];
  if (row instanceof HTMLElement) row.scrollIntoView({ block: "nearest" });
}

function beginEdit(item: InboxItem): void {
  editing = item.id;
  field.value = item.text;
  passe.inbox.dirty(true);
  grow();
  land(-1);
  field.setSelectionRange(field.value.length, field.value.length);
}

function startFromInbox(item: InboxItem): void {
  fromInbox = item.id;
  editing = null;
  field.value = item.text;
  passe.inbox.dirty(true);
  grow();
  drawInbox();
  byHand = false;
  go("write");
  void propose();
}

function remembered(answers: Map<string, Promise<string | null>>, text: string, ask: (text: string) => Promise<string | null>): Promise<string | null> {
  const known = answers.get(text);
  if (known) return known;
  const asking = ask(text).catch(() => {
    answers.delete(text);
    return null;
  });
  answers.set(text, asking);
  return asking;
}

function propose(): Promise<void> {
  const text = field.value;
  if (text !== proposedFor) {
    proposedFor = text;
    proposing = proposal(text);
  }
  return proposing ?? Promise.resolve();
}

async function proposal(text: string): Promise<void> {
  if (byHand) return;
  const settled = remembered(suggestions, text, (asked) => passe.task.suggestWorkflow(asked));
  offer(text, await remembered(instants, text, (asked) => passe.task.instantWorkflow(asked)));
  void settled.then((workflow) => offer(text, workflow));
}

function offer(text: string, workflow: string | null): void {
  if (byHand || field.value !== text) return drawHow();
  if (workflow) {
    proposed = true;
    return select({ workflow });
  }
  if (proposed && opened) {
    proposed = false;
    return select(opened);
  }
  drawHow();
}

async function changed(change: Promise<{ ok: true } | { ok: false; why: string }>): Promise<boolean> {
  const done = await change;
  if (done.ok) {
    hideTrouble();
    return true;
  }
  showTrouble({ why: done.why });
  return false;
}

function drawInbox(): void {
  const listing = step === "inbox";
  label.textContent = listing ? (editing ? "inbox · editing" : single ? "inbox item" : "inbox") : "new task";
  total.textContent = listing && inbox.length && !single ? String(inbox.length) : "";
  field.placeholder = listing ? "Something for later" : "What needs doing?";
  field.setAttribute("aria-label", listing ? "Inbox item" : "Task");
  card.toggleAttribute("data-listed", listing && at >= 0);
  inboxList.toggleAttribute("data-hidden", !listing);
  drawSave();
  if (!listing) return inboxList.replaceChildren();
  if (!inbox.length) {
    const quiet = document.createElement("div");
    quiet.className = "quiet";
    quiet.textContent = "nothing saved for later";
    return inboxList.replaceChildren(quiet);
  }
  inboxList.replaceChildren(...inbox.filter((item) => !single || item.id === single).map((item) => {
    const i = inbox.indexOf(item);
    const row = document.createElement("div");
    row.className = "row";
    row.dataset.inbox = item.id;
    if (i === at) row.setAttribute("data-on", "");
    if (item.id === editing) row.setAttribute("data-screen", "");
    const title = document.createElement("div");
    title.className = "title";
    const heading = headingOf(item);
    if (heading.ticket) {
      const key = document.createElement("button");
      key.type = "button";
      key.className = "action inbox-ticket";
      key.textContent = heading.ticket.key;
      key.addEventListener("click", () => passe.inbox.openTicket(item.id));
      key.addEventListener("dblclick", (e) => e.stopPropagation());
      title.append(key);
    }
    const what = document.createElement("span");
    what.className = "what";
    what.textContent = heading.title;

    const age = document.createElement("span");
    age.className = "age";
    age.textContent = ago(Date.now() - item.addedAt);
    title.append(what, age);
    row.append(title);
    const rest = single ? item.text.split("\n").slice(1).join("\n").trim() : "";
    if (rest) {
      const body = document.createElement("div");
      body.className = "body";
      body.textContent = rest;
      row.append(body);
    }
    row.addEventListener("click", () => {
      land(i);
      field.focus();
    });
    row.addEventListener("dblclick", () => startFromInbox(item));
    return row;
  }));
}

function go(to: Step): void {
  step = to;
  card.setAttribute("data-step", to);
  field.readOnly = to === "pick";
  howPick.setAttribute("aria-expanded", String(to === "pick"));
  if (to === "pick") {
    query = "";
    shown = all;
    on = Math.max(0, picked ? all.findIndex((pick) => same(pick, picked!)) : 0);
  }
  drawList();
  drawInbox();
  drawStart();
}

function drawHow(): void {
  howName.textContent = picked ? nameOf(picked) : "";
  howDetail.textContent = starting ? "starting…" : picked ? detailOf(workflows, picked) : "";
  howMark?.replaceChildren(...logoOf(picked));
  drawStart();
}

function logoOf(pick: Pick | null): HTMLElement[] {
  if (!pick || "workflow" in pick) return [];
  const known = modelFor("alias" in pick ? pick.pick.model : pick.model);
  const maker = makerOf(known.spec, undefined, known.agent);
  return maker ? [makerMark(maker)] : [];
}

function drawStart(): void {
  const empty = !field.value.trim() && !writing.pictures.length;
  card.toggleAttribute("data-empty", empty);
  if (startButton) startButton.disabled = Boolean(starting) || !picked || (empty && !("workflow" in picked));
}

function drawSave(): void {
  if (saveButton) saveButton.disabled = !field.value.trim();
}

function drawList(): void {
  queryShown.textContent = query;
  if (!shown.length) {
    const quiet = document.createElement("div");
    quiet.className = "quiet";
    quiet.textContent = "nothing matches";
    return list.replaceChildren(quiet);
  }
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const drawn: HTMLElement[] = [];
  shown.forEach((pick, i) => {
    if (i > 0 && kindOf(shown[i - 1]!) !== kindOf(pick)) drawn.push(separator());
    drawn.push(rowFor(pick, i, terms));
  });
  list.replaceChildren(...drawn);
  drawn.find((row) => row.hasAttribute("data-on"))?.scrollIntoView({ block: "nearest" });
}

function rowFor(pick: Pick, i: number, terms: readonly string[]): HTMLElement {
  const row = document.createElement("div");
  row.className = "row";
  if ("model" in pick) row.dataset.model = pick.model;
  else if ("alias" in pick) row.dataset.alias = pick.alias;
  else row.dataset.workflow = pick.workflow;
  if (i === on) row.setAttribute("data-on", "");
  const logo = document.createElement("span");
  logo.className = "logo";
  logo.replaceChildren(...logoOf(pick));
  const detail = "model" in pick ? effortOf(pick, i) : marking(detailOf(workflows, pick), terms, "says");
  const end = document.createElement("span");
  end.className = "end";
  if (steppable(pick)) {
    const arrows = document.createElement("kbd");
    arrows.textContent = labelOf("less more");
    end.append(arrows);
  }
  if (picked && same(pick, picked)) {
    row.setAttribute("data-current", "");
    const check = document.createElement("span");
    check.className = "check";
    check.textContent = "✓";
    check.setAttribute("aria-label", "current choice");
    end.append(check);
  }
  row.append(logo, marking(nameOf(pick), terms, "what"), detail, end);
  row.addEventListener("click", () => take(pick));
  row.addEventListener("mousemove", () => point(i));
  return row;
}

function point(i: number): void {
  if (i === on) return;
  on = i;
  Array.from(list.children).filter((el) => el.className === "row").forEach((row, at) => row.toggleAttribute("data-on", at === on));
}

function steppable(pick: Pick): boolean {
  return "model" in pick && modelFor(pick.model).efforts.length > 1;
}

function separator(): HTMLElement {
  const line = document.createElement("div");
  line.className = "sep";
  return line;
}

function marking(text: string, terms: readonly string[], className: string): HTMLElement {
  const el = document.createElement("span");
  el.className = className;
  if (!terms.length) {
    el.textContent = text;
    return el;
  }
  el.replaceChildren(...hitsOf(text, terms).map((part) => {
    if (!part.hit) return part.text;
    const hit = document.createElement("span");
    hit.className = "hit";
    hit.textContent = part.text;
    return hit;
  }));
  return el;
}

function effortOf(pick: Extract<Pick, { model: string }>, i: number): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "action says";
  button.textContent = effortLabel[pick.effort];
  button.title = "Change the effort";
  button.disabled = !steppable(pick);
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    on = i;
    retune(steppedEffort(pick, 1));
  });
  return button;
}

function marked(button: HTMLButtonElement, name: string, key: string): void {
  const mark = document.createElement("span");
  mark.className = "mark";
  mark.textContent = key;
  button.replaceChildren(mark, name);
}

async function start(): Promise<void> {
  const text = field.value.trim();
  if (!picked) return;
  if (!text && !writing.pictures.length && !("workflow" in picked)) return passe.task.cancel();
  const attempt = Symbol();
  starting = attempt;
  field.readOnly = true;
  drawHow();
  try {
    const [pictures] = await Promise.all([Promise.all(writing.pictures.map(file => file.arrayBuffer())), propose()]);
    if (starting !== attempt) return;
    const choice = "model" in picked ? picked : "alias" in picked ? picked.pick : defaultPick(defaultModelId());
    const result = await passe.task.start(text, choice, "workflow" in picked ? picked.workflow : null, fromInbox, ...pictures);
    if (starting !== attempt) return;
    if (result.ok) {
      writing.text = "";
      writing.pictures.length = 0;
      drawPictures();
      return;
    }
    showTrouble(result);
  } catch (error) {
    if (starting !== attempt) return;
    showTrouble({ why: error instanceof Error ? error.message : String(error) });
  }
  starting = null;
  drawHow();
  go("write");
}

function select(pick: Pick): void {
  picked = pick;
  drawHow();
}

function showTrouble(result: { why: string; dir?: string }): void {
  trouble.textContent = result.dir
    ? `${result.why}\n\nWhat you wrote is kept, in full, at:\n${result.dir}/accepted.md`
    : result.why;
  trouble.removeAttribute("data-hidden");
  showAction(fix);
  openModels.setAttribute("data-hidden", "");
  field.focus();
}

function showMissing(why: string): void {
  trouble.textContent = why;
  trouble.removeAttribute("data-hidden");
  showAction(fix);
  openModels.removeAttribute("data-hidden");
}

function hideTrouble(): void {
  trouble.setAttribute("data-hidden", "");
  openModels.setAttribute("data-hidden", "");
}

function sayWarned(warned: boolean): void {
  cancelKey?.toggleAttribute("data-hidden", warned);
  discardKey.toggleAttribute("data-hidden", !warned);
}

function grow(): void {
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight}px`;
}
