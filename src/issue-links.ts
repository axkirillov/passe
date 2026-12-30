import type { InboxSource, IssueLink } from "./plugin-api.ts";

export type IssueSource = Pick<InboxSource, "issueLink"> & { name: string };

export function checkedIssueLink(value: IssueLink): IssueLink {
  if (!value || typeof value.label !== "string" || !value.label.trim() || typeof value.url !== "string") {
    throw new Error("An issue link needs a label and URL.");
  }
  const url = new URL(value.url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Expected an HTTP or HTTPS issue URL without credentials.");
  return { label: value.label.trim(), url: url.href };
}

export function issueLink(sources: readonly IssueSource[], taskHome: string, text: string): IssueLink | undefined {
  for (const source of sources) {
    try {
      const match = source.issueLink?.({ taskHome }, text);
      if (match !== undefined) return checkedIssueLink(match);
    } catch (error) {
      process.stderr.write("passe: issue link from " + source.name + " failed: " + String(error) + "\n");
    }
  }
}
