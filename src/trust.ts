import { harnessFor } from "./harness-plugins.ts";

export function trust(agent: string, cwd: string) {
  return harnessFor(agent).trust?.(cwd, false);
}
