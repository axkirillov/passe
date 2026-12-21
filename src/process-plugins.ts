import { workflowsIn, type Plugins } from "./plugins.ts";
import { initWaiting } from "./waiting-load.ts";
import { useWorkflows } from "./workflows-use.ts";

function take(loaded: Plugins): Plugins {
  useWorkflows(workflowsIn(loaded));
  return loaded;
}

export function usePlugins(loaded?: Plugins): Plugins | Promise<Plugins> {
  const ready = initWaiting(loaded);
  return ready instanceof Promise ? ready.then(take) : take(ready);
}

export function readyPlugins(): Promise<void> {
  return Promise.resolve().then(() => usePlugins()).then(() => undefined, (error: unknown) => {
    process.stderr.write(`passe: plugins did not load: ${error instanceof Error ? error.message : String(error)}\n`);
  });
}
