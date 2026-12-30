const frontMatter = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/;
const bodyOf = (text: string) => text.trimStart().replace(frontMatter, "");

export type Ticket = { key: string; url: string };

const key = String.raw`[A-Z]{2,}[A-Z0-9]*-\d{2,}`;
const linkedKey = String.raw`[A-Z][A-Z0-9]*-\d+`;
const link = String.raw`https?:\/\/([a-z0-9-]+\.atlassian\.net)\/browse\/(${linkedKey})(?:[?#]\S*)?`;

const keyAlone = new RegExp(`^(${key})$`, "i");
const linkAlone = new RegExp(`^${link}$`, "i");
const keySummaryThenLink = new RegExp(`^(${linkedKey})(?:[ \\t][^\\n]*)?\\r?\\n[ \\t]*${link}$`, "i");

export function keyOf(text: string): string | undefined {
  const request = bodyOf(text).trim();
  const named = keyAlone.exec(request);
  if (named) return named[1]!.toUpperCase();
  const linked = linkAlone.exec(request);
  if (linked) return linked[2]!.toUpperCase();
  const synced = keySummaryThenLink.exec(request);
  if (synced && synced[1]!.toUpperCase() === synced[3]!.toUpperCase()) return synced[3]!.toUpperCase();
  return undefined;
}

export function ticketOfRequest(text: string, defaultSite?: string): Ticket | undefined {
  const name = keyOf(text);
  if (!name) return;
  const request = bodyOf(text).trim();
  const host = linkAlone.exec(request)?.[1] ?? keySummaryThenLink.exec(request)?.[2] ?? defaultSite;
  return host ? onSite(name, host) : undefined;
}

function onSite(named: string, host: string): Ticket {
  const upper = named.toUpperCase();
  return { key: upper, url: `https://${host.toLowerCase()}/browse/${upper}` };
}
