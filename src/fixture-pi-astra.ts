import "./fixture-harness-host.ts";
import type { Session } from "./line.ts";
import { piSettingsFile } from "../plugins/pi/paths.ts";
import { models } from "./models.ts";
import { pasteLater } from "./send.ts";

export function astraSpec(): string | undefined {
  return models.find((model) => model.id === "astra" && model.agent === "pi")?.spec;
}

export type Choice = { spec: string; target: string } | { why: string };

export type Switched = { ok: true; note: string } | { ok: false; why: string };

export function onAstra(model: string | undefined): boolean {
  const spec = astraSpec();
  if (!model || !spec) return false;
  const name = spec.split("/")[1].toLowerCase();
  return model.toLowerCase() === name || model.toLowerCase() === spec.toLowerCase();
}

export function modelLine(spec: string): string {
  return `/model ${spec}`;
}

import { piDefaults } from "../plugins/pi/harness.ts";
export { piDefaults };

export function piDefault(file = piSettingsFile()): string | undefined {
  const fallback = piDefaults(file);
  return fallback && `${fallback.provider}/${fallback.model}`;
}

export function modelFor(session: Session, fallback: string | undefined): Choice {
  if (session.agent !== "pi") return { why: "only a pi session changes model in place." };
  if (!session.address) return { why: `${session.worktree} has no pane to send a model to.` };
  const spec = astraSpec();
  if (!spec) return { why: "Astra is not in the model catalog." };
  if (!onAstra(session.model)) return { spec, target: session.address };
  if (fallback) return { spec: fallback, target: session.address };
  return { why: `no default model in ${piSettingsFile()} to send ${session.worktree} back to.` };
}

export async function switchModel(session: Session): Promise<Switched> {
  const choice = modelFor(session, piDefault());
  if ("why" in choice) return { ok: false, why: choice.why };

  const sent = await pasteLater(choice.target, modelLine(choice.spec));
  if (!sent.ok) return { ok: false, why: `${session.worktree} would not take ${choice.spec}: ${sent.why}` };
  return { ok: true, note: `${session.worktree} is switching to ${choice.spec}.` };
}
