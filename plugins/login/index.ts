import { join } from "node:path";
import type { AskCardContext, AskCardFace, PluginAskCard, PluginCli } from "../../src/plugins.ts";
import { run, settings, type Login } from "./commands.ts";
import { confirm, current, together, verified } from "./queue.ts";

const queue = (home: string) => join(home, "login-requests");
const guidance = "If a browser opens, finish signing in there.\nPasse will verify access before the task continues.";
const shared = "Matching requests wait for this login.";

export function loginPlugin(configFile?: URL, execute = run) {
  const cli: PluginCli = {
    name: "login",
    summary: "Check a configured login and request it in Passe if needed.",
    async run(args, passe) {
      const configs = settings(configFile);
      if (args.length === 1 && args[0] === "--list") {
        if (!configs.size) console.log("No logins configured in login/plugin.json.");
        for (const { name, label } of configs.values()) console.log(`${name}\t${label}`);
        return 0;
      }
      const config = configs.get(args[0]);
      if (args.length !== 1 || !config) throw new Error("Usage: passe login <name>. See passe login --list for configured names.");
      const { name, group, revision } = config;
      const check = () => execute(config, "check");
      const ok = await together(queue(passe.taskHome), group, revision, async ({ id, file }) => {
        if (await check()) return "valid";
        const code = await passe.ask({
          kind: "login",
          message: `${guidance}\n\n${shared}`,
          data: { name, id }, declinedText: "login declined",
        });
        return code === 0 && verified(file) ? "authenticated" : "failed";
      }, check);
      if (ok) console.log(`passe: ${name} is ready.`);
      else console.error(`passe: ${name} was not verified. Do not retry automatically.`);
      return ok ? 0 : 1;
    },
  };

  function request(ctx: AskCardContext) {
    const { name, id } = (ctx.data ?? {}) as { name?: unknown; id?: unknown };
    if (typeof name !== "string" || typeof id !== "string") return;
    const config = settings(configFile).get(name);
    if (!config || id.split("-")[1] !== config.revision) return;
    const dir = join(queue(ctx.taskHome), config.group);
    if (!current(dir, id)) return;
    return { config, file: join(dir, id) };
  }

  async function authenticate(config: Login, file: string) {
    const check = () => execute(config, "check");
    if (!await check()) {
      if (!await execute(config, "login")) return { ok: false as const, why: `Login failed for ${config.name}.` };
      if (!await check()) return { ok: false as const, why: `Still unable to verify ${config.name} after login.` };
    }
    confirm(file);
    return { ok: true as const, note: `${config.label} verified.` };
  }

  const askCard: PluginAskCard = {
    kind: "login",
    open(ctx) {
      let opened = request(ctx);
      let busy = false;
      let requester: string | undefined;
      void ctx.session().then(session => {
        requester = session?.named ?? session?.worktree;
        if (requester && !busy) ctx.update();
      }, () => {});
      return {
        face(): AskCardFace {
          if (!opened) return {
            heading: "Request expired or changed",
            prompt: {
              label: "Login request", icon: "clock", requester,
              message: "Passe won’t start this login.\nAsk the session for a new request if you still need access.",
            },
            buttons: [{ id: "cancel", label: "Dismiss" }],
          };
          return {
            heading: opened.config.label,
            prompt: { label: "Login request", icon: "key", requester, message: guidance, note: shared },
            buttons: [
              { id: "cancel", label: "Cancel", disabled: busy },
              { id: "login", label: "Log in", tone: "primary", disabled: busy },
            ],
          };
        },
        async press(button) {
          if (busy) return { ok: false, why: "Already handling this request." };
          if (button === "cancel") return ctx.decline();
          if (button !== "login" || !opened) return { ok: false, why: "No active login request." };
          const active = request(ctx);
          if (!active || active.file !== opened.file) {
            opened = undefined;
            ctx.update();
            return { ok: false, why: "This login request changed or expired." };
          }
          busy = true;
          ctx.update();
          return ctx.complete(() => authenticate(active.config, active.file), {
            title: "Logging in", detail: active.config.label, doneTitle: "Login verified",
          });
        },
      };
    },
  };
  return { cli, askCard };
}

export const { cli, askCard } = loginPlugin();
