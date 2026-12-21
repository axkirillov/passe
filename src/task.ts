import { defaultHarness } from "./models.ts";
import { profile } from "./harness-models.ts";
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { type Agent, choiceOf, harnessOf, modelOf, pickOf } from "./agent.ts";
import { bodyOf } from "./front-matter.ts";
import { start as startLog } from "./log.ts";
import { expoIdentity, startExpo, type ListSessions, type MakeTree, type Spawn } from "./expo.ts";
import { artifactsDir, requestFile, roundDir, roundIdOf, tasksHome } from "./paths.ts";
import { pictureExtension, pictureLimit, unsupportedPicture } from "./task-pictures.ts";
import { startingWorkflow, startWorkflow } from "./workflow-services.ts";
import type { StartingRun, WorkflowStart } from "./workflows-api.ts";

export type Started = { ok: true; dir: string } | { ok: false; why: string; dir?: string };
export type Running = { dir: string; agent: Agent; model?: string; effort?: string };
export type Accepted = (Running & { ok: true }) | { ok: false; why: string; dir?: string };

type Intake = "task-window" | "inbox-window" | "inbox-cli" | "plugin";

type Pictures = { folder: string; names: string[] };

export async function acceptComposition(
  text: string, selected: unknown, submission: { intake: Intake; current(): boolean }, pictures: unknown[],
): Promise<Accepted> {
  let staged: Pictures | undefined;
  try {
    const workflow = selectedWorkflow(selected);
    const refused = await workflow?.admits(text);
    if (refused) return { ok: false, why: refused };
    if (pictures.length) {
      if (!pictures.every(data => data instanceof ArrayBuffer)) return { ok: false, why: unsupportedPicture };
      const why = pictureLimit(pictures.map(data => data.byteLength));
      if (why) return { ok: false, why };
      const names = pictures.map((data, i) => {
        const extension = pictureExtension(data);
        if (!extension) throw new Error(unsupportedPicture);
        return `paste-${i + 1}.${extension}`;
      });
      await mkdir(tasksHome(), { recursive: true });
      staged = { folder: await mkdtemp(join(tasksHome(), ".paste-")), names };
      for (const [i, data] of pictures.entries()) {
        await writeFile(join(staged.folder, names[i]), new Uint8Array(data), { flag: "wx", mode: 0o600 });
      }
    }
    if (!submission.current()) return { ok: false, why: "The task window changed. No task was started." };
    const accepted = saveTask(text, selected, workflow, submission.intake, staged);
    if (accepted.ok) staged = undefined;
    return accepted;
  } catch (e) { return { ok: false, why: message(e) }; }
  finally {
    if (staged) await rm(staged.folder, { recursive: true, force: true });
  }
}

function selectedWorkflow(selected: unknown): WorkflowStart | undefined {
  if (!selected || typeof selected !== "object" || !("workflow" in selected)) return undefined;
  if (typeof selected.workflow !== "string") throw new Error("a workflow is named by its file.");
  return startWorkflow(selected.workflow);
}

export function acceptTask(text: string, selected?: unknown, intake?: Intake): Accepted {
  try {
    const workflow = selectedWorkflow(selected);
    if (!text.trim() && workflow?.requiresText) return { ok: false, why: `the ${workflow.name} workflow requires task input.` };
    return saveTask(text, selected === undefined ? defaultHarness() : selected, workflow, intake);
  } catch (e) { return { ok: false, why: message(e) }; }
}

function saveTask(text: string, selected: unknown, workflow?: WorkflowStart, intake?: Intake, pictures?: Pictures): Accepted {
  const workflowOnly = !text.trim() && !pictures;
  if (workflowOnly) {
    if (!workflow) return { ok: false, why: "the task is empty." };
    text = `Run the ${workflow.name} workflow.`;
  } else if (!text.trim() && pictures) {
    text = pictures.names.length === 1 ? "Pasted picture" : "Pasted pictures";
  }
  const named = workflow ? undefined : choiceOf(selected);
  const chosen = typeof named === "string" && profile(named)?.explicitDefault ? pickOf(named) : named;
  if (!workflow && !chosen) return { ok: false, why: "choose a supported model and effort, or a task agent." };
  const agent = workflow ? workflow.first.agent : harnessOf(chosen!);
  const model = workflow ? workflow.first.model : modelOf(chosen!);
  const effort = workflow ? workflow.first.effort : chosen && typeof chosen === "object" ? chosen.effort : undefined;
  let dir: string | undefined;
  try {
    dir = claim(`${stamp()}-${slug(text)}`);
    const id = roundIdOf(dir);
    let body = text.endsWith("\n") ? text : text + "\n";
    if (pictures) {
      const folder = artifactsDir(id);
      renameSync(pictures.folder, folder);
      body += pictures.names.map((name, i) => `\n![Pasted picture ${i + 1}](<${join(folder, name)}>)\n`).join("");
    }
    writeFileSync(requestFile(id), body);
    symlinkSync("../request.md", join(dir, "accepted.md"));
    const log = startLog(id, body);
    workflow?.create(dir, log);
    writeFileSync(join(dir, "meta.json"), JSON.stringify({
      id, source: "passe", intake, agent, model, effort, workflow: workflow?.name, workflowOnly: workflowOnly || undefined,
      accepted: new Date().toISOString(),
    }, null, 2) + "\n");
    return { ok: true, dir, agent, model, effort };
  } catch (e) { return { ok: false, why: message(e), dir }; }
}

export function runTask(accepted: Running, launch?: Spawn, makeTree?: MakeTree, listSessions?: ListSessions): Started {
  const { dir } = accepted;
  let run: StartingRun | undefined;
  try {
    run = startingWorkflow(dir);
    const started = startExpo(dir, launch, undefined, makeTree, listSessions);
    run?.routed(expoIdentity(started));
    return { ok: true, dir };
  } catch (e) {
    const why = message(e);
    run?.failed(why);
    writeFileSync(join(dir, "failed.md"), `# The task did not start\n\n${why}\n\nWhat you wrote is kept, in full, at:\n\n\`${join(dir, "accepted.md")}\`\n`);
    return { ok: false, why, dir };
  }
}

function claim(base: string): string {
  mkdirSync(tasksHome(), { recursive: true });
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    try { mkdirSync(join(tasksHome(), id)); mkdirSync(roundDir(id)); return roundDir(id); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function slug(text: string): string {
  const first = bodyOf(text).trim().split("\n")[0] || "";
  const s = first.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return s.slice(0, 48).replace(/-$/, "") || "task";
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
