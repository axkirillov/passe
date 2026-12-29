# Row actions

Builds the right-click menu of every row in the line: live sessions, parked and scheduled rows, and
expos. Passe ships this plugin and uses it when no installed plugin exports `rowActions`. The line
asks it for a row's items, and passe carries out the item that is chosen.

## Settings

To change a setting, write `~/.passe/plugins/row-actions/plugin.json` with only the settings you
change, or edit it in the plugin settings editor. The folder needs no `index.ts`.

```json
{ "switchTo": { "families": { "Claude": ["opus", "fable"], "GPT": ["astra", "sol"] } } }
```

| Setting | What it does |
|---|---|
| `switchTo` | Adds **Switch to** to live row menus, with models grouped into families. Models in no family go under **Other models**; aliases under **Aliases**. Left out, there is no **Switch to**. |

## Replacing it

A plugin that exports `rowActions` replaces this one. It provides `session(row, context)` and `parked(row)`
and may provide `expo(row)`. The default menu uses `context.waitingSteps` for the actions and labels
offered by the waiting plugin. A parked row uses the waiting menu when it has a `waitGroup`. Each hook returns a list of items: `{ kind: "act", label, act }`,
`{ kind: "submenu", label, items }`, `{ kind: "note", label }` or `{ kind: "separator" }`. An `act`
item may carry `key` (the letter that chooses it) and `checked`. See `PluginRowActions` and
`RowMenuItem` in `src/plugin-api.ts`.

`act` names an operation that passe carries out:

| Row | Operations |
|---|---|
| live session | `task`, `log`, `show`, `rename`, `first`, `revive`, `park`, `snooze`, `schedule`, `archive`, `askEndAgain`, `done`, `close`, `copyName`, `models`, `pick:<model>:<effort>[:chrome]`, `move:<model>:<effort>[:chrome]` |
| parked or scheduled | `parkedTask`, `parkedLog`, `wake:<model>:<effort>`, `wakeNow`, `wakeWith:<model>:<effort>` and `wakeNowWith` (ask for a message first), `parkScheduled`, `archiveParked`, `forgetParked`, `copyName`, `models` |
| expo | `closeExpo`, `copyName` |
| any | `url:<address>` opens an `http` or `https` address in the browser |

The row passe hands over carries the data the line shows, including `pr` and `ticket` when passe
found them, so a replacement decides which links its menu offers.
