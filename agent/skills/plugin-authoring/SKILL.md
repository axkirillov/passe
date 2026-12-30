---
name: plugin-authoring
description: Write, change or debug a passe plugin (a folder in ~/.passe/plugins with an index.ts) using passe's typed plugin API and check it with passe plugin check. Use when the user wants passe to behave differently, such as a card, a pane, plugin settings, a passe subcommand, an Activity hook, line keys or buttons, a usage provider, an inbox source, done history, a worktree hook, a harness, a terminal or an expo.
---

# Writing a passe plugin

Passe keeps only what every setup needs. Everything else, including how a person likes to work,
is a plugin or a plugin setting. When the user wants passe to behave differently, write a plugin
instead of changing passe.

For a script you keep in your configuration, call `passe.use("./config/example")` from
`~/.passe/init.ts`. Relative paths start beside that file. For an independently installed
plugin, use `passe plugin install`. Check one folder with `passe plugin check <folder>`
or the whole configuration with `passe plugin check ~/.passe/init.ts`. Run checks in CI
when required by the workspace.

## The loop

1. Write the plugin in a folder of its own, outside `~/.passe/plugins/`, for example in the user's
   plugin repository or the task's `artifacts/` folder. The folder name is the plugin's name:
   lowercase letters, digits, dots, dashes or underscores.
2. Run `passe plugin check <folder>`. Fix every `FAIL` line and run it again until it ends with
   "The plugin is clean."
3. Show the user what the plugin does and which settings it reads. Install it only when they
   agree: `passe plugin install <folder>`. Passe loads a new or changed plugin by itself within a
   few seconds. If the code does not load, passe keeps the previous code and Activity says why.
4. To change an installed plugin, edit the source folder, check it again and run
   `passe plugin update <name>`. Update keeps the user's `plugin.json`.

## The types

Every capability's types are in one module. Import them with `import type`:

```ts
import type { PluginAskCard, PluginCli, AskCardContext } from "passe/plugin-api";
```

Node drops `import type` lines when it runs the plugin, so the import never has to resolve at run
time. Never import passe's internal files, and never use a plain `import` from
`passe/plugin-api`.

The module is `src/plugin-api.ts` in passe's folder, which is two levels above this skill's folder
(`<passe>/agent/skills/plugin-authoring`). Read it for the exact shape of anything below.
`passe plugin install` writes a `tsconfig.json` that maps `passe/plugin-api` to it. For type
checking before you install, write the same file yourself:

```json
{
  "compilerOptions": {
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "allowImportingTsExtensions": true,
    "strict": true,
    "noEmit": true,
    "paths": { "passe/plugin-api": ["<passe>/src/plugin-api.ts"] }
  }
}
```

## The folder

```
my-plugin/
  index.ts             required, even if it exports nothing
  plugin.json          optional settings the plugin reads, key letters and pane placement
  settings.schema.json optional JSON Schema for plugin.json
  <page>.html          the page for a pane or a compose card
  panel.ts             the drawing code for a left-column tab: export mount(element, api)
  skills/<name>/       optional skills passe gives every session
  worktree-hook.ts     optional: export worktreeReady(event)
  launch.ts            optional: export sessionLaunch(session, passe), adds flags and settings to each session launch
  harness.ts           optional: export harnessPlugin (HarnessPlugin)
  multiplexer.ts       optional: export multiplexerPlugin (MultiplexerPlugin)
  expo.ts              optional: export expoPlugin (ExpoPlugin), replaces the default expo
  machine-provider.ts  optional: export machineProvider (MachineProvider)
  handoff.ts           optional: export handoffPlugin (HandoffPlugin), enables passe handoff
  log.ts               optional: export logPlugin (LogPlugin), gives each task a log
```

Everything a plugin offers through `index.ts` is a named export. `PluginModule` in the module
lists them all:

