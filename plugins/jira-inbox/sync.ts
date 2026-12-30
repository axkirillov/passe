import { existsSync, readFileSync } from "node:fs";

import { keyOf } from "./tickets.ts";
import { atomic, type InboxItem, type Store } from "./store.ts";
import { runTwg, type RunTwg } from "./twg.ts";

export type Assigned = { key: string; summary: string; url: string; type?: string; blocked?: true };
export type Ledger = Record<string, string>;
export type Plan = { add: Assigned[]; drop: { key: string; item?: string }[]; mark: { item: string; text: string }[] };
export type Synced = { added: string[]; removed: string[]; underway: string[]; marked: string[]; blockedChanged: boolean; orderMoved: boolean };
export type Syncing = { keepEdited?: boolean; jql: string; flaggedJql: string; blockedFile: string; sprintJql: string; firstJql: string; started?: string[]; run?: RunTwg; site: string; inbox: Store; file: string; sprintFile: string; firstFile: string; now?: number };

const pageSize = 100;
const mostPages = 50;

export async function assigned(jql: string, run: RunTwg, site: string, links = false): Promise<Assigned[]> {
  const found = new Map<string, Assigned>();
  const cursors = new Set<string>();
  let after: string | undefined;
  for (let page = 0; page < mostPages; page++) {
    const reply = parseReply(await run(["jira", "workitem", "query", "--jql", jql, "--fields", links ? "summary,issuetype,issuelinks" : "summary,issuetype", "--limit", String(pageSize), ...(after ? ["--after", after] : [])]), site);
    for (const one of reply.issues) found.set(one.key, one);
    if (!reply.next) return [...found.values()];
    if (cursors.has(reply.next)) throw new Error("Jira repeated a page cursor. The inbox was left alone.");
    cursors.add(reply.next);
    after = reply.next;
  }
  throw new Error(`Jira listed more than ${pageSize * mostPages} tickets; the inbox was left alone.`);
}

function parseReply(text: string, site: string): { issues: Assigned[]; next?: string } {
  let said: unknown;
  try { said = JSON.parse(text); }
  catch { throw new Error("twg did not reply with JSON."); }
  const issues = (said as { data?: { issues?: unknown } } | null)?.data?.issues;
  if (!Array.isArray(issues)) throw new Error("twg replied without data.issues.");
  const page = (said as { pageInfo?: { hasNextPage?: unknown; nextCursor?: unknown } }).pageInfo;
  const next = page?.hasNextPage === true && typeof page.nextCursor === "string" && page.nextCursor ? page.nextCursor : undefined;
  if (page?.hasNextPage === true && !next?.trim()) throw new Error("Jira omitted the next page cursor. The inbox was left alone.");
  return { issues: issues.flatMap((issue) => assignedOf(issue, site)), next };
}

type Link = {
  type?: { name?: string; inward?: string };
  inwardIssue?: { fields?: { status?: { statusCategory?: { key?: string } } } };
};

function blocksTicket(link: Link): boolean {
  return !!link.inwardIssue && (link.type?.name === "Blocks" || link.type?.inward === "is blocked by")
    && link.inwardIssue.fields?.status?.statusCategory?.key !== "done";
}

function assignedOf(issue: unknown, site: string): Assigned[] {
  if (typeof issue !== "object" || issue === null) return [];
  const { key, summary, url, issuetype, issuelinks, fields } = issue as { key?: unknown; summary?: unknown; url?: unknown; issuetype?: unknown; issuelinks?: unknown; fields?: { summary?: unknown; issuetype?: unknown; issuelinks?: unknown } };
  if (typeof key !== "string" || !key) return [];
  const upper = key.toUpperCase();
  const said = typeof summary === "string" ? summary : typeof fields?.summary === "string" ? fields.summary : "";
  const type = issueTypeOf(issuetype) ?? issueTypeOf(fields?.issuetype);
  const resolved = typeof url === "string" && url ? url : site ? `https://${site}/browse/${upper}` : "";
  if (!resolved) throw new Error("Jira site is not configured.");
  const links = issuelinks ?? fields?.issuelinks;
  const blocked = Array.isArray(links) && links.some(blocksTicket);
  return [{ ...(blocked ? { blocked: true as const } : {}), key: upper, summary: said.trim(), url: resolved, ...(type ? { type } : {}) }];
}

function issueTypeOf(said: unknown): string | undefined {
  const name = typeof said === "string" ? said : typeof said === "object" && said !== null ? (said as { name?: unknown }).name : undefined;
  return typeof name === "string" && name.trim() ? name.trim() : undefined;
}

