# expo

The expo reads a task from ⌘N and decides where it runs: a repository and a worktree name for
`passe start`, or `passe expo done` when no session should take it. Passe cannot route a task
without an expo, so the expo is a required plugin. Passe ships this one and uses it unless an
installed plugin replaces it.

## Settings

Put them in `~/.task/plugins/expo/plugin.json`. Every key is optional.

```json
{
  "agent": "claude", "spec": "claude-opus-5-5", "effort": "medium", "interactive": true, "folder": "~/.task/expo",
  "commands": ["twg"], "prompt": "prompt.md"
}
```

- `agent`, `spec` and `effort` pick the harness and model, checked like any model in `models.json`.
  When they are missing, passe uses the catalog's old `expo` entry, then its default model.
- `interactive` (default `true`) runs the expo in a pane. `false` runs a detached `claude -p`.
- `folder` (default `~/.task/expo`) is where every expo runs, an absolute path or one starting
  with `~/`. Passe makes it and never removes it. All expos share it because Claude Code writes its
  folder into the system prompt: one folder per expo wrote about 5,000 tokens of system prompt to
  the prompt cache again for every task, while a shared folder reads them from the cache an
  earlier expo left.
- `commands` (default none) are the extra commands the expo may run besides `passe sessions`,
  `passe start` and `passe expo done`, such as a CLI that opens a ticket key or a chat link. Each is
  a one-line string and the expo may run it with any arguments.
- `prompt` names a markdown file, relative to this folder or starting with `~/`. Its text goes into
  the prompt between `<setup>` tags, after the task. Use it for your own setup: which command opens a
  ticket key or link, where your repositories live, which repository takes a task nothing else fits.

Without a `prompt`, the expo picks the repository from the routing rules and the session list. When
none fits, it ends the task with `passe expo done` and says why.

The routing rules in `~/.task/routing.md` go into the prompt when the file exists.

## Replacing the expo

Install a plugin whose folder has an `index.ts` and an `expo.ts` that exports `expoPlugin`:

```ts
import type { ExpoPlugin } from "passe/src/expo-api.ts";

export const expoPlugin: ExpoPlugin = {
  version: 1,
  id: "my-expo",
  plan(task, passe) {
    return { ...passe.fallback, folder: "/Users/me/expo", prompt: `Route this:\n${task.request}`, commands: [] };
  },
};
```

`plan` gets the task (`dir`, `request`, `workflowOnly`, `workflowFile` and the `sessions` list)
and passe's context (`taskHome`, the `fallback` model, `passeCommands` and the Done card's
`doneCardGuide`). It returns the harness, model, effort, `interactive`, `folder`, the `prompt` and
any `commands` the expo may run besides passe's own. Passe checks the plan, launches the expo, always
allows `passe sessions`, `passe start` and `passe expo done`, and accepts those calls only from
the expo's own process. Passe keeps everything after the launch: the expos group, the Done card,
unrouted rounds and closing the pane once the task is routed.
