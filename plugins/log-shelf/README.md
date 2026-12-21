# Log shelf

Lists the pages of the log on screen beside the document. Add
`passe.use("./plugins/log-shelf")` to `init.ts` and restart Passe to install the shelf.

The pane starts hidden. It shows itself while a log page is on screen and hides again when none
is.

## Settings

`plugin.json` holds where the pane goes:

```json
{ "pane": { "side": "left", "order": 20, "width": 230, "shown": false } }
```

To change it, write `~/.passe/plugins/log-shelf/plugin.json` with a `pane` entry. See [Panes](../../README.md#panes) for what each key does.
