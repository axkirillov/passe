# Aliases

Gives a model and an effort one name, such as `deep review` for Sol at XHigh. Workflows use it with
`alias:`, and the composer and a session's **Switch to ▸ Aliases** menu offer it. The plugin is
optional: without it, or another plugin that exports `namedPicks`, passe knows no alias, and a name
that is not a model ID is unknown.

```sh
passe plugin install axkirillov/passe/plugins/aliases
```

## Settings

Open **Task ▸ Plugin Settings… ▸ aliases**, which edits `~/.passe/plugins/aliases/plugin.json`:

```json
{
  "aliases": {
    "deep review": { "model": "sol", "effort": "xhigh" }
  }
}
```

Use a model ID from a harness plugin's settings and one of that model's listed efforts. Alias names
start with a letter and can contain letters, digits, dashes, underscores and single spaces. Names
are case-sensitive. A save is checked against the models passe has, and the rest of passe takes
the new names at once. `passe plugin update` keeps this file.

## Writing your own

Install a plugin whose `index.ts` exports `namedPicks` in place of this one:

```ts
import type { PluginNamedPicks } from "passe/plugin-api";

export const namedPicks: PluginNamedPicks = {
  picks(settings) {
    return { quick: { model: "sol", effort: "medium" } };
  },
};
```

`picks` gets the plugin's parsed `plugin.json` (`undefined` when there is none) and returns names
mapped to `{ model, effort }`. Passe calls it whenever it reads the models, and with the edited
settings before a save, so keep it synchronous and cheap. Passe checks every name and pick against
the models. Two installed plugins that export `namedPicks` are an error that names both, and then
passe knows no alias.
