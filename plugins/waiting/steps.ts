import type { WaitingAction } from "passe/plugin-api";

export const steps: readonly WaitingAction[] = [
  { act: "snooze", label: "Snooze it…", says: "as Park, and it comes back at a time you choose" },
  { act: "schedule", label: "Schedule it…", says: "as Park, and it comes back when a condition you write is true" },
];
