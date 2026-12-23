import type { PluginCli } from "passe/plugin-api";
import { grant, granted, grantedAt, revoke } from "./granted.ts";
import { capabilitiesOf, settingsFrom } from "./settings.ts";

const usage = "usage: passe restart --with <capability>, or passe restart to list the capabilities.";

function nameIn(args: readonly string[]): string {
  const name = args.length === 2 && args[0] === "--with" ? args[1]!
    : args.length === 1 && args[0]!.startsWith("--with=") ? args[0]!.slice("--with=".length)
    : "";
  if (!name || name.startsWith("-")) throw new Error(usage);
  return name;
}

function restartMessage(label: string): string {
  return `Passe restarted this session with ${label}, which stays on until this task ends. Every command that was running, in the foreground or in the background, was stopped. Start again whatever you still need, then carry on.`;
}

export function restartCli(settings: () => unknown): PluginCli {
  return {
    name: "restart",
    summary: "passe restart --with <capability> — restart this session with a capability that is normally off, keeping its conversation",
    run(args, passe) {
      if (args.length === 1 && args[0] === "--help") { console.log(usage); return 0; }
      const capabilities = capabilitiesOf(settings());
      if (!args.length) {
        if (!capabilities.size) console.log("No capabilities are configured in the capabilities plugin's settings.");
        for (const [name, { label, harness, says }] of capabilities) console.log([name, label, harness, says].filter(Boolean).join("\t"));
        return 0;
      }
      const name = nameIn(args);
      const capability = capabilities.get(name);
      if (!capability) throw new Error(`no capability is named ${name}. Run passe restart to list them.`);
      if (!passe.restart) throw new Error("this passe does not let plugins restart a session; update passe.");
      const session = passe.caller();
      if (session.agent !== capability.harness) throw new Error(`${capability.label} is for ${capability.harness} sessions, and this is a ${session.agent} session.`);
      if (!session.taskId) throw new Error("this session has no task, and a capability belongs to a task.");
      const had = granted(passe.taskHome, session.taskId).includes(name);
      if (had && (session.startedAt === undefined || session.startedAt >= grantedAt(passe.taskHome, session.taskId))) {
        console.log(`passe: this task already has ${capability.label}; nothing was restarted.`);
        return 0;
      }
      if (!had) grant(passe.taskHome, session.taskId, name);
      const takeBack = () => { if (!had) revoke(passe.taskHome, session.taskId!, name); };
      let asked: ReturnType<typeof passe.restart>;
      try { asked = passe.restart({ label: capability.label, message: restartMessage(capability.label) }); }
      catch (error) {
        takeBack();
        throw error;
      }
      if (!asked.ok) {
        takeBack();
        throw new Error(asked.why);
      }
      console.log(`passe: ${asked.note} End your turn now; Passe sends a message when the session is back.`);
      return 0;
    },
  };
}

export const cli = restartCli(() => settingsFrom());

export function configure(settings: unknown) {
  return { cli: restartCli(() => settings) };
}
