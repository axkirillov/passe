# Palette

Draws the list in the ⌘P command palette. Passe ships this plugin and uses it when no installed
plugin exports `palette`.

It registers one command, **Command Palette…**, which opens the palette. Its key comes from
`commands` in `plugin.json`: `["Cmd+P"]` (Cmd is ⌃⇧ off a Mac).

The palette lists every registered command except its own, in the order passe registers them.
Typing searches the names and descriptions, ↑↓ moves through the matches and ↩ runs the highlighted
one.

`letters` in `plugin.json` maps a command ID to its letter. Typing that letter on its own puts the
command first, so `t` ↩ runs Tasks.

`typing` in `plugin.json` says what a letter does when the palette opens:

| `typing` | What a letter does |
|---|---|
| `"search"` (default) | Types into the search |
| `"letters"` | Runs its command at once; `/` opens the search |

To change the letters, the typing or the key, install a copy and edit its `plugin.json`:

```sh
passe plugin install axkirillov/passe/plugins/palette
```

| Command | ID | Letter |
|---|---|---|
| Tasks | `tasks` | `t` |
| Artifacts | `artifacts` | `a` |
| Worktrees | `worktrees` | `w` |
