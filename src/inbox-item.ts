import { bodyOf } from "./front-matter.ts";
import type { InboxItem } from "./plugin-api.ts";
export type { InboxItem };

export type Heading = { ticket?: { key: string }; title: string };
export type Listed = InboxItem & { onTop?: true; blocked?: true };

export function titleOf(item: Pick<InboxItem, "text">): string {
  return bodyOf(item.text).trim().split("\n")[0]!.trim();
}

export function headingOf(item: Pick<InboxItem, "text" | "issue">): Heading {
  const title = titleOf(item);
  const key = item.issue?.label;
  if (!key) return { title };
  const led = title.toUpperCase().startsWith(key.toUpperCase()) ? title.slice(key.length).replace(/^[\s:–—-]+/, "").trim() : title;
  return { ticket: { key }, title: led || title };
}
