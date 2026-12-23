# Capabilities

Keeps a harness feature off by default and lets a session turn it on for itself:

```sh
passe restart                  # list the configured capabilities
passe restart --with artifact  # restart this session with one of them
```

The session keeps its conversation, model and effort. Every command it was running stops, and
Passe then sends it a message to carry on. If the session has an open request, the restart waits
until you answer it. The capability stays with the task until the task ends: later handoffs,
wakes, reopened sessions and effort changes have it too. The names are kept in the task's folder,
in `capabilities.json`.

If a restart fails, run the command again. It restarts a session that is older than its capability.

The plugin is optional and ships with no capabilities. Install it with:

```sh
passe plugin install axkirillov/passe/plugins/capabilities
```

## Settings

Open **Task ▸ Plugin Settings… ▸ capabilities**, or pass the settings to `passe.use` in `init.ts`.
This entry keeps Claude Code artifacts off until a session asks for them:

```json
{
  "capabilities": {
    "artifact": {
      "label": "Artifacts",
      "harness": "claude",
      "says": "Publish a page on claude.ai.",
      "without": { "settings": { "enableArtifact": false } }
    }
  }
}
```

- `label` is shown on the session's row and in its restart message.
- `harness` names the harness the entry applies to. A session on another harness cannot ask for it.
- `says` is optional text for the list.
- `with` is added to sessions of a task that has the capability, and `without` to all other
  sessions. Each can have `settings`, merged into the settings Passe gives the harness, and
  `flags`, a list of command-line words. The Claude harness uses both; pi uses only `flags`.

Do not also turn the feature off in the harness's own settings. Claude Code keeps artifacts off
when any of its settings files has `"enableArtifact": false`, so a restart could not turn them on.

If the plugin fails to load, Passe starts sessions without its `with` and `without` entries.
