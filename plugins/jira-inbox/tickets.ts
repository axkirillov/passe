const key = String.raw`[A-Z][A-Z0-9]*-\d+`;
const link = String.raw`https?:\/\/[a-z0-9-]+\.atlassian\.net\/browse\/(${key})(?:[?#]\S*)?`;
const linked = new RegExp(`^${link}$`, "i");
const mirrored = new RegExp(`^(${key})(?:[ \\t][^\\n]*)?\\r?\\n[ \\t]*${link}$`, "i");
const frontMatter = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/;

export function keyOf(text: string): string | undefined {
  const body = text.trim().replace(frontMatter, "").trim();
  if (/^[A-Z]{2,}[A-Z0-9]*-\d{2,}$/i.test(body)) return body.toUpperCase();
  const url = linked.exec(body);
  if (url) return url[1]!.toUpperCase();
  const pair = mirrored.exec(body);
  if (pair && pair[1]!.toUpperCase() === pair[2]!.toUpperCase()) return pair[1]!.toUpperCase();
  return undefined;
}
