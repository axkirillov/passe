# Palette

Draws the list in the ⌘P command palette. Passe ships this plugin and uses it when no installed
plugin exports `palette`.

It registers one command, **Command Palette…**, which opens the palette. Its key comes from
`commands` in `plugin.json`: `p`, pressed with ⌘ (⌃⇧ off a Mac).

The palette lists every registered command except its own, in the order passe registers them.
`letters` in `plugin.json` maps a command ID to the letter that runs it inside the palette. A command
with no entry has no letter and is reached with ↑↓ and ↵.

To change the letters or the key, install a copy and edit its `plugin.json`:

```sh
passe plugin install axkirillov/passe/plugins/palette
```

| Command | ID | Letter |
|---|---|---|
| Tasks | `tasks` | `t` |
| Artifacts | `artifacts` | `a` |
| Worktrees | `worktrees` | `w` |
