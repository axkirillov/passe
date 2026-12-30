import type { WaitingCard as Card, WaitingStep, ReadyStart as Ready, Result as Woken, WaitingCardApi } from "passe/plugin-api";
import { nineNextMonday, nineTomorrow, parseWhen, when } from "./times.ts";
import { wakePicker, type MoveOf } from "./wake-picker.ts";

type FailedKey = (frame: HTMLElement, event: KeyboardEvent, back: () => void) => boolean;

export function mount(api: WaitingCardApi, moveOf: MoveOf, failedKey: FailedKey): void {
  type Row = { label: string; letter?: string; says: string; danger?: boolean; run: () => void };

  const label = document.getElementById("label")!;
  const title = document.getElementById("title")!;
  const meta = document.getElementById("meta")!;
  const note = document.getElementById("note")!;
  const question = document.getElementById("question")!;
  const path = document.getElementById("path")!;
  const list = document.getElementById("list")!;
  const trouble = document.getElementById("trouble")!;
  const frame = document.getElementById("card")!;
  const runButton = document.getElementById("run") as HTMLButtonElement;
  const moveKeys = document.getElementById("move-keys")!;
  const selectKeys = document.getElementById("select-keys")!;
  const esc = document.getElementById("esc")!;
  const escKeys = document.getElementById("esc-keys")!;
  const scrim = document.getElementById("scrim")!;
  const field = document.getElementById("when") as HTMLInputElement;
  const timeHint = field.placeholder;
  const conditionHint = "What to wait for, in plain words: CI on PR 412 is green";

  const settleMs = 600;

  let card: Card | null = null;
  let ready: Ready[] | null = null;
  const picker = wakePicker(api, moveOf, showTrouble);
  let snoozing: Ready | null = null;
  let stepping: "snooze" | "schedule" | null = null;
  let quietUntil = 0;
  let rows: Row[] = [];
  let at = 0;
  let busy = false;
  let generation = 0;
  const handedOff = new Set<string>();

  api.onOpen((opened, step) => {
    frame.removeAttribute("data-hidden");
    frame.removeAttribute("data-picker");
    generation++;
    card = opened;
    ready = null;
    picker.hide();
    list.removeAttribute("data-hidden");
    snoozing = null;
    busy = false;
    hideTrouble();
    head();
    if (!opened.actions.some(action => action.act === step)) return;
    if (step === "snooze") askSnoozeTime();
    else askCondition();
  });

  api.onReady((offered, { asked, fresh }) => {
    const list = offered.filter((one) => !handedOff.has(one.key));
    frame.toggleAttribute("data-hidden", list.length === 0);
    card = null;
    ready = list;
    busy = false;
    if (fresh) {
      generation++;
      picker.hide();
      snoozing = null;
      hideTrouble();
      quietUntil = asked ? 0 : Date.now() + settleMs;
    }
    if (snoozing && (list.length !== 1 || list[0]?.key !== snoozing.key)) snoozing = null;
    if (fresh || !snoozing) offer();
  });

  scrim.addEventListener("mousedown", () => {
    if (!ready) api.close();
  });

  document.addEventListener("keydown", (e) => {
    if (failedKey(frame, e, back)) return;
    if (ready) return wakeKey(e);
    if (!card) return;
    const move = moveOf(e);
    if (stepping) return stepKey(e, move);
    if (move !== "cancel") return;
    e.preventDefault();
    api.close();
  });

  function stepKey(e: KeyboardEvent, move: ReturnType<typeof moveOf>): void {
    if (move === "typing") return;
    e.preventDefault();
    if (move === "cancel") return api.close();
    if (move === "pick") {
      if (e.repeat || busy) return;
      if (stepping === "schedule") return scheduleTyped();
      if (field.value.trim()) return sessionSnoozeTyped();
      rows[at]?.run();
      return;
    }
    land(at + (move === "down" ? 1 : -1));
  }

  function wakeKey(e: KeyboardEvent): void {
    if (Date.now() < quietUntil || ready!.length === 0) return e.preventDefault();
    if (picker.active) return picker.key(e);
    const move = moveOf(e);
    if (move === "typing") {
      if (snoozing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const letter = e.key.toLowerCase();
      if (letter !== "w" && letter !== "s" && letter !== "p") return;
      e.preventDefault();
      if (e.repeat) return;
      const one = ready![0]!;
      if (letter === "p") void park(one);
      else if (letter === "w") wake(one);
      else snooze(one);
      return;
    }
    e.preventDefault();
    if (move === "cancel") {
      if (snoozing) offer();
      return;
    }
    if (move === "pick") {
      if (e.repeat) return;
      if (snoozing && field.value.trim()) return snoozeTyped(snoozing);
      rows[at]?.run();
      return;
    }
    land(at + (move === "down" ? 1 : -1));
  }

  function offer(): void {
    if (!ready?.length) return;
    snoozing = null;
    label.textContent = "ready to wake";
    question.setAttribute("data-hidden", "");
    path.setAttribute("data-hidden", "");
    field.setAttribute("data-hidden", "");
    escKeys.setAttribute("data-hidden", "");
    const picking = ready.length > 1 || picker.active;
    frame.toggleAttribute("data-picker", picking);
    list.toggleAttribute("data-hidden", picking);
    runButton.toggleAttribute("data-hidden", picking);
    selectKeys.toggleAttribute("data-hidden", !picking);
    title.removeAttribute("title");
    if (!picking) {
      const [one] = ready;
      title.textContent = one.title;
      meta.textContent = one.meta;
      meta.removeAttribute("data-hidden");
      note.textContent = one.why;
      note.removeAttribute("data-hidden");
      if (one.note) {
        question.textContent = one.note;
        question.removeAttribute("data-hidden");
      }
      runs("Run");
      draw([
        { label: "Wake it", letter: "w", says: "opens a new session from the log and its note, on the model it was scheduled on", run: () => wake(one) },
        { label: "Snooze…", letter: "s", says: "asks again at a time you choose", run: () => snooze(one) },
        { label: "Park it", letter: "p", says: "cancels the wake and keeps the handoff note", run: () => void park(one) },
      ]);
      return;
    }
    title.textContent = "Choose sessions to wake";
    label.textContent = `${ready.length} ready`;
    meta.textContent = "Unchecked sessions will return at the time below.";
    meta.removeAttribute("data-hidden");
    note.setAttribute("data-hidden", "");
    moveKeys.removeAttribute("data-hidden");
    picker.show(ready);
  }

  async function park(one: Ready): Promise<void> {
    if (busy || !ready) return;
    const mine = generation;
    busy = true;
    try {
      const result = await api.park(one.key, one.agent, one.sessionId);
      if (!result.ok && mine === generation) showTrouble(result.why);
    } catch {
      if (mine === generation) showTrouble(`${one.title} could not be parked. Check its state before trying again.`);
    } finally { if (mine === generation) busy = false; }
  }

  function snooze(one: Ready): void {
    snoozing = one;
    hideTrouble();
    label.textContent = "snooze";
    title.textContent = one.title;
    meta.textContent = "Ask again at:";
    meta.removeAttribute("data-hidden");
    note.setAttribute("data-hidden", "");
    question.setAttribute("data-hidden", "");
    askTime((at) => void snoozeTo(one, at));
  }

  function askTime(chosen: (at: number) => void): void {
    field.value = "";
    field.placeholder = timeHint;
    field.removeAttribute("data-hidden");
    runs("Snooze");
    escSays(card && !ready ? "close" : "back");
    const now = Date.now();
    const tomorrow = nineTomorrow(now);
    const monday = nineNextMonday(now);
    draw([
      { label: "9:00 tomorrow", says: when(tomorrow), run: () => chosen(tomorrow) },
      { label: "9:00 next Monday", says: when(monday), run: () => chosen(monday) },
    ]);
    field.focus();
  }

  function typedTime(): number | undefined {
    const typed = field.value.trim();
    const at = parseWhen(typed, Date.now());
    if (at === undefined) showTrouble(`"${typed}" is not a time to come. Write 14:30, 2h, 30m, 1d, thu 09:00 or 2026-10-07 09:00.`);
    return at;
  }

  function snoozeTyped(one: Ready): void {
    const at = typedTime();
    if (at !== undefined) void snoozeTo(one, at);
  }

  function wake(one: Ready): void {
    if (busy || !ready || handedOff.has(one.key)) return;
    const mine = generation;
    handedOff.add(one.key);
    ready = ready.filter((other) => other.key !== one.key);
    if (ready.length > 0) {
      at = 0;
      offer();
    } else frame.setAttribute("data-hidden", "");
    api.wake(one.key)
      .catch((): Woken => ({ ok: false, why: `${one.title} could not be woken. Check its state before trying again.` }))
      .then((result) => {
        handedOff.delete(one.key);
        if (result.ok || mine !== generation || !ready?.length) return;
        showTrouble(result.why);
      });
  }

  async function snoozeTo(one: Ready, at: number): Promise<void> {
    if (busy || !ready) return;
    hideTrouble();
    const mine = generation;
    busy = true;
    runButton.textContent = "Snoozing…";
    runButton.disabled = true;
    let result: Woken;
    try { result = await api.snooze(one.key, at); }
    catch { result = { ok: false, why: `${one.title} could not be snoozed. Check its state before trying again.` }; }
    if (mine !== generation || !ready || result.ok) return;
    busy = false;
    offer();
    showTrouble(result.why);
  }

  function runs(words: string): void {
    runButton.replaceChildren(words, " ", kbd("↩"));
    runButton.disabled = false;
    runButton.removeAttribute("data-hidden");
  }

  function escSays(words: string): void {
    esc.textContent = words;
    escKeys.removeAttribute("data-hidden");
  }

  function head(): void {
    if (!card) return;
    stepping = null;
    label.textContent = "session";
    meta.removeAttribute("data-hidden");
    field.setAttribute("data-hidden", "");
    title.textContent = card.title;
    title.title = card.cwd;
    meta.textContent = card.meta;
    note.textContent = card.note ?? "";
    note.toggleAttribute("data-hidden", !card.note);
    question.setAttribute("data-hidden", "");
    path.setAttribute("data-hidden", "");
    runButton.setAttribute("data-hidden", "");
    selectKeys.setAttribute("data-hidden", "");
    escSays("close");
    draw([]);
  }

  function askSnoozeTime(): void {
    if (!card) return;
    stepping = "snooze";
    label.textContent = "snooze";
    meta.textContent = "Bring it back at:";
    note.setAttribute("data-hidden", "");
    askTime((at) => void send("snooze", at));
  }

  function sessionSnoozeTyped(): void {
    const at = typedTime();
    if (at !== undefined) void send("snooze", at);
  }

  function askCondition(): void {
    if (!card) return;
    stepping = "schedule";
    label.textContent = "schedule";
    meta.textContent = "Bring it back when:";
    note.setAttribute("data-hidden", "");
    field.value = "";
    field.placeholder = conditionHint;
    field.removeAttribute("data-hidden");
    runs("Schedule");
    escSays("close");
    draw([]);
    field.focus();
  }

  function scheduleTyped(): void {
    const condition = field.value.trim();
    if (!condition) return showTrouble("Write what the session should wait for.");
    void send("schedule", condition);
  }

  async function send(act: WaitingStep, offer: number | string): Promise<void> {
    if (!card || busy) return;
    const mine = generation;
    const target = card;
    busy = true;
    let done: { ok: true } | { ok: false; why: string };
    try {
      done = await api.run(target.sessionId, act, offer);
    } catch {
      done = { ok: false, why: `The action for ${target.title} did not start. Check its state before trying again.` };
    }
    if (mine !== generation) return;
    busy = false;
    if (done.ok) return;
    showTrouble(done.why);
  }

  function draw(next: Row[], start = 0): void {
    rows = next;
    at = Math.min(start, Math.max(0, next.length - 1));
    render();
  }

  function land(next: number): void {
    const to = Math.max(0, Math.min(rows.length - 1, next));
    if (to === at) return;
    at = to;
    render();
  }

  function render(): void {
    moveKeys.toggleAttribute("data-hidden", rows.length < 2);
    list.replaceChildren(...rows.map((r, i) => row(r, i)));
  }

  function row(r: Row, index: number): HTMLElement {
    const el = document.createElement("div");
    el.className = r.danger ? "row danger" : "row";
    el.setAttribute("role", "menuitem");
    if (index === at) el.setAttribute("data-on", "");
    el.addEventListener("click", () => {
      at = index;
      render();
      r.run();
    });
    const what = document.createElement("div");
    what.className = "what";
    const letter = r.letter;
    if (letter) what.append(span(letter, "letter"), r.label);
    else what.textContent = r.label;
    el.append(what, span(r.says, "says"));
    return el;
  }

  function showTrouble(why: string): void {
    trouble.textContent = why;
    trouble.removeAttribute("data-hidden");
    frame.setAttribute("data-failed", "");
  }

  function hideTrouble(): void {
    trouble.setAttribute("data-hidden", "");
    frame.removeAttribute("data-failed");
  }

  function back(): void {
    hideTrouble();
    if (!field.hasAttribute("data-hidden")) field.focus();
  }

  function kbd(text: string): HTMLElement {
    const el = document.createElement("kbd");
    el.textContent = text;
    return el;
  }

  function span(text: string, className: string): HTMLElement {
    const el = document.createElement("span");
    el.className = className;
    el.textContent = text;
    return el;
  }
}
