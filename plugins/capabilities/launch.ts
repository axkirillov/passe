import type { LaunchAddition, LaunchHook } from "passe/plugin-api";
import { granted } from "./granted.ts";
import { capabilitiesOf } from "./settings.ts";

export const sessionLaunch: LaunchHook["sessionLaunch"] = (session, passe) => {
  const has = session.task ? granted(passe.taskHome, session.task) : [];
  const parts = [...capabilitiesOf(passe.settings)]
    .filter(([, capability]) => capability.harness === session.harness)
    .map(([name, capability]) => has.includes(name) ? capability.with : capability.without)
    .filter((part): part is LaunchAddition => part !== undefined);
  return {
    flags: parts.flatMap(part => part.flags ?? []),
    settings: parts.map(part => part.settings ?? {}).reduce(merged, {}),
  };
};

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function merged(base: Record<string, unknown>, more: Record<string, unknown>): Record<string, unknown> {
  const result = { ...base };
  for (const [key, value] of Object.entries(more)) {
    const had = result[key];
    result[key] = isObject(had) && isObject(value) ? merged(had, value)
      : Array.isArray(had) && Array.isArray(value) ? [...had, ...value]
      : value;
  }
  return result;
}
