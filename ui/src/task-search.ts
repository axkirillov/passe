type Text = { id: string; text: string; why?: string };
type Book = { id: string; title?: string; task?: string; text: string };
type Source = { texts(ids: string[]): Promise<Text[]>; relays(): Promise<Record<string, string>> };

export function taskSearch(books: Book[], source: Source, changed: () => void) {
  const texts = new Map<string, Text>();
  const pending = new Map<string, Promise<void>>();
  const normalized = new Map<string, string>();
  let relays: Record<string, string> = {};
  let relayState: "idle" | "loading" | "ready" | "failed" = "idle";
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
    if (!wanted || !active || relayState !== "idle") return;
    relayState = "loading";
    changed();
    try {
      const found = await source.relays();
      if (!active) return;
      relays = found;
      normalized.clear();
      relayState = "ready";
    } catch { if (active) relayState = "failed"; }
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
    relay(id: string) { return relays[id] ?? ""; },
    haystack(book: Book) {
      let text = normalized.get(book.id);
      if (text === undefined) {
        text = `${book.title ?? ""} ${book.id} ${book.task ?? ""} ${texts.get(book.id)?.text ?? ""} ${relays[book.id] ?? ""}`.toLowerCase();
        normalized.set(book.id, text);
      }
      return text;
    },
    status() {
      if (!wanted) return "";
      const failed = [...texts.values()].filter(text => text.why).length;
      if (texts.size < books.length) return `Searching log text: ${texts.size} of ${books.length} tasks…${failed ? ` ${failed} unreadable.` : ""}`;
      if (relayState === "idle" || relayState === "loading") return `Searching saved Relay titles and replies…${failed ? ` ${failed} logs unreadable.` : ""}`;
      if (failed || relayState === "failed") return `Search incomplete: ${failed ? `${failed} logs unreadable. ` : ""}${relayState === "failed" ? "Relay search failed. " : ""}Refresh to retry.`;
      return "Searched log text and saved Relay titles and replies.";
    },
    complete() { return texts.size === books.length && ![...texts.values()].some(text => text.why) && relayState === "ready"; },
  };
}
