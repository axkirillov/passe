# New task card

Draws the ⌘N card and the ⌘I inbox card. Passe ships this plugin and uses it when no installed
plugin offers `composeCard`.

To change its settings, open **Task ▸ Plugin Settings ▸ compose**, which saves
`~/.task/plugins/compose/plugin.json`. To change the card itself, install a copy:

```sh
passe plugin install axkirillov/passe/plugins/compose
```

`task` names the alias or model ID the ⌘N card opens with. Without it, or when it names
nothing passe knows, the card opens with the default model.

The copy's page loads passe's built card script from `passe-ui://app/assets/compose.js`, so it
runs without a build step.

`keys` maps each action to a list of keys. The first key in a list is the one the card shows. An
action with no entry has no key.

| Action | Default | What it does |
|---|---|---|
| `open-task` | `Cmd+N` | opens the card from anywhere in passe |
| `open-inbox` | `Cmd+I` | opens the card in inbox mode |
| `start` | `Enter`, `Ctrl+J` | starts the task, takes the picked row, or saves an inbox item |
| `newline` | `Shift+Enter`, `Alt+Enter` | adds a line to the text |
| `hold` | `Tab` | opens the workflow and model list |
| `cancel` | `Escape` | closes the card, or goes back from the list to the text |
| `up`, `down` | `ArrowUp`, `Ctrl+P`; `ArrowDown`, `Ctrl+N` | move in the list |
| `less`, `more` | `ArrowLeft`; `ArrowRight` | change the effort of the picked model |
| `erase` | `Backspace` | takes a letter off the list filter, or a picture off an empty text |
| `edit` | `e` | edits the inbox item you are on |
| `remove` | `Backspace`, `Delete` | removes the inbox item you are on |
| `models` | `o` | opens the plugin settings when no harness has a model |

A key is modifiers and one key joined by `+`. The modifiers are `Cmd`, `Ctrl`, `Shift` and `Alt`.
`Cmd` is ⌘ on a Mac and `Ctrl+Shift` elsewhere. The key is one letter or digit, or one of `Enter`,
`Escape`, `Tab`, `Backspace`, `Delete`, `Space`, `ArrowUp`, `ArrowDown`, `ArrowLeft` and
`ArrowRight`. A press matches only with exactly the modifiers the key names.
