import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

import { offerOf, piBehind, piCheckMs, piDevLatest, piRunner, updatePi } from "./update.ts";
import { model } from "./model.ts";
import type { HarnessPlugin } from "../../src/harness-api.ts";
import { piSessionsDir, piSettingsFile, piStateDir, piTrustFile } from "./paths.ts";
import { insidePath, onMachine } from "../../src/machine.ts";

export function trustPi(cwd: string, store = piTrustFile()): string | undefined {
  const target = onMachine(cwd) ? insidePath(cwd) : realpathSync(cwd);
  return locked(store, () => {
    const data = read(store);
    for (let dir = target; ; ) {
      if (typeof data[dir] === "boolean") return undefined;
      const up = dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    data[target] = true;
    const sorted: Record<string, boolean | null> = {};
    for (const key of Object.keys(data).sort()) sorted[key] = data[key];
    writeFileSync(store, JSON.stringify(sorted, null, 2) + "\n");
    return target;
  });
}

function read(store: string): Record<string, boolean | null> {
  if (!existsSync(store)) return {};
  const parsed = JSON.parse(readFileSync(store, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`the pi trust store ${store} is not an object.`);
  for (const value of Object.values(parsed)) {
    if (value !== true && value !== false && value !== null) throw new Error(`the pi trust store ${store} holds a value that is not true, false or null.`);
  }
  return parsed;
}

function locked<T>(store: string, write: () => T): T {
  const lock = `${store}.lock`;
  mkdirSync(dirname(store), { recursive: true });
  for (let attempt = 1; ; attempt++) {
    try { mkdirSync(lock); break; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || attempt === 10) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { return write(); }
  finally { rmSync(lock, { recursive: true, force: true }); }
}

export function piDefaults(file = piSettingsFile()): { provider: string; model: string } | undefined {
  let settings: { defaultProvider?: unknown; defaultModel?: unknown };
  try {
    settings = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
  const provider = typeof settings.defaultProvider === "string" ? settings.defaultProvider.trim() : "";
  const model = typeof settings.defaultModel === "string" ? settings.defaultModel.trim() : "";
  return provider && model ? { provider, model } : undefined;
}

function resumed(args?: string): string | undefined {
  if (!args) return undefined;
  const match = args.match(/(?:^|\s)["']?\+PiResume\s+([^"']+?\.jsonl|[0-9a-f-]{36})["']?(?:\s|$)/i);
  if (match) return match[1]?.trim();
  const direct = args.match(/(?:^|\s)--session\s+(?:"([^"]+)"|'([^']+)'|([^"']+?\.jsonl|[0-9a-f-]{36}))(?=\s|$)/i);
  return (direct?.[1] ?? direct?.[2] ?? direct?.[3])?.trim();
}

export const harnessPlugin: HarnessPlugin = {
  version: 1, model, resumeBy: "transcript",
  resumeArgument: resumed, sessionsDir: piSessionsDir, stateDir: piStateDir,
  trust: cwd => trustPi(cwd), defaultModel: piDefaults,
  usageContext: () => ({ piSessionsDir: piSessionsDir() }),
  updates: {
    label: "Update Pi", every: piCheckMs,
    async check(env) {
      const behind = await piBehind(piRunner(env), piDevLatest, env);
      return behind && offerOf(behind);
    },
    run: env => updatePi(piRunner(env)),
  },
  probe: { list: ["pi", "--list-models"] },
  matches: args => /^(?:\S*\/)?(?:pi|node\s+\S*pi-coding-agent\/dist\/(?:bundle\/)?cli\.js)(?:\s|$)/.test(args.trimStart()),
  launch({ role, dirs, flags, model, effort, sessionId, resume, commands, interactive, message, stateDir }) {
    if (role === "editor") return { argv: ["pi", "-p", "--no-tools", "--no-session", "--no-extensions", "--no-skills", "--no-context-files", "--model", model!, "--thinking", effort!, message!], env: {} };
    const env: Record<string, string> = { PASSE_PI_STATE_DIR: stateDir };
    if (role === "expo") return { argv: [
      "pi", ...(interactive ? [] : ["-p"]), "--model", model!, "--thinking", effort!, "--session-id", sessionId!,
      "--tools", "read,grep,find,ls,bash", "--no-mcp", "--no-skills",
      "-e", join(dirs.agent, "pi", "index.ts"), "-e", join(dirs.agent, "pi", "expo.ts"), message!,
    ], env: { ...env, PASSE_EXPO_COMMANDS: JSON.stringify(commands) } };
    const loaded = [dirs.relay, dirs.agent].filter(Boolean).flatMap(dir => ["-e", join(dir, "pi", "index.ts")]);
    if (dirs.extra?.length) env.PASSE_PLUGIN_SKILLS = dirs.extra.map(entry => entry.skillsDir).join(delimiter);
    return { argv: ["pi", ...(resume ? ["--session", resume] : []), ...loaded, ...flags, ...(message ? [message] : [])], env };
  },
};
