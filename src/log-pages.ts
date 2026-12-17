export type LogPage = { title: string; href: string; depth: number };

const entry = /^(\s*)[-*+]\s+\[([^\]]*)\]\(([^)\s]+)\)\s*$/;

export function parse(text: string): LogPage[] {
  const out: LogPage[] = [];
  for (const line of text.split("\n")) {
    const hit = entry.exec(line);
    if (!hit) continue;
    const title = hit[2].trim();
    const href = hit[3].trim();
    if (!title || !href || !href.endsWith(".md") || href.includes("..") || href.startsWith("/")) continue;
    if (out.some((c) => c.href === href)) continue;
    out.push({ title, href, depth: depthOf(hit[1], out) });
  }
  return out;
}

function depthOf(indent: string, sofar: LogPage[]): number {
  const width = indent.replace(/\t/g, "    ").length;
  if (width === 0 || sofar.length === 0) return 0;
  return 1;
}

export function bookTitle(text: string): string | undefined {
  for (const line of text.split("\n")) {
    const hashed = /^#{1,6}\s+(\S.*?)\s*$/.exec(line);
    if (hashed) return hashed[1];
  }
  return undefined;
}

export function summary(title: string, logPages: LogPage[]): string {
  const lines = [`# ${title}`, ""];
  for (const c of logPages) lines.push(`${c.depth > 0 ? "  " : ""}- [${c.title}](${c.href})`);
  lines.push("");
  return lines.join("\n");
}

export function href(title: string, taken: Iterable<string> = []): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "page";
  const used = new Set(taken);
  let name = `${base}.md`;
  let n = 2;
  while (used.has(name)) name = `${base}-${n++}.md`;
  return name;
}
