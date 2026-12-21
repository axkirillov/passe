import { adapterFor } from "./multiplexer-plugins.ts";

export type { Pane, Reading, Sent, Respawned } from "./plugin-api.ts";

export function tmux(args: string[]): string {
  const adapter = adapterFor("tmux");
  if (adapter.kind !== "pane" || !adapter.run) throw new Error("The tmux plugin does not offer a command runner.");
  return adapter.run(args);
}
