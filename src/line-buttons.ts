import type { Result } from "./lifecycle.ts";
import type { Line, Session } from "./line.ts";
import { sameParkingSession } from "./parking-target.ts";
import type { LineParkResult } from "./plugin-api.ts";
import type { LineButton, LineGroup } from "./plugins.ts";
import { waitingFor } from "./rowmenu.ts";

function members(line: Line, groups: (line: Line) => LineGroup[], id: string): Session[] {
  const group = groups(line).find(one => one.id === id);
  const ids = new Set(group?.rows.filter(row => row.kind === "session").map(row => row.id));
  return line.sessions.filter(row => ids.has(row.sessionId));
}

export async function runLineButton(button: LineButton, read: () => Promise<Line>, groups: (line: Line) => LineGroup[], park: (row: Session) => Promise<Result>): Promise<Result> {
  const selected = members(await read(), groups, button.group);
  return button.run(selected.map(source => ({
    worktree: source.worktree,
    async park(): Promise<LineParkResult> {
      const line = await read();
      const live = line.sessions;
      const row = members(line, groups, button.group).find(s => sameParkingSession(s, source));
      if (!row || row.unseen) return { ok: false, why: `${source.worktree} is no longer in this group.`, skipped: "left-group" };
      const waiting = waitingFor(row);
      if (waiting) return { ok: false, why: `${row.worktree}: ${waiting}`, ...(!row.stalled && { skipped: "in-transition" as const }) };
      if (row.handingOff || row.moving || row.restarting) {
        return { ok: false, why: `${row.worktree}: the session is already handing off, moving or restarting.`, skipped: "in-transition" };
      }
      if (live.some(s => s !== row && s.cwd === row.cwd)) {
        return { ok: false, why: `${row.worktree}: the session shares its worktree. Check its row before parking.` };
      }
      return park(row);
    },
  })));
}
