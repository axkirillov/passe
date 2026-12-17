import { basename } from "node:path";

export function relaysOwnWindow(argv: readonly string[]): boolean {
  return argv.some((a) => basename(a) === "shell.cjs");
}
