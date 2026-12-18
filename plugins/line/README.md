# Line

Puts the session line in the window. Passe ships this plugin and places its pane unless an
installed plugin named `line` exports its own `pane`.

## Settings

`plugin.json` holds where the pane goes:

```json
{ "pane": { "side": "right", "order": 10, "width": 380 } }
```

To change it, write `~/.task/plugins/line/plugin.json` with a `pane` entry. The folder needs no
`index.ts`. See [Panes](../../README.md#panes) for what each key does.
