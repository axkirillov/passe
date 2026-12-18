# log

A task's log is the folder `~/.task/tasks/<id>/log/`. Passe makes the folder, claims it for the
worktree and shows its pages. What the first pages say, and what a session is told about the log,
is this plugin's job. Without a log plugin, a new log is an empty folder, sessions are not told
about it, and the Tasks list shows the task's request instead. The plugin is optional and works
with or without the handoff plugin.

Install it with:

```sh
passe plugin install axkirillov/passe/plugins/log
```

It also brings the `log` skill, which tells a session how to keep the pages.

## Settings

Put them in `~/.task/plugins/log/plugin.json`. Every key is optional; a missing key keeps the
default in [defaults.json](defaults.json).

```json
{
  "summary": "SUMMARY.md",
  "pages": [
    { "title": "What prompted this", "file": "prompted.md", "text": "{request}" },
    { "title": "The goal", "file": "goal.md" },
    { "title": "Where it stands", "file": "where-it-stands.md" }
  ],
  "prompt": ["Your log is {log}. Read it and keep it current.", "Files you make that the log points to, or that a later session needs, go in {artifacts}."],
  "beforeLeaving": "Bring your log up to date."
}
```

- `summary` names the table of contents a new log starts with: the task's title as its heading and
  one link per page. An empty text writes none, and every `.md` page in the folder is then a page,
  sorted by name.
- `pages` are the pages a new log starts with. Each has a `title`, a `file` ending in `.md` with no
  folder, and an optional `text` under the heading. `{request}` is what the person asked for and
  `{title}` is the task's title.
- `prompt` is the list of sentences every new session on the task gets, after the handoff
  plugin's lines. `{log}` is the log folder and `{artifacts}` the task's artifacts folder.
- `beforeLeaving` goes into the handoff request, before the session writes its message.

## Writing your own

A log plugin is a folder with an `index.ts` and a `log.ts` that exports `logPlugin`
(see [the types](../../src/handoff-api.ts)): `newLog(task)` returns the files a new log starts with
(file name to text), `prompt(log)` the text for a new session, and `beforeLeaving()` the sentence
for the handoff request. Only one log plugin may be installed.
