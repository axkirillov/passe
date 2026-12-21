# Done card

Draws the **Task done?** card that `passe task done` opens. Passe ships this plugin and uses it
when no installed plugin handles `done` cards.

To change its keys, open **Task ▸ Plugin Settings… ▸ done-card**. It edits
`~/.passe/plugins/done-card/plugin.json`, which gives settings to this plugin without replacing it.
`settings.schema.json` describes the file, and saving checks it.

| Button | ID | Shown when |
|---|---|---|
| Done | `done` | the session that asked is live |
| End task | `end` | the task has moved to a successor session, or the move is still running |
| Not yet | `not-done` | always |

`keys` maps a button ID to the letter pressed with ⌘. A button with no entry has no letter.
