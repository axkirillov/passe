import type { SettingsHint } from "passe/plugin-api";
import { host } from "./host.ts";

export function workflowHints(): SettingsHint[] {
  const aliases = host.modelAliases();
  const harnesses = [...host.harnesses().keys()];
  return [
    { key: "phases", says: "the phases, in the order they run. Each one needs name and instruction, plus alias or agent, model and effort." },
    { key: "name", says: "the phase's name: letters, digits, dashes or underscores, unique in this workflow. passe phase done --next uses it." },
    { key: "instruction", says: "what the phase's session does and when its phase is done. Use >- for several lines." },
    { key: "alias", says: aliases.length ? `a named model from your aliases plugin: ${aliases.join(", ")}. Or use agent, model and effort instead.` : "a named model from your aliases plugin. You have none yet, so use agent, model and effort." },
    { key: "agent", says: `the harness that runs the phase: ${harnesses.join(", ") || "none installed"}. A catalog model id works too. Goes with model and effort.` },
    { key: "model", says: "the model the harness runs, as that harness names it. Goes with agent and effort." },
    { key: "effort", says: `how hard the model thinks. ${harnesses.map((id) => `${id}: ${host.profile(id)?.efforts.join(", ") ?? "?"}`).join("; ")}.` },
    { key: "requires", says: "only tasks that match may use this workflow. Has match, and optionally command and output." },
    { key: "suggestWhen", says: "⌘N suggests this workflow for tasks that match. Has match, and optionally command and output." },
    { key: "match", says: "a regular expression tested against the task text. Its first group becomes {match} in command." },
    { key: "command", says: "a shell command run on a match, with {match} replaced. The condition holds if it succeeds." },
    { key: "output", says: "a regular expression the command's output must match." },
    { key: "keepsHistory", says: "true archives the finished session so it stays in history; false closes it." },
  ];
}
