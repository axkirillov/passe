# handoff

Passe can start a fresh session on a task and carry the task, its transcripts and its model across.
What the new session is told is this plugin's job. Without a handoff plugin, `passe handoff`
refuses, a model change that needs a handoff refuses, and passe sends no context-full reminder.
Sessions that rely on compaction need none of that, so the plugin is optional.

Install it with:

```sh
passe plugin install axkirillov/passe/plugins/handoff
```

## What it writes

The first message of every new session passe opens on a task:

- a first session: `start`, then `linkedSlack` when the request links a Slack message, then
  `done` (left out in a workflow, where phases end the task), then `transcripts`;
- a handoff, wake, restore or reopen: the same, with `continue` in place of `start`, then the
  previous session's message (`note`) and any unread answers.

The request a session gets when it should hand off (from the context-full reminder or a model
change) is `request`, with the log plugin's `beforeLeaving` sentence in place of `{before}`.

When a log plugin is installed, its lines come after this plugin's.

## Settings

Put them in `~/.passe/plugins/handoff/plugin.json`. Every key is optional; a missing key keeps the
default in [defaults.json](defaults.json).

```json
{
  "start": ["Read {task} first; it is the task."],
  "continue": ["passe handoff.", "Read {task} first; it is the original task."],
  "linkedSlack": "",
  "done": "When the task is finished, write why it is done into a markdown file and run `passe task done --message <file.md>` in the background.",
  "transcripts": "Prior sessions transcript list (oldest→newest): {transcripts}. {availability} Check readability in this session and record any gaps in the task log if available. Continue with the readable history.",
  "note": "Message from the previous session (for context):\n{note}",
  "request": ["Stop the session and hand it over.", "{before}", "Write a short message for the next session to a markdown file: where you stopped and what comes next.", "Then run `passe handoff --message <file.md>` as your last action, and do nothing after it."]
}
```

- `start`, `continue` and `request` are lists of sentences, joined with spaces.
- `linkedSlack`, `done`, `transcripts` and `note` are one text each. An empty text leaves the line
  out.
- A sentence whose placeholder has no value is left out, so "Read {task} first" disappears when the
  task has no request file.

Placeholders:

- `{task}`: the path of the task's `request.md`.
- `{transcripts}`: the path of a JSON file listing every earlier transcript of the task, oldest
  first, as a quoted string. Passe builds it from the task's history.
- `{availability}` reports unreadable entries by position, starting at one. The receiving session checks again because its filesystem may differ.
- `{note}`: the previous session's message.
- `{before}`: the log plugin's `beforeLeaving` sentence.

`linkedSlack` is sent when the request contains a Slack message link
(`/archives/<channel>/p<16 digits>`). Use it to say how to read the conversation with the tool you
have, for example:

```json
{ "linkedSlack": "This task links a Slack message. Before you act, read the whole conversation with ~/bin/slack: every reply in its thread, and the channel messages around it." }
```

## Writing your own

A handoff plugin is a folder with an `index.ts` and a `handoff.ts` that exports `handoffPlugin`
(see [the types](../../src/plugin-api.ts)):

```ts
import type { HandoffPlugin } from "passe/plugin-api";

export const handoffPlugin: HandoffPlugin = {
  version: 1,
  id: "my-handoff",
  prompt(session) {
    return session.kind === "start" ? `Start with ${session.task}.` : `Carry on. ${session.note ?? ""}`;
  },
  request(before) {
    return `${before} Then run \`passe handoff --message <file.md>\`.`;
  },
};
```

`prompt` gets the session's `kind` (`start`, `handoff`, `wake` or `reopen`), the request path
`task`, the `transcripts` list path, `workflow`, the previous session's `note`, what passe `said`
about a reopen and any `unread` answers. Only one handoff plugin may be installed; two are an error
that names both.
