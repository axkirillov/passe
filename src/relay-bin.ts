import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function relayBin(): { path: string } | { why: string } {
  const named = process.env.RELAY_BIN;
  if (named) {
    return runnableFile(named)
      ? { path: named }
      : { why: `\`$RELAY_BIN\` is set to \`${named}\`, which is not an executable file.` };
  }
  const installed = join(homedir(), ".local", "bin", "relay");
  return { path: runnableFile(installed) ? installed : "relay" };
}

function runnableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function relayPath(): string {
  const named = [
    join(homedir(), ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  const inherited = (process.env.PATH || "").split(":").filter(Boolean);
  return [...named, ...inherited.filter((q) => !named.includes(q))].join(":");
}
