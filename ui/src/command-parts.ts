type CommandPart = { text: string; role?: "invocation" | "reference" | "arguments" };

export function commandParts(command: string): CommandPart[] {
  if (/[^\w./:%@=+~ -]/.test(command)) return [{ text: command }];
  const words = command.split(/( +)/);
  const firstArgument = words.findIndex(word => /^(?:https?:\/\/|-)/.test(word));
  if (firstArgument < 2) return [{ text: command }];
  const parts: CommandPart[] = [{ role: "invocation", text: words.slice(0, firstArgument - 1).join("") }];
  let i = firstArgument;
  parts.push({ text: words[i - 1] });
  if (words[i].startsWith("http")) {
    parts.push({ role: "reference", text: words[i++] });
    if (i < words.length) parts.push({ text: words[i++] });
  }
  if (i < words.length) parts.push({ role: "arguments", text: words.slice(i).join("") });
  return parts;
}
