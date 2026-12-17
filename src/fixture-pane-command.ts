import type { Spec } from "./agent-launch.ts";

export function wordsOf(command: string): string[] {
  return [...command.matchAll(/'((?:[^']|'\\'')*)'/g)].map((match) => match[1]!.replaceAll("'\\''", "'"));
}

export function specIn(command: string): Spec | undefined {
  const words = wordsOf(command);
  if (words[0] !== "exec" || words[1] !== "env") return undefined;
  let at = 2;
  while (words[at] === "-u") at += 2;
  const env: Record<string, string> = {};
  for (; at < words.length && /^[A-Z_][A-Z0-9_]*=/.test(words[at]!); at++) {
    const [key, ...value] = words[at]!.split("=");
    env[key!] = value.join("=");
  }
  return { argv: words.slice(at), env };
}
