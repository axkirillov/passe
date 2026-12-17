export type ActivityUpdate = {
  id: string;
  title: string;
  state: "running" | "success" | "attention" | "offer" | "standing" | "tracked";
  icon?: string;
  target?: string;
  detail?: string;
  action?: string;
  secondaryAction?: string;
  actionRecord?: string;
  exclusiveAction?: boolean;
  pane?: string;
  error?: string;
  gone?: true;
};

export type Activity = ActivityUpdate & { startedAt: number; updatedAt: number; dismissed: boolean };

export const activityFadeMs = 6_000;

export function stableError(kind: string, text: string): string {
  const words = text.trim().split("\n")[0]
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "#")
    .replace(/(?:~|\/)[^\s:,'"()]*/g, "#")
    .replace(/\b[0-9a-f]{7,}\b/gi, "#")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${kind}:${words}`;
}

function lingers(item: Activity): boolean {
  return item.state === "attention" || item.state === "offer" || item.state === "standing" || item.state === "tracked";
}

export function activityStore(now: () => number = Date.now, historyLimit = 50) {
  const items = new Map<string, Activity>();
  function recent(): Activity[] {
    return [...items.values()].sort((a, b) => b.updatedAt - a.updatedAt || b.startedAt - a.startedAt);
  }
  function trim() {
    const settled = recent().filter(item => item.state !== "running" && (!lingers(item) || item.dismissed));
    for (const item of settled.slice(historyLimit)) items.delete(item.id);
  }
  return {
    update(update: ActivityUpdate) {
      if (update.gone) {
        items.delete(update.id);
        return;
      }
      const prior = items.get(update.id);
      const taken = prior?.state === "offer" && update.state === "running";
      if (prior && prior.state !== "running" && update.state === "running" && !taken) return;
      const at = now();
      items.set(update.id, { ...update, startedAt: taken ? at : prior?.startedAt ?? at, updatedAt: at, dismissed: !taken && (prior?.dismissed ?? false) });
      trim();
    },
    recent,
    live(): Activity[] {
      return recent().filter(item => !item.dismissed && (item.state !== "success" || now() - item.updatedAt < activityFadeMs));
    },
    dismiss(id: string) {
      const item = items.get(id);
      if (item && item.state !== "running") item.dismissed = true;
      trim();
    },
    clearCompleted() {
      for (const item of items.values()) {
        if (item.state === "success" || item.dismissed) items.delete(item.id);
      }
    },
  };
}
