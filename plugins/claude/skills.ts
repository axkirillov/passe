import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function prepareSkills(staging: string, name: string) {
  if (existsSync(join(staging, "skills")) && !existsSync(join(staging, ".claude-plugin", "plugin.json"))) {
    mkdirSync(join(staging, ".claude-plugin"), { recursive: true });
    writeFileSync(
      join(staging, ".claude-plugin", "plugin.json"),
      `${JSON.stringify({ name, version: "0.1.0", description: `Skills from passe plugin ${name}.` }, null, 2)}\n`,
    );
  }
}
