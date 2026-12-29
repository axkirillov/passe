# Waiting

The bundled `waiting` plugin lets a session finish its turn, leave a handoff note and come
back when a time arrives, a command succeeds or you answer a relay. Passe keeps the worktree
and starts a new session there with the note. For a manual return, use **Park it** and
**Wake now**. [Plain parking](../../README.md#parking-a-session) works with waiting turned off.

## Settings

Edit **Task ▸ Plugin Settings… ▸ Waiting** or set these values in
`~/.passe/plugins/waiting/plugin.json`. These are the defaults.

```json
{ "enabled": true, "everySeconds": 60, "timeoutSeconds": 30 }
```

Set `enabled` to `false` to remove the bundled Snooze and Schedule actions, the `schedule`
command, automatic checks, the wake card and the two reminders. Existing waits appear in
**Parked**. Their notes and wake data stay on disk. Turn waiting back on to resume checking
outstanding waits. An installed replacement takes precedence over this setting.

The two intervals are in seconds and must each be at least 1. For either value you omit,
Passe still reads the corresponding `schedule` field in `~/.passe/passe.json` before using
the default.

## Scheduling a session

Choose **Snooze it…** for a time. Pick tomorrow or next Monday at 09:00, or type a time
such as `14:30`, `2h`, `30m`, `1d`, `thu 09:00` or `2027-01-07 09:00`. The plugin saves
the time and asks the session to park. Its row appears under **Scheduled**.

Choose **Schedule it…** for a condition. Type what should happen, such as “the build passes”.
The session writes a note and turns the condition into a shell command that exits 0 when
the work can continue. The **Waiting** row keeps your original words. If the session ends
before supplying a command, you can still wake it by hand.

A session can also schedule itself. Write the handoff note first. Start it with `Why wake: `
and a sentence about what needs attention on return. Run this as the session's last command,
using a check that is safe to repeat in its worktree.

```sh
passe schedule 'test -f build/complete' --waiting-on 'the build to finish' --message handoff.md
```

The note and `--waiting-on` text are required. The session stops once it has handed over
its note. A new session starts only after you choose to wake it.

## Scheduling other sessions

From any shell, name one or more worktrees by name, `repo/worktree` or path. Pick one
of the following forms.

```sh
passe schedule frontend backend --at 'thu 09:00'
passe schedule frontend --until 'test -f build/complete' --waiting-on 'the build to finish' --every 5m
passe schedule backend --when 'the build passes'
```

A weekday includes today if the time is still ahead. With `--at` or `--until`, a running
session gets the wake immediately and is asked to leave a note and park. A parked or
scheduled session gets the new wake in place of its previous one. Only running sessions
can turn `--when` into a command. An unknown name stops the request before any session
is asked. Passe skips sessions already parking or archiving and reports the failure.

## Checks

Passe gives the plugin a chance to check waits every five seconds while the window runs.
The first command check runs at the first opportunity. Subsequent checks use
`everySeconds` unless the schedule sets `--every` to a whole number of minutes, hours or
days, such as `30m`, `2h` or `1d`. The minimum for that flag is one minute. Use it with
a session's own command or with `--until`.

Checks run through `zsh -c` in the worktree on its host. Exit 0 makes the session ready
and stops checks. A timeout after `timeoutSeconds` or any other exit status leaves it
waiting. A row more than three intervals behind shows when it was last checked.
`passe --print` also shows checks that are on time. An older record without a description
shows the command. Schedules have no expiry.

## Wake card

For **one ready session**, press **W** to wake it on its saved model and effort, **S**
to snooze it or **P** to park it. A snooze replaces the previous condition with a time.
Press Escape to go back from the time field. Parking cancels the wake and keeps the note,
worktree and workflow phase.

For **several ready sessions**, check the ones to wake. They all start unchecked.
Each row shows the task and the note's `Why wake: ` sentence or the reason the wait ended.
Expand **Details** for the note and identifiers. The button shows the counts, for example
**Wake 3 · Snooze 2**. Unchecked sessions return tomorrow at 09:00 or at the custom time
you enter. The card preserves selections across refreshes and leaves newly arrived
sessions out of a decision already submitted.

| Key | Action |
| --- | --- |
| ↑ or ↓ | Move between choices |
| Space | Toggle a checkbox |
| Tab | Reach details, the snooze time and the apply button |
| Enter | Apply the choices, run the highlighted action or submit the typed time |

The card waits for other overlays to close and leaves other apps focused. When it opens
automatically it ignores keys for the first 0.6 seconds. It stays until you decide on
every session. Click a ready row to show the card again. The row menu also offers
**Wake now**, **Wake with a message…**, **Park it**, **Archive it** and **Forget**.

Waking opens a fresh session with the handoff prompt, note and reason for waking.
Activity shows progress. If a host cannot confirm a launch, choose **Retry** on
**It was not woken**. Passe checks the original run on that host and seals an unused
worker slot before allowing a retry. It also allows one when the worker is known to have
exited and no process of that run is left. If the host is unreachable, the run is missing
or the worker may still start, Passe keeps the note and the card says
**Retry did not wake it** with the reason and counts repeated tries. If the session host on that
machine is outdated, the card says so and **Update host and retry** installs this Passe's host
there, then retries the wake.

## Background jobs and unanswered relays

After half a prompt cache lifetime on a background job, the plugin asks the session to
leave a note and schedule itself. Time spent with a relay open does not count. The plugin
skips sessions already leaving or moving.

A session idle on its own unanswered relay is asked to park after 80% of a cache lifetime
of at least an hour, or halfway through a shorter lifetime. The fallback lifetime is one
hour. An open or queued Done card prevents this. The relay window stays open. Answering it
starts a session immediately with your edits from `diff.patch`, without a wake card.
Closing the window without answering leaves the session parked for a manual return.

## Replacing waiting

Export a synchronous `waiting(passe: WaitingApi): PluginWaiting` factory from `index.ts`.
Use type imports from `passe/plugin-api`. See the [types](../../src/plugin-api.ts) and
[default factory](index.ts). Passe constructs the provider in each process that uses it.
After changing plugin code, use the restart card to reload the window and its workers.
One installed provider replaces the default. If two compete or validation fails, Passe
reports a problem and falls back to the bundled setting.

- Use `find(names)` to resolve running sessions and pending starts. Use `askToStop` to
  request a note or `endCaller` to save the caller's note. `leaveLines()` supplies the
  instructions for the active log plugin.
- Store a JSON object in `wake`. Validate it before use because another provider may
  have written it. `waitRequest` can hold information while the session prepares its note.
  The bundled plugin stores a requested condition there until the command arrives.
- Use `pending` to read notes, set or clear wakes and record checks.
  `run(command, cwd, timeoutMs)` handles local and remote worktrees. Return newly ready records from `check`.
  `startsAtOnce` chooses which to start immediately. `wakeDetail` supplies card text.
- Declare groups and return a group ID from `groupOf`, or return `undefined` for Parked.
  Supply row, history and printed text. Include a custom group's ID in the line plugin's
  explicit `groups` setting if you use one.
- Return a `cli` named `schedule` to provide that command. An independently installed
  command of the same name takes precedence.

### Drawing a card

Return `page: "card.html"` to load your own HTML file inside the plugin folder. Include
the scripts and styles it uses. Omit `page` to use the bundled card, including when
you install a copy of this folder. Passe compiles [the default card](card.ts) at build time. Return `steps` to choose which of `snooze` and `schedule`
appear, in order, each with `act`, `label` and `says`. An empty list hides both actions.
Omitting the list keeps both defaults.

The page gets `window.passe.actions` typed as `WaitingCardApi`. Register both listeners
when the page loads. The same view can open more than once.

- `onOpen((card, step) => …)` receives the live session and requested step. Only offer
  actions in `card.actions`. Call `run(card.sessionId, step, value)` with a future Unix
  timestamp in milliseconds for snooze or a nonempty string for schedule. Use `close()`
  to cancel.
- `onReady((records, { asked, fresh }) => …)` receives the ready list. `asked` indicates
  an explicit request and `fresh` starts a new decision. On refresh, preserve choices
  for the same key, agent, session ID and ready timestamp.
- Use `wake(key)`, `snooze(key, at)` or `park(key, agent, sessionId)` for a single record.
  For several, call `decide(choices, until)` with those four identity fields and a
  `wake` boolean per choice. Supply a future snooze time for unchecked rows.
  Show `why` on any failed result.

`passe plugin check` validates the factory, groups, steps and page path. It does not
exercise the page. See the [card tests](card.test.ts) for keyboard and refresh cases.
