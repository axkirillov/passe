import type { Result } from "./lifecycle.ts";
import type { Session } from "./line.ts";
import { sameParkingSession } from "./parking-target.ts";
import type { LineButton } from "./plugins.ts";
import { waitingFor } from "./rowmenu.ts";

function groupOf(row: Session): LineButton["group"] {
  return row.bucket === "needsYou" ? (row.relay ? "relay" : "promptUp") : row.bucket;
}

export async function runLineButton(button: LineButton, sessions: () => Promise<Session[]>, park: (row: Session) => Promise<Result>): Promise<Result> {
  const selected = (await sessions()).filter(row => groupOf(row) === button.group);
  return button.run(selected.map(source => ({
    worktree: source.worktree,
    async park(): Promise<Result> {
      const live = await sessions();
      const row = live.find(s => sameParkingSession(s, source));
      if (!row || row.unseen || groupOf(row) !== button.group) return { ok: false, why: `${source.worktree} is no longer in this group.` };
      const waiting = waitingFor(row);
      if (waiting) return { ok: false, why: `${row.worktree}: ${waiting}` };
      if (row.handingOff || row.moving || row.restarting || live.some(s => s !== row && s.cwd === row.cwd)) {
        return { ok: false, why: `${row.worktree}: the session is changing or shares its worktree. Check its row before parking.` };
      }
      return park(row);
    },
  })));
}
