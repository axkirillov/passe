import "./fixture-profiles.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function useFixturePlugins(queue: string, ...names: string[]) {
  const home = join(dirname(queue), "task");
  mkdirSync(home, { recursive: true });
  const paths = names.map(name => fileURLToPath(new URL(`../plugins/${name}`, import.meta.url)));
  writeFileSync(join(home, "init.ts"), `export default function (passe) { for (const path of ${JSON.stringify(paths)}) passe.use(path); }\n`, { flag: "wx" });
}