export function itemText({ key, summary, url, type }: Assigned): string {
  const body = `${[key, summary].filter(Boolean).join(" ")}\n${url}`;
  if (!type) return body;
  const scalar = /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(type) ? type : JSON.stringify(type);
  return `---\ntype: ${scalar}\n---\n${body}`;
}

export function startedKeys(requests: string[]): string[] {
  return [...new Set(requests.flatMap((text) => keyOf(text) ?? []))];
}

export function plan(tickets: Assigned[], items: InboxItem[], ledger: Ledger, started: string[] = []): Plan {
  const underway = new Set(started);
  const waiting = tickets.filter((one) => !underway.has(one.key));
  const listed = new Set(waiting.map((one) => one.key));
  const named = new Set(items.map((item) => keyOf(item.text)));
  const present = new Set(items.map((item) => item.id));
  const byId = new Map(items.map((item) => [item.id, item]));
  const unmarked = (ticket: Assigned) => {
    const item = byId.get(ledger[ticket.key] ?? "");
    return item && item.editedAt === undefined && ticket.type && item.text === itemText({ ...ticket, type: undefined }) ? [{ item: item.id, text: itemText(ticket) }] : [];
  };
  return {
    add: waiting.filter((one) => !Object.hasOwn(ledger, one.key) && !named.has(one.key)).reverse(),
    drop: Object.entries(ledger).filter(([key]) => !listed.has(key)).map(([key, id]) => (present.has(id) ? { key, item: id } : { key })),
    mark: waiting.filter((one) => Object.hasOwn(ledger, one.key)).flatMap(unmarked),
  };
}

export function readLedger(file: string): Ledger {
  if (!existsSync(file)) return {};
  let said: unknown;
  try { said = JSON.parse(readFileSync(file, "utf8")); }
  catch (e) { throw new Error(`${file}: ${e instanceof Error ? e.message : String(e)}`); }
  if (typeof said !== "object" || said === null || Array.isArray(said)) throw new Error(`${file}: expected an object of ticket key to inbox item id.`);
  return Object.fromEntries(Object.entries(said).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

export function writeLedger(ledger: Ledger, file: string): void {
  atomic(file, JSON.stringify(ledger, null, 2) + "\n");
}

export function readKeys(file: string): string[] {
  try {
    const said: unknown = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(said) ? said.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

export function withdraw(key: string, inbox: Store, file: string, keepEdited = true): boolean {
  const ledger = readLedger(file);
  if (Object.hasOwn(ledger, key)) {
    const id = ledger[key]!;
    if (!id) return false;
    if (!keepEdited || inbox.list().find(item => item.id === id)?.editedAt === undefined) return inbox.remove(id, keepEdited);
  }
  ledger[key] = "";
  writeLedger(ledger, file);
  return false;
}

export async function syncInbox({ keepEdited = true, jql, flaggedJql, blockedFile, sprintJql, firstJql, started = [], run = runTwg, site, inbox, file, sprintFile, firstFile, now = Date.now() }: Syncing): Promise<Synced> {
  const tickets = await assigned(jql, run, site, true);
  const flagged = new Set((await assigned(flaggedJql, run, site)).map(ticket => ticket.key));
  const blocked = tickets.filter(ticket => ticket.blocked || flagged.has(ticket.key)).map(ticket => ticket.key).sort();
  const sprint = (await assigned(sprintJql, run, site)).map((one) => one.key);
  const first = (await assigned(firstJql, run, site)).map((one) => one.key);
  const ledger = readLedger(file);
  const items = inbox.list();
  const edited = new Set(items.filter(item => item.editedAt !== undefined).map(item => item.id));
  const planned = plan(tickets, items, ledger, started);
  const added: string[] = [];
  const removed: string[] = [];
  const underway: string[] = [];
  planned.add.forEach((ticket, i) => {
    ledger[ticket.key] = inbox.add(itemText(ticket), now + i).id;
    added.push(ticket.key);
  });
  for (const { key, item } of planned.drop) {
    if (item && !(keepEdited && edited.has(item)) && inbox.remove(item, keepEdited)) (started.includes(key) ? underway : removed).push(key);
    delete ledger[key];
  }
  const marked = planned.mark.flatMap(({ item, text }) => (inbox.rewrite(item, text) ? [item] : []));
  if (added.length || planned.drop.length) writeLedger(ledger, file);
  const sprintMoved = saveKeys(sprint, sprintFile);
  const firstMoved = saveKeys(first, firstFile);
  const blockedChanged = saveKeys(blocked, blockedFile);
  return { added, removed, underway, marked, blockedChanged, orderMoved: sprintMoved || firstMoved };
}

function saveKeys(keys: string[], file: string): boolean {
  if (JSON.stringify(keys) === JSON.stringify(readKeys(file))) return false;
  atomic(file, JSON.stringify(keys) + "\n");
  return true;
}
