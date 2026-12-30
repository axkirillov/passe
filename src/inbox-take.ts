import type { reserveItem } from "./inbox.ts";
import { inboxContext, reportSourceError, type Sources } from "./inbox-sources.ts";

export type Taken = { changed: boolean };

export function finishInboxLaunch(ok: boolean, text: string, reservation?: ReturnType<typeof reserveItem>, dir?: string, sources: Sources = []): Taken {
  if (!ok) {
    reservation?.release();
    return { changed: false };
  }
  reservation?.consume();
  const context = inboxContext(dir);
  let changed = !!reservation;
  for (const { name, take } of sources) {
    try { if (take?.(context, text)) changed = true; }
    catch (e) { reportSourceError(name, e); }
  }
  return { changed };
}
