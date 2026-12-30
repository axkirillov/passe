import type { LogText } from "../../src/log-browser.ts";
import type { LogMatches } from "../../src/task-index.ts";

type Book = { id: string; title?: string; task?: string };
type Source = {
  texts(ids: string[]): Promise<LogText[]>;
  cancelSearch(): void;
  matches(terms: string[]): Promise<LogMatches>;
  requests(): Promise<Record<string, string>>;
};

export function taskSearch(source: Source, changed: () => void) {
  const previews = new Map<string, LogText>();
  const pending = new Set<string>();
  const normalized = new Map<string, string>();
  let requests: Record<string, string> = {};
  let requestState: "idle" | "loading" | "ready" | "failed" = "idle";
  let active = true;
  let terms: string[] = [];
  let hits: Set<string>[] | undefined;
  let unreadable = 0;
  let failed = false;
  let searching = false;

  async function preview(id: string) {
    if (!active || previews.has(id) || pending.has(id)) return;
    pending.add(id);
    let text: LogText;
    try {
      const found = await source.texts([id]);
      text = found.find(row => row.id === id) ?? { id, text: "", why: "No text was returned." };
    } catch (error) {
      text = { id, text: "", why: String(error) };
    }
    pending.delete(id);
    if (!active) return;
    previews.set(id, text);
    if (previews.size > 16) previews.delete(previews.keys().next().value!);
    changed();
  }

  async function readRequests() {
    requestState = "loading";
    try {
      const found = await source.requests();
      if (!active) return;
      requests = found;
      normalized.clear();
      requestState = "ready";
    } catch { requestState = "failed"; }
    if (active) changed();
  }

  async function searchLogs() {
    if (searching) return;
    searching = true;
    try {
      while (active && terms.length && !hits && !failed) {
        const asked = terms;
        try {
          const result = await source.matches(asked);
          if (!active || terms !== asked) continue;
          hits = result.hits.map(ids => new Set(ids));
          unreadable = result.unreadable;
        } catch {
          if (!active || terms !== asked) continue;
          failed = true;
        }
        changed();
      }
    } finally { searching = false; }
  }

  return {
    dispose() {
      active = false;
      if (searching) source.cancelSearch();
    },
    search(words: string[]) {
      if (!active || (words.length === terms.length && words.every((word, i) => word === terms[i]))) return;
      terms = words;
      hits = undefined;
      failed = false;
      unreadable = 0;
      if (!terms.length) {
        if (searching) source.cancelSearch();
        return;
      }
      void searchLogs();
      if (requestState === "idle") void readRequests();
    },
    preview,
    text(id: string) { return previews.get(id); },
    request(id: string) { return requests[id] ?? ""; },
    matches(book: Book) {
      let text = normalized.get(book.id);
      if (text === undefined) {
        text = `${book.title ?? ""} ${book.id} ${book.task ?? ""} ${requests[book.id] ?? ""}`.toLowerCase();
        normalized.set(book.id, text);
      }
      return terms.every((term, i) => text.includes(term) || hits?.[i]?.has(book.id));
    },
    status() {
      if (!terms.length) return "";
      if (!hits && !failed) return "Searching log text…";
      if (requestState === "loading") return "Searching saved Request titles and replies…";
      const problems = [
        ...(failed ? ["Log search failed."] : []),
        ...(unreadable ? [`${unreadable} logs unreadable.`] : []),
        ...(requestState === "failed" ? ["Request search failed."] : []),
      ];
      return problems.length ? `Search incomplete: ${problems.join(" ")} Refresh to retry.` : "Searched log text and saved Request titles and replies.";
    },
    complete() { return !!hits && !unreadable && requestState === "ready"; },
  };
}
