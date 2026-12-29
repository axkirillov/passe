import { profile, requireProfile } from "./harness-models.ts";
import { defaultModelId, defaultPick, effortLabel, models, type Model, type ModelId as PickModelId, type ModelPick, type EffortId as PickEffortId } from "./models.ts";
import type { Session } from "./line.ts";
import type { SwitchGroup, LineSwitcher, RowMenuItem } from "./plugin-api.ts";
export type { SwitchGroup, LineSwitcher };

export type Item = RowMenuItem;

export type Act =
  | "copyName"
  | "task"
  | "parkedTask"
  | "parkedLog"
  | "log"
  | "show"
  | "rename"
  | "first"
  | "revive"
  | "close"
  | "closeExpo"
  | "park"
  | "archive"
  | "askEndAgain"
  | "done"
  | "forgetParked"
  | "archiveParked"
  | "schedule"
  | "snooze"
  | "parkScheduled"
  | "wakeNow"
  | "wakeNowWith"
  | "models"
  | `pick:${PickModelId}:${PickEffortId}`
  | `pick:${PickModelId}:${PickEffortId}:chrome`
  | `move:${PickModelId}:${PickEffortId}`
  | `move:${PickModelId}:${PickEffortId}:chrome`
  | `wake:${PickModelId}:${PickEffortId}`
  | `wakeWith:${PickModelId}:${PickEffortId}`
  | `url:${string}`;

export type Restart = { flag: string; label: string; choice?: ModelPick; chrome?: true; with?: true; message?: string };

export function restartWords(want: Pick<Restart, "label" | "with">): string {
  return `${want.with || want.label === "Chrome" ? "with" : "at"} ${want.label}`;
}

export function restartFlag(agent: Session["agent"], effort: PickEffortId): string {
  return `${requireProfile(agent).effortFlag} ${effort}`;
}

export function restartFor(act: string, session?: Session): Restart | undefined {
  const [kind, modelId, effortId, extra] = act.split(":");
  if (kind !== "pick" || (extra !== undefined && extra !== "chrome")) return undefined;
  const model = models.find((model) => model.id === modelId);
  if (!model) return undefined;
  if (session && !onModel(session, model.agent, model.id)) return undefined;
  const effort = model.efforts.find((effort) => effort === effortId);
  if (!effort) return undefined;
  const choice = { model: model.id, effort };
  if (extra !== "chrome") return { flag: restartFlag(model.agent, effort), label: effortLabel[effort], choice };
  if (!profile(model.agent)?.chrome) return undefined;
  return { flag: `${restartFlag(model.agent, effort)} --chrome`, label: `${effortLabel[effort]} with Chrome`, choice, chrome: true };
}

function onModel(session: Session, agent: Session["agent"], id: PickModelId): boolean {
  const model = models.find((entry) => entry.id === id && entry.agent === agent);
  return !!model && session.agent === agent && matchesModel(session.model, model);
}

export function matchesModel(value: string | undefined, model: Model): boolean {
  if (!value) return false;
  const actual = value.toLowerCase();
  const spec = model.spec.toLowerCase();
  const name = spec.split("/").at(-1)!;
  return actual === spec || actual === name || actual.startsWith(`${name}-`);
}

export function withRestart(pending: Restart | undefined, want: Restart): Restart | undefined {
  return want.choice && pending?.flag === want.flag ? undefined : want;
}

export type ParkedOn = { agent: Session["agent"]; model?: string; effort?: string };

export function parkedPick(was: ParkedOn): ModelPick {
  const equivalent = models.filter(entry => matchesModel(was.model, entry));
  const model = equivalent.find(entry => entry.agent === was.agent) ?? (equivalent.length === 1 ? equivalent[0] : undefined);
  if (!model) return defaultPick(defaultModelId(models.some(entry => entry.agent === was.agent) ? was.agent : undefined));
  const effort = model.efforts.find((one) => one === was.effort?.trim().toLowerCase());
  return effort ? { model: model.id, effort } : defaultPick(model.id);
}

export function waitingFor(session: Session): string | undefined {
  if (session.stalled) return session.stalled === "missing" ? "The request to write its note did not reach it." : "It stopped without writing its note.";
  if (session.closing) return "Closing — waiting for its note.";
  if (session.archiving) return "Archiving — waiting for its note.";
  if (session.waitStep) return session.waitStep.menu;
  if (session.scheduling) return "Scheduling — waiting for its note and condition.";
  if (session.parking) return "Parking — waiting for its note.";
  return undefined;
}
