import { mkdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WaitingSession, WakeCondition } from "./plugin-api.ts";

const folder = fileURLToPath(new URL("../fixtures/requests/relay/", import.meta.url));
const requirePlugin = createRequire(import.meta.url);
export const relayFixture = requirePlugin(join(folder, "index.ts")) as {
  lineContribution: import("./plugin-api.ts").LineContribution;
  wakeCondition: WakeCondition;
  relayParkDelay(session: WaitingSession): number;
  relayParkMessage: (api: import("./plugin-api.ts").WaitingApi) => string;
  parkOnUnansweredRelay: (...args: [...Parameters<NonNullable<WakeCondition["offer"]>>, number?]) => Promise<boolean>;
  askToParkOnRelay: (api: import("./plugin-api.ts").WaitingApi, session: WaitingSession, round: string, send: import("./plugin-api.ts").SendLater) => Promise<import("./plugin-api.ts").Result>;
};

export function installRequests(queue: string) {
  const dir = join(dirname(queue), "task", "plugins");
  mkdirSync(dir, { recursive: true });
  symlinkSync(folder, join(dir, "relay"), "dir");
}
