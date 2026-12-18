# Idle check

Asks a session that passe started, and that has sat **Idle**, whether its task is done. Passe ships
this plugin and uses it unless an installed plugin exports `idleCheck`.

## Settings

Put them in `~/.task/plugins/idle-check/plugin.json`. Every key is optional; a missing one keeps
its default, which `defaults` in [index.ts](index.ts) holds. The folder needs no `index.ts` for
this: a folder with only `plugin.json` changes the bundled check.

```json
{ "enabled": true, "after": 20, "message": "…", "phaseMessage": "…" }
```

- `enabled` (default `true`): `false` turns the check off.
- `after` (default `20`): seconds a row stays Idle before passe pastes the message.
- `message`: what a session gets when it is not in the middle of a workflow phase, or when its
  workflow has completed.
- `phaseMessage`: what a session gets in the middle of a workflow phase. `{phase}` and `{workflow}`
  become the phase and workflow names.

A change applies on the next refresh, without a restart.

## Replacing it

Install a plugin whose `index.ts` exports `idleCheck`:

```ts
import type { PluginIdleCheck } from "passe/src/plugins.ts";

export const idleCheck: PluginIdleCheck = {
  nudge(session, passe) {
    return { after: 60_000, message: "Still working on it?" };
  },
};
```

`nudge` gets the row (`sessionId`, `worktree` and `workflow` with `name`, `phase` and `status` when
it has one) and `{ taskHome }`. It returns how long, in milliseconds, the row must be Idle and the
text to paste, or `undefined` to leave the row alone. It is synchronous and runs on every refresh,
so keep it cheap. Two installed plugins that export `idleCheck` are an error that names both, and
then no row is asked.

Passe still decides which rows can be asked at all, and asks each session once.
