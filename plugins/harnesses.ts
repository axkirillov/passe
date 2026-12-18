import { harnessPlugin as claude } from "./claude/harness.ts";
import claudeSettings from "./claude/plugin.json" with { type: "json" };
import { harnessPlugin as pi } from "./pi/harness.ts";
import piSettings from "./pi/plugin.json" with { type: "json" };

export function bundledHarnesses() { return [claude, pi]; }
export const bundledHarnessSettings: Readonly<Record<string, unknown>> = { claude: claudeSettings, pi: piSettings };
