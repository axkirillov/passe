import { nineTomorrow, parseWhen } from "./times.ts";
import type { ReadyStart as Ready, WaitingCardApi } from "passe/plugin-api";

export type MoveOf = (event: KeyboardEvent) => "up" | "down" | "pick" | "cancel" | "typing";

type PickRow = { check: HTMLInputElement; details?: HTMLDetailsElement };

export function wakePicker(api: WaitingCardApi, moveOf: MoveOf, report: (why: string) => void) {
  const picks = document.getElementById("picks")!;
  const footer = document.getElementById("decision")!;
  const preset = document.getElementById("preset") as HTMLSelectElement;
  const until = document.getElementById("until") as HTMLInputElement;
  const timeError = document.getElementById("time-error")!;
  const apply = document.getElementById("apply") as HTMLButtonElement;
  let sessions: Ready[] = [];
  const rows = new Map<string, PickRow>();
  let pending = false;
  let generation = 0;

  function identity(one: Ready): string { return JSON.stringify([one.key, one.agent, one.sessionId, one.readyAt]); }

  function clearTimeError(): void {
    until.removeAttribute("aria-invalid");
    timeError.textContent = "";
    timeError.setAttribute("data-hidden", "");
  }

  function counts(): void {
    const wake = [...rows.values()].filter(row => row.check.checked).length;
    const snooze = rows.size - wake;
    apply.replaceChildren([wake && `Wake ${wake}`, snooze && `Snooze ${snooze}`].filter(Boolean).join(" · "), " ", text("kbd", "↩"));
    apply.disabled = pending || !rows.size;
    preset.disabled = pending || !snooze;
    until.disabled = preset.disabled;
    until.toggleAttribute("data-hidden", preset.value !== "custom" || !snooze);
    if (!snooze || preset.value !== "custom") clearTimeError();
  }

  function hide(): void {
    generation++;
    pending = false;
    sessions = [];
    rows.clear();
    picks.replaceChildren();
    picks.setAttribute("data-hidden", "");
    footer.setAttribute("data-hidden", "");
    apply.setAttribute("data-hidden", "");
    preset.value = "tomorrow";
    until.value = "";
    clearTimeError();
  }

  function show(next: Ready[]): void {
    const previous = new Map(rows);
    const focused = document.activeElement;
    let restore: HTMLElement | null = null;
    rows.clear();
    sessions = next;
    picks.removeAttribute("data-hidden");
    footer.removeAttribute("data-hidden");
    apply.removeAttribute("data-hidden");
    const elements = [];
    for (const [index, one] of sessions.entries()) {
      const id = identity(one);
      const old = previous.get(id);
      const title = one.taskTitle || one.title;
      const reason = one.impact || one.why;
      const row = document.createElement("div");
      row.className = "pick";
      const label = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = old?.check.checked ?? false;
      check.disabled = pending;
      check.setAttribute("aria-label", `Wake ${title}`);
      const description = text("span", reason, "pick-reason");
      description.id = `pick-reason-${index}`;
      check.setAttribute("aria-describedby", description.id);
      check.addEventListener("change", counts);
      label.append(check, text("span", title, "pick-title"), description);
      row.append(label);
      const details = sessionDetails(one, title, reason);
      if (details) {
        details.open = old?.details?.open ?? false;
        row.append(details);
        if (old?.details && old.details.firstElementChild === focused) restore = details.firstElementChild as HTMLElement;
      }
      if (old && old.check === focused) restore = check;
      rows.set(id, { check, details });
      elements.push(row);
    }
    picks.replaceChildren(...elements);
    restore?.focus({ preventScroll: true });
    counts();
  }

  async function submit(): Promise<void> {
    if (pending || !sessions.length) return;
    const choices = sessions.map(one => ({ key: one.key, agent: one.agent, sessionId: one.sessionId, readyAt: one.readyAt, wake: rows.get(identity(one))!.check.checked }));
    const now = Date.now();
    const custom = preset.value === "custom" && choices.some(one => !one.wake);
    const at = custom ? parseWhen(until.value, now) : nineTomorrow(now);
    if (at === undefined || !Number.isFinite(at)) {
      timeError.textContent = "Enter a future time, such as 2h or thu 09:00.";
      timeError.removeAttribute("data-hidden");
      until.setAttribute("aria-invalid", "true");
      until.focus();
      return;
    }
    pending = true;
    const mine = generation;
    for (const { check } of rows.values()) check.disabled = true;
    counts();
    try {
      const result = await api.decide(choices, at);
      if (!result.ok && mine === generation) report(result.why);
    } catch { if (mine === generation) report("The wake choices could not be confirmed. Check the list before trying again."); }
    finally {
      if (mine === generation) {
        pending = false;
        for (const { check } of rows.values()) check.disabled = false;
        counts();
      }
    }
  }

  function key(e: KeyboardEvent): void {
    if (e.target === preset || e.target === apply || (e.target as HTMLElement)?.tagName === "SUMMARY") return;
    const move = moveOf(e);
    if (e.target === until && move !== "pick") return;
    if (move === "up" || move === "down") {
      e.preventDefault();
      const inputs = [...rows.values()].map(row => row.check);
      const at = inputs.indexOf(document.activeElement as HTMLInputElement);
      inputs[Math.max(0, Math.min(inputs.length - 1, at + (move === "down" ? 1 : -1)))]?.focus();
    } else if (move === "pick") {
      e.preventDefault();
      if (!e.repeat) void submit();
    } else if (e.key === " " && (e.target as HTMLInputElement)?.type !== "checkbox") {
      e.preventDefault();
      const first = rows.values().next().value?.check;
      if (first && !pending && !e.repeat) { first.focus(); first.checked = !first.checked; counts(); }
    }
  }

  preset.addEventListener("change", () => {
    counts();
    if (preset.value === "custom") until.focus();
  });
  until.addEventListener("input", clearTimeError);
  apply.addEventListener("click", () => void submit());
  return { show, hide, key, get active() { return sessions.length > 0; } };
}

function sessionDetails(one: Ready, title: string, reason: string): HTMLDetailsElement | undefined {
  const context = [one.title !== title && one.title, one.meta].filter(Boolean).join(" · ");
  const note = one.handoff || one.note;
  const why = one.why !== reason && one.why;
  if (!context && !why && !note) return;
  const details = document.createElement("details");
  const summary = text("summary", "Details");
  summary.setAttribute("aria-label", `Details for ${title}`);
  details.append(summary);
  if (why) details.append(text("p", why));
  if (note) details.append(text("p", note));
  if (context) details.append(text("p", context, "context"));
  return details;
}

function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string, className = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = value;
  element.className = className;
  return element;
}
