# Activity

Puts usage, Activity, Inbox and Done in the window. Passe ships this plugin and places its pane
unless an installed plugin named `activity` exports its own `pane`.

## Settings

`plugin.json` holds where the pane goes:

```json
{ "pane": { "side": "left", "order": 10, "width": 340 } }
```

To change it, write `~/.passe/plugins/activity/plugin.json` with a `pane` entry. The folder needs
no `index.ts`. See [Panes](../../README.md#panes) for what each key does.
