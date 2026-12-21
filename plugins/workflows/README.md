# Workflows

This plugin runs the phases in `~/.passe/workflows/*.yaml` and provides
`passe phase done` and `passe workflow retry`. The plugin is optional. Passe shows no
workflow until a plugin that exports `workflows` is installed.

```sh
passe plugin install axkirillov/passe/plugins/workflows
```

To turn workflows off again, run `passe plugin remove workflows`. Runs already started keep their
files in their rounds. Restart Passe after changing the installation so the window and its workers load the same provider.

## What it provides

- The workflow choices in ⌘N and **Task ▸ Workflows…**, with the settings editor's Rename and
  History for a workflow file.
- Task admission through `requires`, routing and the first session’s harness, model and effort.
- Handoff prompts, phase advancement and recovery after an interrupted launch.
- Ownership checks when waking, recovering and retiring sessions, plus archive and history policy.
- The workflow label on Line rows.
- The Activity items for blocked runs, with Retry and Resume.
- `passe phase done --message <file.md> [--next <phase>]` and `passe workflow retry <task id>`.

How workflows behave is described under "Workflow tasks" in the passe [README](../../README.md).

## State and recovery

The plugin keeps the saved definition in `workflow.yaml` and the run in `workflow-state.json` in
the task round. It uses the existing `workflow.lock` and completion files. Updating the plugin
with `passe plugin update workflows` preserves these files. A plain handoff while the plugin is
absent leaves them untouched.
