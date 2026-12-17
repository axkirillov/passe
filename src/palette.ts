export type CommandId = "worktrees" | "tasks" | "artifacts";

export type Command = {
  id: CommandId;
  name: string;
  letter: string;
  says: string;
  was: string;
};

export const commands: Command[] = [
  { id: "tasks", name: "Tasks", letter: "t", says: "the original request, conversations, relays and log together", was: "" },
  { id: "artifacts", name: "Artifacts", letter: "a", says: "every file a task kept, newest first, opened in relay", was: "" },
  { id: "worktrees", name: "Worktrees", letter: "w", says: "every worktree on disk, ⌃D to tear one down and ⌃⇧D the finished ones", was: "" },
];

export function commandOfLetter(key: string, all: readonly Command[] = commands): Command | undefined {
  return all.find((c) => c.letter === key.toLowerCase());
}

export function plainPalette(all: readonly Command[] = commands): string {
  const lines = [`PASSE PALETTE — ${all.length} commands`, ""];
  const wide = Math.max(...all.map((c) => c.name.length));
  for (const c of all) lines.push(`  ${c.letter}  ${c.name.padEnd(wide)}   ${c.says}`);
  return lines.join("\n");
}
