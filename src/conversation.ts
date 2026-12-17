import { byFile, harnesses, journalDir, savedHarness } from "./harness-plugins.ts";
import { journalTranscript } from "./journal.ts";
import type { Tail } from "./transcript.ts";

export function conversationTail(agent: string, sessionId: string, cwd: string, file?: string): Tail {
  const plugin = harnesses().get(agent);
  const path = file ?? plugin?.transcriptFile?.(sessionId, cwd);
  return path && plugin?.tail ? plugin.tail(path, cwd) : { steps: [] };
}

export function conversationFile(agent: string, sessionId: string, cwd: string) {
  const plugin = harnesses().get(agent);
  if (!plugin) {
    for (const candidate of harnesses().values()) {
      if (candidate.legacyAgent !== agent || !candidate.legacySessionsDir) continue;
      const file = journalTranscript(sessionId, candidate.legacySessionsDir());
      if (file) return file;
    }
    return;
  }
  if (!byFile(agent)) return plugin.transcriptFile?.(sessionId, cwd);
  const own = journalTranscript(sessionId, journalDir(plugin));
  if (own) return own;
  if (!plugin.legacyOwners?.length) return;
  const older = plugin.legacyAgent && harnesses().get(plugin.legacyAgent);
  const root = older ? journalDir(older) : plugin.legacySessionsDir?.();
  const file = root && journalTranscript(sessionId, root);
  if (file && savedHarness(agent, file) === agent) return file;
}
