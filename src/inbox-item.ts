import { bodyOf } from "./front-matter.ts";
import { ticketKeyOfRequest, ticketOfRequest, type Ticket } from "./ticket-text.ts";

export type InboxItem = { id: string; text: string; addedAt: number; editedAt?: number };
export type Heading = { ticket?: { key: string }; title: string };
export type Listed = InboxItem & { onTop?: true };
export type Source = "jira" | "notes";

export const readSlackConversation = "This task links a Slack message. Before you act, read the whole conversation with ~/.agents/skills/slack/slack: every reply in its thread (replies CHANNEL THREAD_TS, following every page), and the channel messages around it (history CHANNEL --latest TS --inclusive).";

const slackPermalink = /\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})/gi;

export function slackMessagesIn(text: string): { channel: string; ts: string }[] {
  return [...text.matchAll(slackPermalink)].map(([, channel, seconds, micros]) => ({ channel: channel!.toUpperCase(), ts: `${seconds}.${micros}` }));
}

export function titleOf(item: Pick<InboxItem, "text">): string {
  return bodyOf(item.text).trim().split("\n")[0]!.trim();
}

export function ticketIn(item: Pick<InboxItem, "text">, defaultSite?: string): Ticket | undefined {
  return ticketOfRequest(item.text, defaultSite);
}

export function sourceOf(item: Pick<InboxItem, "text">): Source {
  return ticketKeyOfRequest(item.text) ? "jira" : "notes";
}

export function headingOf(item: Pick<InboxItem, "text">): Heading {
  const title = titleOf(item);
  const key = ticketKeyOfRequest(item.text);
  if (!key) return { title };
  const led = title.toUpperCase().startsWith(key) ? title.slice(key.length).replace(/^[\s:–—-]+/, "").trim() : title;
  return { ticket: { key }, title: led || title };
}
