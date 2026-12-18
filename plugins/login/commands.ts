import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";

export type Login = {
  name: string;
  label: string;
  group: string;
  check: string[];
  login: string[];
  expiredWhen?: string[];
  revision: string;
};

function key(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(value);
}

function words(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(word => typeof word === "string" && word.trim() && !/[\x00-\x1f]/.test(word));
}

function command(value: unknown): value is string[] {
  return words(value) && (isAbsolute(value[0]) || /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value[0]));
}

export function settings(file: URL = new URL("./plugin.json", import.meta.url)) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("Cannot read login/plugin.json as JSON.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Expected named logins in login/plugin.json.");
  const configs = new Map<string, Login>();
  for (const [name, entry] of Object.entries(data)) {
    if (name === "keys") continue;
    if (!key(name) || !entry || typeof entry !== "object") throw new Error("Invalid login in login/plugin.json.");
    const { label = name, group = name, check, login, expiredWhen } = entry as Record<string, unknown>;
    if (!key(group) || typeof label !== "string" || !label.trim() || /[\x00-\x1f]/.test(label) ||
        !command(check) || !command(login) || (expiredWhen !== undefined && !words(expiredWhen))) {
      throw new Error(`Invalid settings for ${name} in login/plugin.json.`);
    }
    const config = { name, label, group, check, login, expiredWhen };
    const revision = createHash("sha256").update(JSON.stringify(config)).digest("hex");
    configs.set(name, { ...config, revision });
  }
  return configs;
}

export function run(config: Login, action: "check" | "login"): Promise<boolean> {
  const [bin, ...args] = config[action];
  const patterns = action === "check" ? config.expiredWhen : undefined;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: homedir(), env, stdio: ["ignore", "ignore", patterns ? "pipe" : "ignore"],
      timeout: action === "check" ? 30_000 : 600_000, killSignal: "SIGKILL",
    });
    let diagnostic = "";
    child.stderr?.setEncoding("utf8").on("data", chunk => {
      if (diagnostic.length < 65536) diagnostic += chunk;
    });
    child.once("error", () => reject(new Error(`Could not start the ${action} command for ${config.name}.`)));
    child.once("close", code => {
      if (code === null) return reject(new Error(`The ${action} command for ${config.name} was interrupted or timed out.`));
      if (code && patterns && !patterns.some(p => diagnostic.toLowerCase().includes(p.toLowerCase()))) {
        return reject(new Error(`The check for ${config.name} failed without indicating an expired login.`));
      }
      resolve(code === 0);
    });
  });
}
