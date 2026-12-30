import type { LogText } from "../../src/log-browser.ts";
import type { LogMatches } from "../../src/task-index.ts";

type Book = { id: string; title?: string; task?: string };
type Source = {
  texts(ids: string[]): Promise<LogText[]>;
  cancelSearch(): void;
  matches(terms: string[]): Promise<LogMatches>;
  requests(): Promise<Record<string, string>>;
};

export function taskSearch(source: Source, changed: (previewId?: string) => void) {
  const previews = new Map<string, LogText>();
  const pending = new Set<string>();
  const normalized = new Map<string, string>();
  let requests: Record<string, string> = {};
  let requestState: "idle" | "loading" | "ready" | "failed" = "idle";
  let active = true;
  let terms: string[] = [];
  const hits = new Map<string, Set<string>>();
  const ready = () => terms.every(term => hits.has(term));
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
    changed(id);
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
      while (active && !ready() && !failed) {
        const asked = terms;
        const missing = asked.filter(term => !hits.has(term));
        try {
          const result = await source.matches(missing);
          if (!active || terms !== asked) continue;
          if (result.hits.length !== missing.length) throw new Error("Missing log search results.");
          missing.forEach((term, i) => hits.set(term, new Set(result.hits[i])));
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
      if (unreadable) hits.clear();
      for (const term of hits.keys()) if (!words.includes(term)) hits.delete(term);
      failed = false;
      if (!hits.size) unreadable = 0;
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
      return terms.every(term => text.includes(term) || hits.get(term)?.has(book.id));
    },
    status() {
      if (!terms.length) return "";
      if (!ready() && !failed) return "Searching log text…";
      if (requestState === "loading") return "Searching saved Request titles and replies…";
      const problems = [
        ...(failed ? ["Log search failed."] : []),
        ...(unreadable ? [`${unreadable} logs unreadable.`] : []),
        ...(requestState === "failed" ? ["Request search failed."] : []),
      ];
      return problems.length ? `Search incomplete: ${problems.join(" ")} Refresh to retry.` : "Searched log text and saved Request titles and replies.";
    },
    complete() { return terms.length > 0 && ready() && !unreadable && requestState === "ready"; },
  };
}
