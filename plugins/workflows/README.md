# Workflows

Workflow tasks: the workflows in `~/.task/workflows/*.yaml`, their phases, and the
`passe phase done` and `passe workflow retry` commands. The plugin is optional. Passe shows no
workflow until a plugin that exports `workflows` is installed.

```sh
passe plugin install axkirillov/passe/plugins/workflows
```

To turn workflows off again, run `passe plugin remove workflows`. Runs already started keep their
files in their rounds; with the plugin gone, nothing shows or advances them.

## What it provides

- The workflow choices in ⌘N and **Task ▸ Workflows…**, with the settings editor's Rename and
  History for a workflow file.
- Starting a workflow task: its first harness, model and effort, the `requires` check, and the
  run it creates, routes and launches as the task's first session.
- The workflow label on Line rows.
- The Activity items for blocked runs, with Retry and Resume.
- `passe phase done --message <file.md> [--next <phase>]` and `passe workflow retry <task id>`.

How workflows behave is described under "Workflow tasks" in the passe [README](../../README.md).

## For now

The workflow engine itself still lives in passe and reaches the plugin as `passe.engine`. Handoff,
the tick, parking and recovery still run in passe; later steps move them into the
plugin, behind public calls for locks, launches and handoff.
