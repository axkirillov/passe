import { insidePath, machineExtension, onMachine } from "./machine.ts";
import { agentDir } from "./paths.ts";
import type { HarnessHost } from "./plugin-api.ts";
import { recordDir } from "./session-record.ts";
import { withoutSessionMarkers } from "./session-markers.ts";
import { addTo, lines, noTokens, number } from "./token-count.ts";
import { condense, labelOf, when } from "./transcript.ts";
import { mainCheckout } from "./worktree.ts";

export function harnessHost(): HarnessHost {
  return {
    agentDir, recordDir, mainCheckout, onMachine, insidePath, withoutSessionMarkers,
    machinePath: (key, machine) => machineExtension(key)(machine),
    condense, labelOf, when, addTo, lines, noTokens, number,
  };
}
