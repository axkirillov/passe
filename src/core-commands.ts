import type { Command, CommandGroup } from "./commands.ts";

export type CoreId = "new-task" | "inbox" | "tasks" | "artifacts" | "worktrees" | "workflows" | "themes" | "plugin-settings" | "models" | "prices" | "settings" | "usage" | "restart-tmux" | "install-update";
export type HarnessUpdate = { id: string; label: string; run(): void };

const core: { id: CoreId; name: string; says: string; group: CommandGroup }[] = [
  { id: "new-task", name: "New Task", says: "write a request and start a task", group: "passe" },
  { id: "inbox", name: "Inbox", says: "work saved for later", group: "passe" },
  { id: "tasks", name: "Tasks", says: "the original request, conversations, relays and log together", group: "passe" },
  { id: "artifacts", name: "Artifacts", says: "every file a task kept, newest first, opened in relay", group: "passe" },
  { id: "worktrees", name: "Worktrees", says: "every worktree on disk, ⌃D to tear one down and ⌃⇧D the finished ones", group: "passe" },
  { id: "workflows", name: "Workflows…", says: "edit the workflows a task can follow", group: "passe" },
  { id: "themes", name: "Themes…", says: "pick or edit the window's colours", group: "passe" },
  { id: "plugin-settings", name: "Plugin Settings…", says: "edit the settings plugins describe", group: "passe" },
  { id: "models", name: "Models…", says: "the models and efforts sessions can run on", group: "passe" },
  { id: "prices", name: "Prices…", says: "what each model costs per token", group: "passe" },
  { id: "settings", name: "Settings…", says: "passe's own settings", group: "passe" },
  { id: "usage", name: "Token Usage…", says: "tokens and cost by task and model", group: "passe" },
  { id: "restart-tmux", name: "Restart tmux Server…", says: "move every agent onto a new tmux server and keep each conversation", group: "upkeep" },
  { id: "install-update", name: "Install Update", says: "install the newest passe build from GitHub", group: "upkeep" },
];

export function coreCommands(run: Record<CoreId, () => void>, updates: readonly HarnessUpdate[] = [], keys: Partial<Record<CoreId, string[]>> = {}): Command[] {
  const commands: Command[] = core.map(({ id, name, says, group }) => ({ id, name, says, group, from: "passe", ...(keys[id]?.length && { keys: keys[id] }), run: run[id] }));
  const harness = updates.map(({ id, label, run }): Command => ({ id: `update-${id}`, name: label, says: `update the ${id} harness`, group: "upkeep", from: "passe", run }));
  const upkeep = commands.findIndex((c) => c.group === "upkeep");
  commands.splice(upkeep, 0, ...harness);
  return commands;
}

export const describedOnly: Record<CoreId, () => void> = Object.fromEntries(core.map(({ id }) => [id, () => {}])) as Record<CoreId, () => void>;
