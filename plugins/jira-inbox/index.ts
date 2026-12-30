import { join } from "node:path";

import { settingsFor } from "./settings.ts";
import { readKeys, startedKeys, syncInbox, withdraw } from "./sync.ts";
import { keyOf, ticketOfRequest } from "./tickets.ts";
import type { Store, InboxItem } from "./store.ts";
import type { RunTwg } from "./twg.ts";

type Context = { taskHome: string; inbox: Store };

export function priority(items: InboxItem[], sprint: string[], first: string[]): string[] {
  const rank = new Map(sprint.map((key, index) => [key, index]));
  const firstKeys = new Set(first);
  const ranked: { id: string; rank: number }[] = [];
  for (const { id, text } of items) {
    const key = keyOf(text);
    if (key && (rank.has(key) || firstKeys.has(key))) ranked.push({ id, rank: rank.get(key) ?? sprint.length });
  }
  return ranked.sort((a, b) => a.rank - b.rank).map(({ id }) => id);
}

export function jiraSource(run?: RunTwg, settings = settingsFor, now = Date.now) {
  let syncedAt = -Infinity;
  let syncing = false;
  let complaint: string | undefined;
  return {
    issueLink({ taskHome }: { taskHome: string }, text: string) {
      if (!keyOf(text)) return;
      const config = settings(taskHome);
      if (!config) return;
      const ticket = ticketOfRequest(text, config.site);
      return ticket && { label: ticket.key, url: ticket.url };
    },
    async sync({ taskHome, inbox, openRequests, manual }: Context & { openRequests(): string[]; manual?: boolean }) {
      const config = settings(taskHome);
      if (!config || syncing || (!manual && now() - syncedAt < config.everySeconds * 1000)) return false;
      syncing = true;
      try {
        const result = await syncInbox({ ...config, inbox, run, now: now(), started: startedKeys(openRequests()), file: join(taskHome, "jira-inbox.json"), blockedFile: join(taskHome, "jira-blocked.json"), sprintFile: join(taskHome, "jira-sprint.json"), firstFile: join(taskHome, "jira-first.json") });
        complaint = undefined;
        return Boolean(result.added.length || result.removed.length || result.underway.length || result.marked.length || result.blockedChanged || result.orderMoved);
      } catch (e) {
        if (manual) throw e;
        const why = e instanceof Error ? e.message : String(e);
        if (why !== complaint) process.stderr.write(`passe: Jira was not checked: ${why}\n`);
        complaint = why;
        return false;
      } finally {
        syncedAt = now();
        syncing = false;
      }
    },
    blocked({ taskHome }: Context, items: InboxItem[]) {
      if (!settings(taskHome)) return [];
      const keys = new Set(readKeys(join(taskHome, "jira-blocked.json")));
      return items.filter(item => keys.has(keyOf(item.text) ?? "")).map(item => item.id);
    },
    priority({ taskHome }: Context, items: InboxItem[]) {
      return settings(taskHome) ? priority(items, readKeys(join(taskHome, "jira-sprint.json")), readKeys(join(taskHome, "jira-first.json"))) : [];
    },
    take({ taskHome, inbox }: Context, text: string) {
      const key = keyOf(text);
      const config = settings(taskHome);
      return Boolean(key && config && withdraw(key, inbox, join(taskHome, "jira-inbox.json"), config.keepEdited));
    },
  };
}

export const inboxSource = jiraSource();
