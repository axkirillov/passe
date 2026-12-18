# Log shelf

Lists the pages of the log on screen beside the document. Passe ships this plugin and places its
pane unless an installed plugin named `log-shelf` exports its own `pane`.

The pane starts hidden. It shows itself while a log page is on screen and hides again when none
is.

## Settings

`plugin.json` holds where the pane goes:

```json
{ "pane": { "side": "left", "order": 20, "width": 230, "shown": false } }
```

To change it, write `~/.task/plugins/log-shelf/plugin.json` with a `pane` entry. The folder needs
no `index.ts`. See [Panes](../../README.md#panes) for what each key does.
