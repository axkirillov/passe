import { createTmux } from "../plugins/tmux/multiplexer.ts";
import { quote } from "./agent-launch.ts";
import { forgetPanes } from "./panes.ts";
import { searchPath } from "./paths.ts";

export type { Pane, Reading, Sent, Respawned } from "./multiplexer-api.ts";
export const { tmux, binary, invocation, pasteSteps, respawn, focus, stop: killSession, attachCommand, longestInlineCommand, tmuxMultiplexer, bornSize, paneField } = createTmux({ quote, forgetPanes, searchPath });
