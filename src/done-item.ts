export type DoneItem = { id: string; name: string; link?: { label: string; url: string }; task?: string; doneAt: number };

export const doneRanges = ["today", "yesterday", "last 7 days", "last 30 days", "all"] as const;

export type DoneRange = (typeof doneRanges)[number];

export function startOf(range: DoneRange, now: Date): number {
  if (range === "all") return -Infinity;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (range === "today") return midnight;
  if (range === "yesterday") return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const days = range === "last 7 days" ? 7 : 30;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1).getTime();
}

export function within(items: DoneItem[], range: DoneRange, now: Date): DoneItem[] {
  const from = startOf(range, now);
  const until = range === "yesterday" ? startOf("today", now) : Infinity;
  return items.filter((item) => item.doneAt >= from && item.doneAt < until);
}
