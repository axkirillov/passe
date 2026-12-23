import { flagsCarried } from "./lifecycle.ts";
import type { Session } from "./line.ts";
import type { RestartAsk, Result } from "./plugin-api.ts";
import { beginStep } from "./record-steps.ts";
import { sessionResumeCommand } from "./restarts.ts";
import { restartWords, type Restart } from "./rowmenu.ts";

export function restartAsked(session: Session, { label, message }: RestartAsk): Restart {
  const pending = session.pendingRestart;
  if (pending) return { ...pending, label: `${pending.label} with ${label}`, message };
  return { flag: flagsCarried(session, session.agent).join(" "), label, with: true, message };
}

export function requestRestart(session: Session, asked: RestartAsk): Result {
  if (!asked.label?.trim() || !asked.message?.trim()) return { ok: false, why: "a restart needs a label and a message." };
  if (!session.address) return { ok: false, why: "this session has no pane, so Passe cannot restart it." };
  const want = restartAsked(session, asked);
  if (!sessionResumeCommand(session, want.flag)) return { ok: false, why: "this session has no transcript to resume." };
  const begun = beginStep(session, "restart", { detail: { want }, cause: `restart ${restartWords(want)} asked` });
  if (!begun.ok) return { ok: false, why: begun.why };
  return { ok: true, note: `this session restarts ${restartWords(want)}${session.request ? " once its open request is answered" : " in a moment"}.` };
}
