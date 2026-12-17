import { harnessPlugin } from "./harness.ts";
import { journalSessions, journalTranscript, releaseInactiveJournals } from "../../src/journal.ts";
import { piSessionsDir } from "./paths.ts";

export { journalTail as piTail, journalLastWords as piLastWords, journalConversationAt as piConversationAt, type JournalSession as PiSession } from "../../src/journal.ts";

export function piTranscript(id: string, root = piSessionsDir()) {
  return journalTranscript(id, root);
}

export function piSessions(...[processes, panes, root, state, hosted]: [
  Parameters<typeof journalSessions>[0], Parameters<typeof journalSessions>[1], string?, string?, ReadonlySet<string>?
]) {
  const active = new Set(hosted);
  const sessions = journalSessions(processes, panes, harnessPlugin, active, root, state);
  releaseInactiveJournals(active);
  return sessions;
}
