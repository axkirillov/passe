import type { LineBucket as Bucket, LineButtonFace, LinePanelApi, LineParked as Parked, LineSession as Session, ModelPick, RowMenuItem as Item } from "passe/plugin-api";
import { moveOf } from "../../ui/src/keys.ts";
import { spot } from "../../ui/src/spot.ts";
import { rowTitle } from "./titles.ts";

type Submenu = Extract<Item, { kind: "submenu" }>;
type Page = { label: string; items: Item[]; selected: number };
type Target = { kind: "session"; value: Session } | { kind: "parked"; value: Parked } | { kind: "group"; title: string; buttons: LineButtonFace[] };

export function createLineMenu(
  find: (id: string) => Session | undefined,
  findParked: (key: string) => Parked | undefined,
  say: (words: string, bad?: boolean, quiet?: boolean) => void,
  api: LinePanelApi,
) {
  const scrim = document.createElement("div");
  scrim.id = "scrim";
  scrim.setAttribute("data-hidden", "");
  const panel = document.createElement("div");
  panel.id = "menu";
  panel.className = "panel";
  panel.tabIndex = -1;
  scrim.append(panel);
  document.body.append(scrim);

  let target: Target | null = null;
  const running = new Set<string>();
  let generation = 0;
  let point = { x: 0, y: 0 };
  let pages: Page[] = [];
  let choices: HTMLButtonElement[] = [];
  let selected = 0;
  let asking: "rename" | "message" | null = null;
  let field: HTMLInputElement | HTMLTextAreaElement | null = null;
  let submit = () => {};
  const drafts = new Map<string, string>();

  const stopMenuClose = api.onMenuClose(() => close(false));
  window.addEventListener("resize", position);
  scrim.addEventListener("contextmenu", (event) => event.preventDefault());
  scrim.addEventListener("pointerdown", (event) => {
    if (panel.contains(event.target as Node)) return;
    close();
    if (event.button !== 2) return;
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-session], [data-parked]");
    if (row?.dataset.session) void open(row.dataset.session, { x: event.clientX, y: event.clientY });
    else if (row?.dataset.parked) void openParked(row.dataset.parked, { x: event.clientX, y: event.clientY });
  });
  scrim.addEventListener("wheel", (event) => {
    if (!panel.contains(event.target as Node)) close();
  });
  document.addEventListener("keydown", key);

  async function open(id: string, at: { x: number; y: number }) {
    const session = find(id);
    if (!session) return close();
    const mine = ++generation;
    target = { kind: "session", value: session };
    point = at;
    pages = [];
    asking = null;
    begin();
    const loading = text("Reading actions…", "menu-note");
    loading.setAttribute("role", "status");
    panel.append(loading);
    position();
    try {
      const items = await api.menu(id);
      if (mine !== generation) {
        if (!target) api.menuClosed();
        return;
      }
      if (items.length === 0) return close();
      pages = [{ label: "session actions", items, selected: 0 }];
      draw();
    } catch {
      if (mine !== generation) {
        if (!target) api.menuClosed();
        return;
      }
      close();
      say(`Could not open actions for ${rowTitle(session)}. Try again.`, true);
    }
  }

  async function openParked(key: string, at: { x: number; y: number }) {
    const parked = findParked(key);
    if (!parked) return close();
    const mine = ++generation;
    target = { kind: "parked", value: parked };
    point = at;
    pages = [];
    asking = null;
    begin();
    const loading = text("Reading actions…", "menu-note");
    loading.setAttribute("role", "status");
    panel.append(loading);
    position();
    try {
      const items = await api.parkedMenu(key);
      if (mine !== generation) {
        if (!target) api.menuClosed();
        return;
      }
      if (items.length === 0) return close();
      pages = [{ label: parked.waitGroup !== undefined ? "session actions" : "choose how to bring it back", items, selected: 0 }];
      draw();
    } catch {
      if (mine !== generation) {
        if (!target) api.menuClosed();
        return;
      }
      close();
      say(`Could not open actions for ${rowTitle(parked)}. Try again.`, true);
    }
  }

  function openGroup(title: string, buttons: LineButtonFace[], at: { x: number; y: number }) {
    if (!buttons.length) return;
    generation++;
    target = { kind: "group", title, buttons };
    point = at;
    pages = [];
    asking = null;
    api.groupMenuOpened();
    begin();
    for (const action of buttons) {
      const item = button(action.label, () => void runGroupAction(action));
      item.disabled = running.has(action.id);
      panel.append(item);
    }
    finish();
  }

  function syncGroup(buttonsFor: (group: LineButtonFace["group"]) => LineButtonFace[]) {
    if (target?.kind !== "group") return;
    const { buttons } = target;
    const current = buttonsFor(buttons[0]!.group);
    if (current.length !== buttons.length || current.some((item, i) => item.id !== buttons[i]!.id || item.label !== buttons[i]!.label)) close();
  }

  async function runGroupAction({ id, group }: LineButtonFace) {
    if (running.has(id)) return;
    running.add(id);
    close();
    try {
      const result = await api.pressLineButton(id, group);
      say(result.ok ? result.note : result.why, !result.ok);
    } catch (error) { say(String(error), true); }
    finally {
      running.delete(id);
      if (target?.kind === "group") {
        const index = target.buttons.findIndex(item => item.id === id);
        if (index >= 0) choices[index]!.disabled = false;
      }
    }
  }

  function close(tell = true) {
    generation++;
    target = null;
    pages = [];
    choices = [];
    asking = null;
    field = null;
    scrim.setAttribute("data-hidden", "");
    panel.replaceChildren();
    if (tell) api.menuClosed();
  }

  function begin() {
    choices = [];
    selected = 0;
    field = null;
    panel.replaceChildren();
    const states: Record<Bucket, string> = { needsYou: "needs you", idle: "idle", working: "working", noWindow: "no window" };
    const current = target!;
    const meta = current.kind === "group" ? "" : [current.value.repo, current.value.agent,
      current.kind === "session" ? states[current.value.bucket] : current.value.waitGroup ?? "parked"].filter(Boolean).join(" · ");
    const purpose = asking ? asking === "rename" ? "rename" : "wake with a message" : pages.at(-1)?.label ?? "session actions";
    panel.setAttribute("role", asking ? "dialog" : "menu");
    panel.setAttribute("aria-label", current.kind === "group" ? `${current.title} actions` : `${rowTitle(current.value)} · ${meta}: ${purpose}`);
    panel.toggleAttribute("aria-modal", false);
    panel.removeAttribute("aria-describedby");
    if (asking) {
      panel.setAttribute("aria-modal", "true");
      panel.setAttribute("aria-describedby", "menu-field-hint");
    }
    const header = text("", "menu-target");
    const title = text(headingOf(current), "menu-title");
    if (current.kind !== "group") title.title = current.value.cwd;
    header.append(title);
    if (meta) header.append(text(meta, "menu-meta"));
    panel.append(header);
    scrim.removeAttribute("data-hidden");
  }

  function draw() {
    if (!target || !pages.length) return;
    asking = null;
    begin();
    const page = pages.at(-1)!;
    if (pages.length > 1) {
      panel.append(button(`Back to ${pages.at(-2)!.label}`, back, { back: true }), separator(), text(page.label, "menu-section"));
    }
    const descriptions: string[] = [];
    for (const item of page.items) {
      if (item.kind === "separator") panel.append(separator());
      else if (item.kind === "note") {
        const note = text(item.label, "menu-note");
        note.id = `menu-note-${descriptions.length}`;
        descriptions.push(note.id);
        panel.append(note);
      }
      else if (item.kind === "submenu") {
        panel.append(button(item.label, () => enter(item), { key: item.key, checked: item.checked, submenu: true }));
      } else {
        panel.append(button(item.label, () => {
          if (item.act === "copyName") copyName();
          else if (item.act.startsWith("url:")) openUrl(item.act.slice("url:".length));
          else if (item.act === "wakeNowWith" || item.act.startsWith("wakeWith:")) askMessage(item.act);
          else if (target?.kind === "parked") void actParked(item.act);
          else if (item.act === "rename") ask();
          else void act(item.act);
        }, { key: item.key, checked: item.checked, radio: item.act.startsWith("pick:") || item.act.startsWith("move:") || item.act.startsWith("wake:") }));
      }
    }
    if (descriptions.length) panel.setAttribute("aria-describedby", descriptions.join(" "));
    finish(page.selected);
  }

  function enter(item: Submenu) {
    pages.at(-1)!.selected = selected;
    pages.push({ label: item.label, items: item.items, selected: 0 });
    draw();
  }

  function back() {
    if (asking) return draw();
    if (pages.length <= 1) return close();
    pages.pop();
    draw();
  }

  function ask() {
    if (target?.kind !== "session") return;
    pages.at(-1)!.selected = selected;
    asking = "rename";
    begin();
    const entry = document.createElement("input");
    entry.type = "text";
    entry.value = target.value.named ?? "";
    entry.placeholder = rowTitle({ ...target.value, named: undefined });
    entry.maxLength = 60;
    entry.setAttribute("aria-label", "Session name");
    showField(entry, "Empty puts the worktree name back.", "Rename", () => void save());
    entry.select();
  }

  function askMessage(action: Act) {
    if (target?.kind !== "parked") return;
    const parked = target.value;
    pages.at(-1)!.selected = selected;
    asking = "message";
    begin();
    const entry = document.createElement("textarea");
    entry.rows = 5;
    entry.value = drafts.get(parked.key) ?? parked.message?.text ?? "";
    entry.placeholder = "What should it know or do?";
    entry.setAttribute("aria-label", "Message for the session");
    entry.addEventListener("input", () => { drafts.set(parked.key, entry.value); });
    showField(entry, "Sent with the parked note. New line ⇧↩.", "Wake", () => void wakeWith(parked, action, entry.value));
  }

  function showField(entry: HTMLInputElement | HTMLTextAreaElement, words: string, label: string, run: () => void) {
    entry.className = "menu-field lead";
    const hint = text(words, "menu-hint");
    hint.id = "menu-field-hint";
    const acts = text("", "menu-acts");
    acts.append(command("Cancel", "esc", "soft", back), command(label, "↩", "primary", run));
    panel.append(entry, hint, acts);
    field = entry;
    submit = run;
    panel.scrollTop = 0;
    position();
    entry.focus();
  }

  async function wakeWith(parked: Parked, action: Act, message: string) {
    const [, model, effort] = action.split(":");
    close();
    try {
      const result = action === "wakeNowWith"
        ? await api.wakeScheduled(parked.key, message)
        : await api.unpark(parked.key, { model, effort } as ModelPick, message);
      if (!result.ok) return say(result.why, true);
      drafts.delete(parked.key);
      say(result.note, false, result.quiet);
    } catch {
      say(`${rowTitle(parked)} could not be woken. Check its state before trying again.`, true);
    }
  }

  function openUrl(url: string) {
    close();
    api.openUrl(url);
  }

  function copyName() {
    if (!target || target.kind === "group") return;
    const name = (target.kind === "session" && target.value.named) || target.value.worktree;
    close();
    api.copy(name);
    say(`Copied ${name}.`);
  }

  async function save() {
    if (!target || target.kind !== "session" || !field) return;
    const session = target.value;
    const wanted = field.value;
    close();
    try {
      const result = await api.rename(session.sessionId, wanted);
      if (!result.ok) say(result.why, true);
      else say(result.named ? `Now ${result.named}.` : `Back to ${rowTitle({ ...session, named: undefined })}.`);
    } catch {
      say(`${rowTitle(session)} could not be renamed. Try again.`, true);
    }
  }

  async function act(action: Act) {
    if (!target || target.kind !== "session") return;
    const session = target.value;
    close();
    try {
      const result = await api.act(session.sessionId, action);
      if (!result) return;
      if (!result.ok) say(result.why, true);
      else if (result.note) say(result.note, false, result.quiet);
    } catch {
      say(`The action for ${rowTitle(session)} did not complete. Check its state before trying again.`, true);
    }
  }

  async function actParked(action: Act) {
    if (!target || target.kind !== "parked") return;
    const parked = target.value;
    close();
    if (action === "forgetParked") {
      api.forgetParked(parked.key);
      return;
    }
    if (action === "archiveParked") {
      try {
        const result = await api.archiveParked(parked.key);
        if (!result.ok) say(result.why, true);
        else say(result.note, false, result.quiet);
      } catch {
        say(`${rowTitle(parked)} could not be archived. Check its state before trying again.`, true);
      }
      return;
    }
    if (action === "wakeNow" || action === "parkScheduled") {
      try {
        const result = action === "parkScheduled"
          ? await api.parkScheduled(parked.key, parked.agent, parked.sessionId)
          : await api.wakeScheduled(parked.key);
        if (!result.ok) say(result.why, true);
        else say(result.note, false, result.quiet);
      } catch {
        say(`${rowTitle(parked)} could not be ${action === "parkScheduled" ? "parked" : "woken"}. Check its state before trying again.`, true);
      }
      return;
    }
    if (action === "models") {
      api.openModels();
      return;
    }
    if (action === "parkedTask" || action === "parkedLog") {
      try {
        const result = await (action === "parkedTask" ? api.parkedTask(parked.key) : api.parkedLog(parked.key));
        if (!result.ok) say(result.why, true);
      } catch {
        say(`${rowTitle(parked)} could not be opened. Try again.`, true);
      }
      return;
    }
    const [kind, model, effort, extra] = action.split(":");
    if (kind !== "wake" || extra !== undefined || !model || !effort) return say("Choose a supported model and effort.", true);
    const choice = { model, effort } as ModelPick;
    try {
      const result = await api.unpark(parked.key, choice);
      if (!result.ok) say(result.why, true);
      else say(result.note);
    } catch {
      say(`${rowTitle(parked)} could not be brought back. Check its state before trying again.`, true);
    }
  }

  function button(label: string, run: () => void, options: { key?: string; checked?: boolean; submenu?: boolean; radio?: boolean; back?: boolean } = {}) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "item";
    node.tabIndex = -1;
    node.setAttribute("role", options.submenu || options.checked === undefined ? "menuitem" : options.radio ? "menuitemradio" : "menuitemcheckbox");
    if (options.submenu) {
      node.setAttribute("aria-haspopup", "menu");
      if (options.checked) node.setAttribute("aria-label", `${label} (selected)`);
    } else if (options.checked !== undefined) node.setAttribute("aria-checked", String(options.checked));
    const tick = text(options.back ? "‹" : options.checked ? "✓" : "", "tick");
    const arrow = text(options.submenu ? "›" : "", "arrow");
    tick.setAttribute("aria-hidden", "true");
    arrow.setAttribute("aria-hidden", "true");
    node.append(tick, options.key ? lettered(label, options.key) : text(label, "menu-label"), arrow);
    if (options.key) {
      node.dataset.key = options.key;
      node.setAttribute("aria-keyshortcuts", options.key.toUpperCase());
      if (!node.hasAttribute("aria-label")) node.setAttribute("aria-label", label);
    }
    const selectHere = () => {
      const index = choices.indexOf(node);
      if (index >= 0 && index !== selected) select(index);
    };
    node.addEventListener("pointermove", selectHere);
    node.addEventListener("focus", selectHere);
    node.addEventListener("click", () => {
      const index = choices.indexOf(node);
      if (index < 0 || !target) return;
      select(index);
      run();
    });
    choices.push(node);
    return node;
  }

  function command(label: string, key: string, look: "primary" | "soft", run: () => void) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = `button ${look}`;
    const hint = document.createElement("kbd");
    hint.textContent = key;
    node.append(text(label, "menu-act"), " ", hint);
    node.addEventListener("click", run);
    return node;
  }

  function select(index: number, scroll = false) {
    if (!choices.length) return;
    selected = Math.max(0, Math.min(choices.length - 1, index));
    choices.forEach((node, i) => {
      node.toggleAttribute("data-on", i === selected);
      node.tabIndex = i === selected ? 0 : -1;
    });
    choices[selected].focus({ preventScroll: true });
    if (scroll) choices[selected].scrollIntoView({ block: "nearest" });
  }

  function finish(index = 0) {
    panel.scrollTop = 0;
    position();
    if (choices.length) select(index, true);
    else panel.focus({ preventScroll: true });
  }

  function position() {
    if (!target) return;
    const where = spot(point, { width: panel.offsetWidth, height: panel.offsetHeight }, {
      width: document.documentElement.clientWidth, height: document.documentElement.clientHeight,
    });
    panel.style.left = `${where.x}px`;
    panel.style.top = `${where.y}px`;
  }

  function key(event: KeyboardEvent) {
    if (!target) return;
    if (field) {
      if (event.isComposing || (event.key !== "Escape" && event.key !== "Enter")) return;
      if (event.key === "Enter" && (event.target as Partial<Element> | null)?.tagName === "BUTTON") return;
      if (event.key === "Enter" && event.shiftKey && asking === "message") return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") return back();
      if (!event.repeat) submit();
      return;
    }
    const move = moveOf(event);
    const modified = event.altKey || event.metaKey || event.ctrlKey;
    const extra = !modified && ["ArrowLeft", "ArrowRight", "Home", "End", " ", "Tab"].includes(event.key);
    if (move === "typing" && !extra) {
      const lettered = !modified && event.key.length === 1 ? choices.find((node) => node.dataset.key === event.key.toLowerCase()) : undefined;
      if (!lettered) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) lettered.click();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (move === "cancel" || event.key === "ArrowLeft") return back();
    if (move === "pick" || event.key === " ") {
      if (!event.repeat) choices[selected]?.click();
      return;
    }
    if (event.key === "ArrowRight") {
      if (!event.repeat && choices[selected]?.getAttribute("aria-haspopup") === "menu") choices[selected].click();
      return;
    }
    if (event.key === "Tab") return close();
    if (event.key === "Home") return select(0, true);
    if (event.key === "End") return select(choices.length - 1, true);
    if (!choices.length) return;
    const down = event.key === "Tab" ? !event.shiftKey : move === "down";
    select((selected + (down ? 1 : -1) + choices.length) % choices.length, true);
  }

  function separator() {
    const node = text("", "sep");
    node.setAttribute("role", "separator");
    return node;
  }

  function lettered(label: string, key: string) {
    const node = text("", "menu-label");
    const letter = document.createElement("span");
    letter.className = "menu-key";
    letter.textContent = key;
    node.append(letter, label);
    return node;
  }

  function text(words: string, className: string) {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = words;
    return node;
  }

  function dispose() {
    stopMenuClose();
    window.removeEventListener("resize", position);
    scrim.remove();
  }

  return { open, openParked, openGroup, syncGroup, close, dispose, isOpen: () => !!target };
}

function headingOf(target: Target): string {
  return target.kind === "group" ? target.title : rowTitle(target.value);
}
