type Text = { id: string; text: string; why?: string };
type Book = { id: string; title?: string; task?: string; text: string };
type Source = { texts(ids: string[]): Promise<Text[]>; requests(): Promise<Record<string, string>> };

export function taskSearch(books: Book[], source: Source, changed: () => void) {
  const texts = new Map<string, Text>();
  const pending = new Map<string, Promise<void>>();
  const normalized = new Map<string, string>();
  let requests: Record<string, string> = {};
  let requestState: "idle" | "loading" | "ready" | "failed" = "idle";
  let active = true;
  let wanted = false;
  let indexing = false;

  async function read(ids: string[]): Promise<void> {
    const missing = ids.filter(id => !texts.has(id) && !pending.has(id));
    if (missing.length) {
      const job = (async () => {
        try {
          const found = await source.texts(missing);
          if (!active) return;
          for (const id of missing) texts.set(id, found.find(text => text.id === id) ?? { id, text: "", why: "No text was returned." });
        } catch (error) {
          if (!active) return;
          for (const id of missing) texts.set(id, { id, text: "", why: String(error) });
        } finally {
          for (const id of missing) { pending.delete(id); normalized.delete(id); }
          if (active) changed();
        }
      })();
      for (const id of missing) pending.set(id, job);
    }
    await Promise.all(ids.map(id => pending.get(id)));
  }

  async function index() {
    if (indexing || !active) return;
    indexing = true;
    try {
      for (;;) {
        if (!wanted || !active) break;
        const ids = books.filter(book => !texts.has(book.id)).slice(0, 16).map(book => book.id);
        if (!ids.length) break;
        await read(ids);
      }
    } finally { indexing = false; }
    if (!wanted || !active || requestState !== "idle") return;
    requestState = "loading";
    changed();
    try {
      const found = await source.requests();
      if (!active) return;
      requests = found;
      normalized.clear();
      requestState = "ready";
    } catch { if (active) requestState = "failed"; }
    if (active) changed();
  }

  return {
    dispose() { active = false; wanted = false; },
    search(on: boolean) {
      wanted = on;
      if (on) void index();
    },
    preview(id: string) { if (active) void read([id]); },
    text(id: string) { return texts.get(id); },
    request(id: string) { return requests[id] ?? ""; },
    haystack(book: Book) {
      let text = normalized.get(book.id);
      if (text === undefined) {
        text = `${book.title ?? ""} ${book.id} ${book.task ?? ""} ${texts.get(book.id)?.text ?? ""} ${requests[book.id] ?? ""}`.toLowerCase();
        normalized.set(book.id, text);
      }
      return text;
    },
    status() {
      if (!wanted) return "";
      const failed = [...texts.values()].filter(text => text.why).length;
      if (texts.size < books.length) return `Searching log text: ${texts.size} of ${books.length} tasks…${failed ? ` ${failed} unreadable.` : ""}`;
      if (requestState === "idle" || requestState === "loading") return `Searching saved Request titles and replies…${failed ? ` ${failed} logs unreadable.` : ""}`;
      if (failed || requestState === "failed") return `Search incomplete: ${failed ? `${failed} logs unreadable. ` : ""}${requestState === "failed" ? "Request search failed. " : ""}Refresh to retry.`;
      return "Searched log text and saved Request titles and replies.";
    },
    complete() { return texts.size === books.length && ![...texts.values()].some(text => text.why) && requestState === "ready"; },
  };
}