| Export | Type | What it does | How many |
| --- | --- | --- | --- |
| `errorAction` | `ErrorAction` | a button on failures; `run(reports, passe)` usually calls `passe.startTask` | one plugin |
| `cli` | `PluginCli` | `passe <name>`; `run(args, passe)` returns an exit code; `passe.ask` opens an ask document and `passe.restart` restarts the calling session | one per name |
| `askCard` | `PluginAskCard` | draws and handles the card for `~/.passe/<kind>-asks/` documents | one per kind |
| `activity` | `PluginActivity` | watches and posts Activity items | any number |
| `idleCheck` | `PluginIdleCheck` | what an idle session is asked, and after how long | one, replaces the default |
| `namedPicks` | `PluginNamedPicks` | names for a model and an effort (aliases), from the plugin's settings | one |
| `waiting` | `WaitingPlugin` | `waiting(passe)` takes `WaitingApi` and returns wake checks, groups, optional `steps`, an optional card `page` using `WaitingCardApi` and an optional `cli` | one, replaces the bundled `waiting` plugin |
| `prices` | `PluginPrices` | dollars per million tokens for each model, from the plugin's settings; the usage view's costs | one |
| `line` | `PluginLine` | The line plugin defines groups and rows and can supply `filters`, `sender` and `navigation`. A `line-panel.ts` beside `index.ts` exporting `mount(element, api)` (`LinePanelMount`) draws the line itself. Most changes need only settings of the default `line` plugin, in `~/.passe/plugins/line/plugin.json` | one, replaces the default |
| `rowActions` | `PluginRowActions` | `session(row, context)`, `parked(row)` and optional `expo(row)` build row menus. Each item's `act` names an operation passe carries out, such as `park` or `url:<address>`. **Switch to** is the `switchTo` setting of the default `row-actions` plugin, in `~/.passe/plugins/row-actions/plugin.json` | one, replaces the default |
| `lineButton` | `LineButton` | an action on a group's right-click menu | any number |
| `usage` | `UsageProvider` | the Limits section and `passe --usage` | one |
| `inboxSource` | `InboxSource` | fills and orders the ⌘I inbox | any number |
| `doneHistory` | `DoneHistory` | records and lists finished work for the Done tab | one |
| `composeCard` | `PluginComposeCard` | an HTML page that replaces the ⌘N card | one |
| `commands` | `PluginCommand[]` | named actions for the ⌘P palette and the Task menu; `run(passe)` may return `{ ok: false, why }` | any number |
| `palette` | `PluginPalette` | `rows(commands, settings)` picks and orders the palette's rows and gives each a letter; optional `typing(settings)` returns `"search"` (default) or `"letters"`, which runs a command as soon as its letter is pressed; replaces the bundled palette | one |
| `pane` | `PluginPane` | an HTML page in a pane beside the document; where it goes is the `pane` entry in `plugin.json` | one per plugin |
| `panel` | `PluginPanel` | a tab in the left column, drawn by `panel.ts`; `serve` runs in passe and talks to it | one per ID; an installed one with `activity`, `inbox` or `done` replaces that default |
| `checkSettings` | `SettingsCheck` | checks `plugin.json` beyond what `settings.schema.json` can say; returns a list of problems | one per plugin |
| `settingsEditor` | `SettingsEditor` | the editor every settings file opens in; `open(file, passe)` gets `save`, `act`, `page` and `terminal` | one, replaces the shipped editor |

Where the table says one, two installed plugins offering it is an error that names both.

## Rules that are easy to miss

- **Keys are settings.** A card button gets a ⌘ letter only from `plugin.json`:
  `{"keys": {"merge": "m"}}`. A `key` in the code is ignored. The ⌘N card's keys are lists, such as
  `{"keys": {"start": ["Enter"]}}`. A command's key is a list under `commands`:
  `{"commands": {"standup": ["Cmd+J"]}}`; it needs Cmd or Ctrl.
- **Settings belong in `plugin.json`**, never in code. Read it from the plugin's own folder:
  `new URL("./plugin.json", import.meta.url)`. Anything that decides how the user works must be a
  setting with a sensible default. Describe the settings in `settings.schema.json`: passe checks
  `plugin.json` against it on every load and lists the plugin under **Task ▸ Plugin Settings…**.
