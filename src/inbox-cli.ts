import { defaultHarness } from "./models.ts";
import { markedWorkflow } from "./condition.ts";
import { add, edit, list, reserveItem, remove, titleOf } from "./inbox.ts";
import type { Sources } from "./inbox-sources.ts";
import { finishInboxLaunch } from "./inbox-take.ts";
import { acceptTask, runTask, type Started } from "./task.ts";

const usage = "usage: passe inbox [list] | add <text> | edit <id> <text> | remove <id> | start <id>";

export type Begin = (text: string) => Started;

export function startedOn(text: string, workflows: readonly { name: string }[] = []): { workflow: string } | string {
  const workflow = markedWorkflow(workflows, text);
  return workflow ? { workflow } : defaultHarness();
}

export function beginTask(text: string, workflows: readonly { name: string }[] = []): Started {
  const accepted = acceptTask(text, startedOn(text, workflows), "inbox-cli");
  if (!accepted.ok) return accepted;
  return runTask(accepted);
}

export function inboxFromCli(args: string[], dir?: string, say: (line: string) => void = console.log, begin: Begin = beginTask, sources: Sources = []): number {
  const [verb = "list", ...rest] = args;
  switch (verb) {
    case "list":
      if (rest.length) throw new Error(usage);
      for (const item of list(dir)) say(`${item.id}  ${titleOf(item)}`);
      return 0;
    case "add": {
      const item = add(rest.join(" "), dir);
      say(item.id);
      return 0;
    }
    case "edit": {
      const [id, ...words] = rest;
      if (!id) throw new Error(usage);
      edit(id, words.join(" "), dir);
      return 0;
    }
    case "remove":
      if (rest.length !== 1) throw new Error(usage);
      if (!remove(rest[0]!, dir)) throw new Error(`there is no inbox item ${rest[0]}.`);
      return 0;
    case "start": {
      if (rest.length !== 1) throw new Error(usage);
      const reservation = reserveItem(rest[0]!, dir);
      const { item } = reservation;
      try {
        const started = begin(item.text);
        if (!started.ok) {
          const recovery = started.dir ? ` Check ${started.dir} before retrying.` : "";
          throw new Error(`${titleOf(item)} did not start: ${started.why}${recovery}`);
        }
        try {
          finishInboxLaunch(started.ok, item.text, reservation, dir, sources);
        } catch (error) {
          throw new Error(`Task started at ${started.dir}, but the inbox could not be updated: ${error}`);
        }
        say(`started ${titleOf(item)}; its task is ${started.dir}`);
      } finally { reservation.release(); }
      return 0;
    }
    default:
      throw new Error(usage);
  }
}
