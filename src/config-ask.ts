import { langOf, type Target } from "./config-page.ts";
import { run } from "./config-check.ts";
import { editor, editorName } from "./models.ts";
import { harnessFor, harnessProfiles, launchHarness } from "./harness-plugins.ts";

export type Asked = { ok: true; body: string } | { ok: false; why: string };

export function configAskPrompt(target: Target, request: string, body: string, listings: string, catalog: string): string {
  const lang = langOf(target);
  const what =
    target.kind === "passe"
      ? [
          "The file is passe's own settings, ~/.task/passe.json.",
          "harnesses is an optional array of enabled harness IDs. Omitting it enables all installed harnesses. An empty array disables session launches.",
          "theme names the file in ~/.task/themes, without .yaml, that colours passe; it is macchiato by default.",
          "handoffLimit is the context size in tokens at which passe asks a session to hand off. It is a whole number, at least 1, and defaults to 200000. A row brightens 20000 tokens below it.",
          "schedule.everySeconds is how often passe runs each scheduled session's wake command; schedule.timeoutSeconds is how long one run may take before it counts as not yet. Both are whole seconds, at least 1. A missing key means 60 and 30.",
          "Jira inbox settings belong to the optional jira-inbox plugin, not this file. Leave any legacy jira value unchanged.",
          "machines names, by machine name, the other machines passe runs sessions on. Each machine has run, the command passe puts in front of everything it runs there as a list of words, such as [\"orb\", \"-m\", \"passe-linux\"] or [\"ssh\", \"host\"]; files, the folder where the machine's files show up on this Mac, starting with / or ~/ (passe cannot start tasks on a machine without it yet); shared, folders that have the same path on both sides, such as /Users; env, variables set for every session on the machine; and repos and worktrees, the machine's repository and worktree folders, each starting with / or ~/, both required. local gives repos and worktrees for this Mac, with no default. route maps a repository's path under local.repos, where * matches within one part, such as org/*, to a machine name; a repository no pattern matches runs on the Mac. The old vm key is refused.",

        ]
      : target.kind === "prices"
      ? [
          "The file is passe's price list for Claude models, ~/.task/prices.json, in dollars per million tokens.",
          "Each key is a Claude model name such as claude-opus-5-5; a key also prices any model whose name starts with it. Each model has input, output, cacheRead, cacheWrite5m and cacheWrite1h, all numbers, 0 or more, and no other field.",
          "Passe uses these prices to show what each task cost. Transcripts that record cost directly need no price here.",
        ]
      : target.kind === "models"
      ? [
          "The file is passe's model catalog, ~/.task/models.json.",
          "Each model has id, label, agent (a harness ID), spec and efforts. defaults names the default model for each configured harness by id, its optional task names the alias or model id that ⌘N opens on, and its optional fixer names an alias or model id that passe does not use itself; a plugin may read it. expo gives the one expo that starts every task an agent, a spec and an effort of its own, not a model id. editor gives the model that edits these files the same three fields.",
          "Use the installed harness specifications below.",
          "Keep ids stable unless the request says otherwise: saved tasks refer to models by id.",
          "The optional aliases mapping gives each alias name a model (an existing catalog id) and one of that model's listed efforts. Names may contain letters, digits, dashes, underscores and single spaces, starting with a letter.",
        ]
      : target.kind === "theme"
      ? [
          `The file is a theme for passe, ~/.task/themes/${target.name}.yaml.`,
          "It gives Catppuccin colours by Catppuccin's own names as quoted hex strings such as \"#181926\": rosewater, flamingo, pink, mauve, red, maroon, peach, yellow, green, teal, sky, sapphire, blue, lavender, text, subtext1, subtext0, overlay2, overlay1, overlay0, surface2, surface1, surface0, base, mantle and crust. An optional name is the theme's title. A colour left out is Macchiato's.",
          "What each colour means in passe is fixed; a theme changes only the hex values, and no other key is allowed.",
        ]
      : [
          `The file is a workflow for passe, ~/.task/workflows/${target.name}.yaml.`,
          "It has a phases list. Each phase has name and instruction, plus either an alias from the catalog's aliases mapping or explicit agent (a harness ID or catalog model ID), model and effort. Do not mix an alias with explicit settings.",
          "It may also have top-level settings. keepsHistory is true or false: a done task is archived rather than closed. suggestWhen and requires are conditions: suggestWhen makes the new-task card suggest this workflow for a task that fits, and requires refuses to start a task on it that does not fit.",
          "A condition is a mapping with match, a regular expression looked for in the task text, and optionally command, a shell command in which {match} is replaced by the quoted first capture group (or the whole match), and output, a regular expression the command's output must contain. A command that fails means the task does not fit. When several workflows fit, the one with more checks wins, then the one whose match comes earlier in the text.",
          "Passe never moves a Jira ticket itself; a phase instruction may tell the agent to run jira-move <key> in-progress or jira-move <key> done.",
          "Use the installed harness specifications below.",
          "Passe's model catalog is below for reference.",
        ];
  return [
    "You edit one configuration file for passe.",
    ...what,
    `Make the change the user asks for and nothing else. Reply with the whole new file in one \`\`\`${lang} block and no other text.`,
    "",
    "The user asks:",
    request.trim(),
    "",
    `The file now:`,
    "```" + lang,
    body.replace(/\n+$/, ""),
    "```",
    "",
    "Installed harness specifications:", JSON.stringify(harnessProfiles()),
    "Models reported by configured harnesses:",
    "```",
    listings.replace(/\n+$/, ""),
    "```",
    ...(target.kind === "workflow" ? ["", "Passe's model catalog:", "```json", catalog.replace(/\n+$/, ""), "```"] : []),
  ].join("\n");
}

export function configAskReply(target: Target, out: string): Asked {
  const body = bodyOf(out, langOf(target));
  return body === null ? { ok: false, why: `${editorName()} did not reply with a ${langOf(target)} block.` } : { ok: true, body };
}

export async function askConfigModel(target: Target, prompt: string, env: NodeJS.ProcessEnv): Promise<Asked> {
  const r = await run(...editorCommand(prompt, env), 180_000);
  return r.ok ? configAskReply(target, r.out) : { ok: false, why: `${editorName()} could not be asked: ${r.why}` };
}

export function editorCommand(prompt: string, env: NodeJS.ProcessEnv): [string, string[], NodeJS.ProcessEnv] {
  const { agent, spec, effort } = editor();
  const launch = launchHarness(agent, { role: "editor", interactive: false, model: spec, effort, flags: [], message: prompt });
  const [bin, ...args] = launch.argv;
  return [bin, args, { ...(harnessFor(agent).env?.(env) ?? env), ...launch.env }];
}

export function bodyOf(markdown: string, lang: "json" | "yaml"): string | null {
  const lines = markdown.split("\n");
  let found: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const open = /^(`{3,})\s*([A-Za-z]*)\s*$/.exec(lines[i]);
    if (!open) continue;
    const close = lines.findIndex((line, j) => j > i && line.trim() === open[1]);
    if (close < 0) break;
    if (open[2] === lang) found = lines.slice(i + 1, close).join("\n") + "\n";
    i = close;
  }
  return found;
}
