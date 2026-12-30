import { accessSync, constants, readFileSync, statSync } from "node:fs";

import type { HandoffPlugin, NewSession } from "passe/plugin-api";
import { fill, settingsFrom, type Settings } from "./settings.ts";

const slackPermalink = /\/archives\/[A-Z0-9]+\/p\d{16}/i;

function linksSlack(task: string | undefined): boolean {
  if (!task) return false;
  try { return slackPermalink.test(readFileSync(task, "utf8")); }
  catch { return false; }
}

function sentences(lines: readonly string[], values: Record<string, string | undefined>): string[] {
  return lines.map((line) => fill(line, values)?.trim()).filter((line): line is string => !!line);
}

function availability(file: string): string {
  try {
    const paths: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(paths) || !paths.every(path => typeof path === "string")) return "The transcript list is invalid.";
    const missing = paths.flatMap((path, index) => {
      try {
        accessSync(path, constants.R_OK);
        if (statSync(path).isFile()) return [];
      } catch {}
      return [index + 1];
    });
    return missing.length ? `The launcher could not read transcript entries ${missing.join(", ")} of ${paths.length}.` : "The launcher could read all listed transcripts.";
  } catch { return "The launcher could not read the transcript list."; }
}

export function promptFrom(settings: Settings, session: NewSession): string {
  const history = session.transcripts && settings.transcripts.includes("{availability}") ? availability(session.transcripts) : undefined;
  const values = { availability: history, task: session.task, transcripts: session.transcripts && JSON.stringify(session.transcripts), note: session.note };
  const opening = sentences(session.kind === "start" ? settings.start : settings.continue, values);
  const line = [
    ...opening,
    ...(settings.linkedSlack && linksSlack(session.task) ? [settings.linkedSlack] : []),
    ...(session.workflow ? [] : sentences([settings.done], values)),
    ...sentences([settings.transcripts], values),
    ...(session.said ? [session.said] : []),
  ].join(" ");
  const note = session.note === undefined ? undefined : fill(settings.note, values);
  return [line, note, session.unread].filter((part): part is string => !!part?.trim()).join("\n\n");
}

export function requestFrom(settings: Settings, before: string): string {
  return sentences(settings.request, { before }).join(" ");
}

export const handoffPlugin: HandoffPlugin = {
  version: 1,
  id: "handoff",
  prompt: (session) => promptFrom(settingsFrom(), session),
  request: (before) => requestFrom(settingsFrom(), before),
};
