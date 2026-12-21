import { markers as inheritedMarkers } from "../plugins/claude/markers.ts";

export const sessionMarkers = [
  ...inheritedMarkers,
  "PASSE_SESSION",
  "PASSE_SESSION_DIR",
  "RELAY_SESSION",
  "PASSE_HOST_ADDRESS",
  "SESSION_HOST_RUN",
  "SESSION_HOST_STATE",
] as const;

export function withoutSessionMarkers(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env };
  for (const name of sessionMarkers) delete out[name];
  return out;
}

export function unsettingSessionMarkers(command: readonly string[]): string[] {
  return ["env", ...sessionMarkers.flatMap((name) => ["-u", name]), ...command];
}