- **A pane's place is a setting.** `pane` names only the page. `plugin.json` needs
  `{"pane": {"side": "left" | "right", "order": <number>, "width": <pixels>, "shown"?: <boolean>}}`,
  or passe refuses the pane. The page is an `.html` file inside the plugin's folder, or a
  `passe-ui://app/` page.
- **A tab's `panel.ts` is one file.** Passe strips its types and loads it in the window as it is,
  so its only imports may be `import type`. `mount(element, api)` gets the empty tab and the
  `PanelApi`; `api.send` reaches `serve`'s `receive`. Which tabs show, and in what order, is
  `"tabs": [...]` in `~/.passe/passe.json`, not the plugin's choice.
- **`checkSettings` needs a schema.** Without `settings.schema.json` beside `index.ts`, the loader
  refuses it.
- **`onReady` needs `onStop`.** A reload runs the old copy's `activity.onStop(passe)`, then the new
  copy's `onReady`. In `onStop`, clear timers and watchers, withdraw cards whose buttons only the old
  copy can answer, and make sure work still running posts nothing afterwards. Without `onStop`, passe
  keeps the old copy and asks for a restart. When there is nothing to stop, export an empty one.
- **Memory does not survive a reload.** Keep anything worth keeping on disk under `passe.taskHome`.
- **Synchronous hooks stay synchronous.** `line` and its hooks,
  `idleCheck.nudge`, `namedPicks.picks`, `prices.prices`, `doneHistory`, `worktreeReady`, `sessionLaunch` and everything in
  `harness.ts`, `multiplexer.ts`, `expo.ts`, `machine-provider.ts`, `handoff.ts` and `log.ts` must
  not return promises.
- **A card does work through `ctx.complete(run, activity)`.** Passe closes the card, runs `run`
  in the background and shows it under Activity. Use `ctx.decline()` for a no, and `ctx.replyAndClose(text)` to answer the
  session.
- **Activity `onPost`** returns `undefined` to keep an update, `null` to hide it, or a new update
  to replace it. `passe.post` never comes back through `onPost`.
- **A CLI should answer `--help` without side effects.** `passe plugin check` calls
  `cli.run(["--help"])`.
- **Say no with a value, not an exception.** Return `{ ok: false, why }` where the type allows
  it, so passe can show the reason.
- Keep tests beside the code as `*.test.ts`. `passe plugin install` does not copy them.

## What `passe plugin check` does

It links the folder into a temporary task home and loads it with passe's own loader, so a `FAIL`
there is what passe would report. Then it calls each export with sample input and checks what
comes back. It opens the card, reads `face()` and presses each enabled button on a fresh card. It
runs `cli.run(["--help"])`, every Activity hook, the line hooks, `usage`, `inboxSource` against an
empty inbox and `doneHistory` against the empty task home. It lists `commands` with their keys
without running them, and calls `palette.rows` and `palette.typing` with sample commands and `plugin.json`. For a `pane` it reports the side, order and width it
read from `plugin.json`; a missing page or a bad `pane` entry is a loader `FAIL`. For a `panel` it
strips `panel.ts`, fails it if anything but `import type` is left or `mount` is missing, and sends
`serve` a sample message. With a
`settings.schema.json` it checks `plugin.json` against the schema and then runs `checkSettings` on
it. It loads the extra entry files and
calls `worktreeReady`, `sessionLaunch`, `harnessPlugin.launch` and `expoPlugin.plan` with sample input.

Calls the plugin makes to passe, such as `startTask`, `ask`, `complete`, `decline` or `post`, are
recorded and printed, and none of them run. Read that list: it shows what the plugin would ask
passe to do. The plugin's own code does run, so a hook that runs another program or calls an API
really does it. A hook that takes longer than ten seconds fails.

Give the card the `data` it expects with `--data '<json>'`. For a scenario the check does not
cover, write a `*.test.ts` that imports the plugin and calls its exports with your own stand-ins
typed from `passe/plugin-api`.
