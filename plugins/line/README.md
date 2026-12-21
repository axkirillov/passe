# Line

Draws the session line in its pane: which groups there are, in what order, which sessions go in
each, the Filters row, the sender pin, keyboard navigation and the **Switch to** menu. Passe ships
this plugin and uses it when no installed plugin exports `line`.

## Settings

To change a setting, write `~/.task/plugins/line/plugin.json` with only the settings you change,
or edit it in the plugin settings editor. The folder needs no `index.ts`. Every setting except
`pane` and `groups` is off when it is left out.

```json
{ "filters": { "group": "always", "phase": "foldable" }, "sender": { "group": "relay" } }
```

| Setting | What it does |
|---|---|
| `pane` | Where the pane goes: `{ "side": "right", "order": 10, "width": 380 }`. See [Panes](../../README.md#panes). |
| `groups` | The groups to show, in order. Choose from `relay`, `working`, `parked`, `promptUp`, `idle`, `expos`, `noWindow`, `lost` and the waiting plugin's groups (`scheduled` and `waiting` for the bundled one). Left out, all of them, with the waiting groups after `working`. A name no group has, such as a waiting group while waiting is off, is left out. |
| `filters` | Maps `group`, `phase`, `workflow`, `status`, `harness` and `model` to `always` (on at start), `foldable` (off at start) or `inactive` (no chip). The Filters row lists them in this order. Without `group` the Line shows no group chips. |
| `sender` | Pins the session that sent the document on screen above the list. `{"group": "relay"}` highlights its row in place instead when that group is selected. |
| `navigation` | `{"focus": "f"}` focuses the line with ⌘F (`Ctrl+Shift+F` off macOS). Groups then get the first free letter of their title, rows `1`–`9` and the letters left. |
| `switchTo` | `{"families": {"Claude": ["opus"], "GPT": ["astra"]}}` adds **Switch to** to live row menus. Models in no family go under **Other models**; aliases under **Aliases**. |

## Extending and replacing it

Other plugins add actions to a group's right-click menu with a `lineButton` export,
`{ group, label, run(rows) }`. `group` names one of this plugin's groups; `run` gets the group's
live sessions.

A plugin that exports `line` replaces this one. It provides `groups(line)`, which returns the
groups in order as `{ id, title, empty, leaveWhenEmpty?, rows }`, each row a
`{ kind, id }` reference to a `session`, `expo`, `scheduled`, `parked` or `lost` entry of the
line. `line.waitGroups` lists the waiting plugin's groups as `{ id, title }`, and each `scheduled`
entry names its group in `waitGroup`. It may also provide `filters()`, `sender(onScreen)`, `navigation()` and `switcher()`. See
`PluginLine` in `src/plugin-api.ts`. A plugin named `line` that exports its own `pane` also replaces
this plugin's pane.
