import { inboxContext, reportSourceError, type Sources } from "./inbox-sources.ts";

export type Taken = { changed: boolean };

export function takeFromInbox(text: string, id?: string, dir?: string, sources: Sources = []): Taken {
  const context = inboxContext(dir);
  let changed = !!id && context.inbox.remove(id);
  for (const { name, take } of sources) {
    try { if (take?.(context, text)) changed = true; }
    catch (e) { reportSourceError(name, e); }
  }
  return { changed };
}
