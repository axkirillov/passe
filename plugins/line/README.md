# Line

Draws the session line in its pane and decides which groups there are, in what order, which sessions go in
each, the Filters row, the sender pin and keyboard navigation. The starter loads it with
`passe.use("./plugins/line")`. Remove that call to hide the line or point it at your own plugin.

## Settings

To change a setting, write `~/.passe/plugins/line/plugin.json` with only the settings you change,
or edit it in the plugin settings editor. Every setting except
`pane` and `groups` is off when it is left out.

```json
{ "filters": { "group": "always", "phase": "foldable" }, "sender": { "group": "relay" } }
```

| Setting | What it does |
|---|---|
| `pane` | Where the pane goes: `{ "side": "right", "order": 10, "width": 380 }`. See [Panes](../../README.md#panes). |
| `groups` | The groups to show, in order. Choose from the enabled plugins’ groups and `working`, `parked`, `promptUp`, `idle`, `expos`, `noWindow`, `lost` and the waiting plugin's groups (`scheduled` and `waiting` for the bundled one). Left out, all of them, with the waiting groups after `working`. A name no group has, such as a waiting group while waiting is off, is left out. |
| `filters` | Maps `group`, `phase`, `workflow`, `status`, `harness` and `model` to `always` (on at start), `foldable` (off at start) or `inactive` (no chip). The Filters row lists them in this order. Without `group` the Line shows no group chips. |
| `sender` | With Relay enabled, pins the session that sent the document on screen above the list. `{"group": "relay"}` highlights its row at the top of the list instead when that group is selected. |
| `navigation` | `{"focus": "f"}` focuses the line with ⌘F (`Ctrl+Shift+F` off macOS). Groups then get the first free letter of their title, rows `1`–`9` and the letters left. |

## Extending and replacing it

Other plugins add actions to a group's right-click menu with a `lineButton` export,
`{ group, label, run(rows) }`. `group` names one of this plugin's groups; `run` gets the group's
live sessions.

A plugin that exports `line` replaces this one. It provides `groups(line)`, which returns the
groups in order as `{ id, title, empty, leaveWhenEmpty?, rows }`, each row a
`{ kind, id }` reference to a `session`, `expo`, `scheduled`, `parked` or `lost` entry of the
line. `line.waitGroups` lists the waiting plugin's groups as `{ id, title }`, and each `scheduled`
entry names its group in `waitGroup`. It may also provide `filters()`, `sender(onScreen)` and `navigation()`. See
`PluginLine` in `src/plugin-api.ts`. A plugin named `line` that exports its own `pane` also replaces
this plugin's pane.

### Drawing the line

This plugin draws the line in `panel.ts`, which exports `mount(element, api)`. Passe calls it in the
line's pane with the element to draw into. `api` (`LinePanelApi` in `src/plugin-api.ts`) brings the
line data through `onLine`, the keyboard state through `onKeys`, and the row actions passe carries
out, such as `menu`, `parkedMenu`, `act`, `openUrl`, `unpark` and `restore`. The items of a row's
menu come from the [row-actions](../row-actions/README.md) plugin, and **Switch to** is its
`switchTo` setting. `mount` may return a function that undoes it.

A plugin that exports `line` and has a `line-panel.ts` or `line-panel.js` beside its `index.ts`
draws the line itself: passe mounts that file's `mount` instead of this one. Passe loads the file on
its own, without bundling, so it can use only `import type`. Without the file, passe draws the
replacing plugin's groups with this plugin's `panel.ts`.
