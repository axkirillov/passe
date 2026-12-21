export type TaskExcerpt = { source: "log" | "request"; text: string };

const excerptLimit = 3;
const previewLength = 160;
const leadingContext = 24;

export function taskExcerpts(log: string, request: string, terms: string[]): TaskExcerpt[] {
  const notes = rows(log).filter(line => !line.startsWith("#"));
  const fallback = (count: number): TaskExcerpt[] => notes.slice(0, count).map(text => ({ source: "log", text }));
  if (terms.length === 0) return fallback(1);

  const candidates = ([
    ...notes.map(text => ({ source: "log" as const, text })),
    ...rows(request).map(text => ({ source: "request" as const, text })),
  ]).flatMap(({ source, text }) => {
    const hits = terms.filter(term => text.toLowerCase().includes(term));
    if (hits.length === 0) return [];
    const excerpt = preview(text, hits);
    return [{ source, text: excerpt, hits: hits.filter(term => excerpt.toLowerCase().includes(term)) }];
  });
  if (candidates.length === 0) return fallback(excerptLimit);

  const uncovered = new Set(terms);
  const selected = new Set<number>();
  while (selected.size < Math.min(excerptLimit, candidates.length)) {
    let best = -1;
    let score = -1;
    candidates.forEach((candidate, index) => {
      if (selected.has(index)) return;
      const covered = candidate.hits.filter(term => uncovered.has(term)).length;
      if (covered > score) { best = index; score = covered; }
    });
    selected.add(best);
    for (const term of candidates[best].hits) uncovered.delete(term);
  }
  return candidates.filter((_, index) => selected.has(index))
    .map(({ source, text }) => ({ source, text }));
}

function rows(text: string): string[] {
  return [...new Set(text.split("\n").map(line => line.trim()).filter(Boolean))];
}

function preview(text: string, terms: string[]): string {
  const first = Math.min(...terms.map(term => text.toLowerCase().indexOf(term)));
  const from = characterBoundary(text, Math.max(0, first - leadingContext));
  const to = characterBoundary(text, Math.min(text.length, Math.max(from + previewLength, first + Math.max(...terms.map(term => term.length)))));
  return `${from > 0 ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`;
}

function characterBoundary(text: string, index: number): number {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index;
}
