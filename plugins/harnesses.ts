import { harnessPlugin as claude } from "./claude/harness.ts";
import { harnessPlugin as pi } from "./pi/harness.ts";

export function bundledHarnesses() { return [claude, pi]; }
