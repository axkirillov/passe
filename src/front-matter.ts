const fenced = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

export function frontMatterOf(text: string): string | undefined {
  const found = fenced.exec(text.trimStart());
  return found ? found[1] ?? "" : undefined;
}

export function bodyOf(text: string): string {
  const start = text.trimStart();
  const found = fenced.exec(start);
  return found ? start.slice(found[0].length) : text;
}

export function withFrontMatter(fields: Record<string, string | undefined>, body: string): string {
  const lines = Object.entries(fields).flatMap(([key, value]) => (value === undefined ? [] : [`${key}: ${plainScalar.test(value) ? value : JSON.stringify(value)}`]));
  return lines.length ? `---\n${lines.join("\n")}\n---\n${body}` : body;
}

const plainScalar = /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/;
