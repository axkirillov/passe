# passe

## Capabilities first

> The biggest selling point of any ADE should be it's maleability becase the most common feature
> of agentic setups is that each one is highly taiored to the individual driving it, so a good ADE
> should prioritise capabilities over an opinionated UI / workflow. The more generic, buildable it
> is, the more value it gives to the user.
>
> — the user, 2026-12-18

Passe's core gives capabilities. Anything that carries an opinion about how a person works is a
default plugin or a setting, and a user can replace it.

The core keeps only what every setup needs and nothing else can own:

- starting, recording, handing off and ending sessions, including saving a pending start with a note;
- tasks, their logs and artifacts as stored data;
- worktrees;
- the window as a frame: the slots panes go into, keyboard routing, and the place cards appear;
- the plugin loader, plugin settings and the plugin API;
- the event bus that plugins watch and post to (what Activity shows);
- the `passe` command as a frame for subcommands.

On first launch the starter selects Pi, the session host, Line, Expo, the settings editor,
Activity and Composer. Passe installs these defaults automatically. Waiting and the Done
card are available in Passe. Add other features such as Inbox, the Done tab, workflows
and Relay as needed. See [Plugins](#plugins).

A plugin is something an agent session writes for its user. The API lives in one typed module,
a plugin-authoring skill explains it, and a test harness loads a plugin against a stand-in passe.

## Passe owns handoffs

The expo chooses a repository and a semantic name, then makes one call:

```sh
passe start --repo /absolute/repository --create-work-tree semantic-name
```

A working session moving to a new worktree makes the same call with `passe handoff --message <file.md>`.

Passe creates `<worktrees>/<repo>/<name>` on `feat/<name>` by default, where `<worktrees>` is `local.worktrees` in `~/.passe/plugins/machines/plugin.json` (see Other machines). Passe has no default folder: without that setting it refuses to create a worktree and names the setting. It runs `git fetch origin`
first, then branches from `origin/HEAD`, or from an unambiguous `origin/main` or `origin/master`.
If the fetch fails, it stops with an error and creates nothing.
Before that, it checks that the disk has room for the checkout: the size of the files in the main
checkout plus 512 MiB. On Btrfs it also reads the quota of the subvolume, which `df` does not show.
With too little room it creates nothing and reports the quota and the free disk space. If Git still
fails during the checkout, passe removes the branch that Git made for it. A repository with no `origin`
remote has nothing to fetch, so it branches from an unambiguous local main/master. It refuses name collisions and
ambiguous bases, and never overwrites. Passe links nothing into the new worktree itself; a plugin
with a `worktreeReady` hook can (see Plugins). Dependency, Docker, and other repository setup belongs to
the working agent, not passe.

**What a new session is told comes from plugins.** The [handoff plugin](plugins/handoff/README.md)
writes the first message and the handoff request; the [log plugin](plugins/log/README.md) adds what
to say about the log and decides what pages a new log starts with. Both are optional. Without a
handoff plugin, `passe handoff` refuses, a model change that needs a handoff refuses, and there is
no context-full reminder; a first session gets the request's text, and a wake or reopen gets
passe's own note. Passe builds the transcript list from the task's history, not from the text of
an earlier message. The default handoff plugin flags unreadable entries by position and asks the receiving session to check again in its own environment.

The calling agent is identified through its process ancestors. Passe carries the task,
log, transcript chain, harness, and selected launch flags. A successor must appear in its
own pane **and record its initial prompt** before the source pane is closed. Failure leaves the
source alive and any created worktree intact. A failed attempt's pane is recorded to prevent
duplicate launches on retry. Inspect or close that pane before trying again. In a workflow, Retry
on the "Workflow blocked" item, or `passe workflow retry <task id>`, does this for you.

**If the first working session never reports ready**, Activity groups the launch and workflow
errors by the full successor address. `passe sessions unconfirmed` lists these attempts.

- **First launch not confirmed** offers **Retry**. You can also run `passe task retry <task id>`.
  Passe retries the first phase with the original worktree, request, log, model and effort.
  If the task has been superseded, choose **End without retry** on the same item. Passe ends
  the round, skips all workflow phases and keeps the worktree and log.
  Both actions recheck ownership under the workflow lock and require the original host to seal
  the claim and confirm that the worker never started. This requires an up-to-date
  `passe-session-host` on the execution machine. A missing run or a disconnected host is insufficient.
- **First session exited before readiness** offers **Retire** once a later run of the same
  workflow has completed at least one phase and finished with the same request. After you confirm,
  Passe rechecks both workflows and the host exit. It refuses to retire a checkout with session
  activity, a report, a transcript, local changes, untracked or ignored files, or unmerged commits.
  Retirement skips the original phases, saves the failure and claim under `round/superseded`,
  and records the replacement in `round/ended.md`. Passe moves the checkout to Trash and removes
  the merged local branch so the name can be reused.

- **First session has not confirmed readiness** means the host still reports the agent's process
  as running, for example when the guest's disk quota blocked the readiness write. Passe does not
  call the task unrouted while that process runs. Once the host confirms readiness for the same run,
  Passe records the worktree and session, archives the earlier errors under `round/retried`
  and withdraws the item. The host retries the write itself, which requires an up-to-date
  `passe-session-host` on the execution machine.

Dismissing an item only hides it.

```sh
passe handoff --message <file.md>
passe handoff /existing/worktree --message <file.md>
passe park --message <file.md>
passe schedule '<command>' --waiting-on '<plain words>' [--every <span>] --message <file.md>
passe archive --message <file.md>
passe phase done --message <file.md> [--next <phase>]
passe park <worktree>
passe schedule <worktree>… --at '<time>'
passe schedule <worktree>… --until '<command>' --waiting-on '<plain words>' [--every <span>]
passe schedule <worktree>… --when '<plain words>'
passe unpark <worktree> [--message <file.md | text>]
passe card status
passe send <worktree> --message <file.md | text>
passe move /existing/worktree
passe open /existing/worktree --agent pi --resume SESSION_ID
passe open --repo /absolute/repository --create-work-tree semantic-name --agent claude
```

`handoff` starts fresh and needs a message: where the session stopped and what comes next. `park <worktree>`
asks another running session to park, as the row menu's Park does; `unpark <worktree>` brings a
parked or scheduled session back on the model it was parked on, as Wake now does. With `--message` the new session
also gets the file's text, or the text itself, after its note; one sent from inside a session says which session wrote it.
`card status` prints the cards of the calling session, and of the sessions it continues, that outlive a session, with
their state: queued, on screen, or closed with the outcome.
`send <worktree> --message <file.md | text>` delivers the file's text, or the text itself, to another running session as its
next turn. A message sent from inside a session says which session wrote it. Passe refuses when the session is parked,
scheduled, not running, on its way out, or waiting on an unanswered relay; for an idle session it waits until the message
shows in the transcript, and a busy one reads it after its current turn. `open` with `--message` on a session that is
already open fails and points to `send`, so the message is never dropped.
`schedule <worktree>…` uses the [waiting plugin](plugins/waiting/README.md#scheduling-other-sessions) to give other sessions a wake. A worktree is
named by its name, `repo/worktree` as `passe sessions` prints it, or its path. `move` resumes the same conversation; `open` leaves the caller alone.
Harness plugins choose how to resume conversations. Claude Code uses the session ID and copies the
transcript without overwriting when moving across worktrees. pi and Codex use an exact journal path.
Fresh launches get a new path even while the old session is still running.

New-task routing, GUI moves, context handoffs, and archived-session restores use the same
lifecycle. There is no external task hook or retired session-manager dependency.

**Harness plugins.** The starter selects [pi](plugins/pi/harness.ts). To add [Claude Code](plugins/claude/harness.ts),
put `passe.use("./plugins/claude")` in `init.ts`.
Install the [Codex plugin](https://github.com/axkirillov/passe-plugins#provider) with
`passe plugin install axkirillov/passe-plugins provider`. Each plugin supplies its own launch
commands, supported models and effort levels, process detection and resume behavior.

A harness can implement `beforeWorktree({ machine, taskHome, run })` to check session prerequisites.
Passe runs the check before creating a worktree or branch. The asynchronous `run(argv)` helper
executes on the selected machine and returns trimmed stdout. Throwing stops creation and
reports the reason. The Codex provider uses this check for PreToolUse approval. Install the
`codex-hook-review` plugin for the **Review hook** action in Activity.

By default all installed harnesses are available. To run only Codex, set `"harnesses": ["codex"]`
in `~/.passe/passe.json` and use `"agent": "codex"` in your models and in the expo's `plugin.json`. Any subset works.
With an empty array Passe can still display history, but cannot start sessions. Remove catalog
references to disabled plugins before switching. Restart Passe after changing `harnesses`.
To replace a harness, change its path. Each harness ID must be unique. Install the original plugin again to resume a conversation whose harness is missing.

**Terminal plugins.** The starter selects [Passe’s session host](plugins/session-host/README.md).
To add [tmux](plugins/tmux/README.md) or [Zellij](plugins/zellij/README.md), add
`passe.use("./plugins/tmux")` or `passe.use("./plugins/zellij")` to `init.ts`.
Install each terminal executable separately. The first loaded adapter handles new sessions
unless you select one in `~/.passe/config.json` or with `PASSE_MULTIPLEXER`.
When plugin code changes while Passe runs, Passe [reloads it](#writing-a-plugin). A plugin with
background work and no `onStop` hook needs a **Restart**, which Activity offers. When a new build is
offered at the same time, the build card takes the restart in with **Install and restart**, since
installing replaces the window anyway.
Keep the adapter for an existing terminal loaded until that session ends.

Set `"multiplexer": "session-host"` in `~/.passe/config.json`, or set `PASSE_MULTIPLEXER=session-host` for one launcher. The pinned host keeps the screen in libghostty-vt even when no viewer is attached. Existing workers keep their original engine until their runs end. The same setting selects new runs on the Mac and on configured machines. An existing row uses its saved address even after the setting changes. A guest needs its own host executable and a machine runner that forwards stdin and stdout without allocating a terminal. The agent's Passe record and plugins must be visible to the guest, as for other machine launches.

Passe saves `session-host/local/<UUID>` or `session-host/machine/<encoded-machine-name>/<UUID>` before sending the executable, arguments and environment directly to that host. Keep the installed host and its state while any run may be live: `~/.passe/host-runs` on the Mac, `~/.local/state/passe-session-host` in the guest. Keep the configured machine name bound to the same guest. Click a row to attach to that exact terminal. Passe's session-host viewer draws its screen with a packaged libghostty-vt WebAssembly engine, including screens from older host workers. It does not open the Ghostty app. Closing the terminal window detaches; it does not stop or replace the child. `started` means the PTY child exists, not that the agent is ready. `ready` comes from the session-start report. `stopping` is not exit: the host reports the exit code and signal separately. A disconnected host has an unknown outcome. Line actions such as Close send their instruction to that run alone. Passe uses its open viewer or temporarily attaches if the viewer is closed. If another client controls the terminal, the action is refused. A host write is not an agent receipt: Close still waits for the agent’s handoff note before binning a worktree. In-place respawn is not supported on this backend.

**After a Linux guest restarts**, Passe reopens previously active session-host conversations one at a time. It must have seen the original run ready, then read the same Linux machine ID and a different boot ID while checking that run. A disconnect, missing PID or missing boot information is not enough. The host needs Node on the PATH of the machine's configured `run` command; a login shell's PATH does not apply. If Node is missing there, Activity shows one error for the machine and holds back the missing-session alerts of its workflows until the check works again, plus one minute for recovery. This works with existing guest host executables; if you installed the session-host adapter separately, update that adapter too.

The new process resumes the saved conversation in its worktree. For a workflow, Passe verifies the old owner and transfers the same phase to the ready successor before asking the agent to continue. The instruction asks it to check interrupted actions and present any pending decision again. A restart is not approval. Parked or scheduled sessions stay asleep. An ambiguous handoff, completed phase or unconfirmed recovery needs review rather than another automatic launch.

**Each multiplexer pane runs the agent and nothing else.** `paneCommand` in `src/agent-launch.ts` builds
the command from the harness plugin’s arguments and environment. The pane runs the agent directly.
The log stays out of the terminal. It is never opened
in the pane; it is in passe's window, on `⌘P`. When the agent exits, the pane closes. A restart
replaces the pane's process with the same command line built again: tmux runs `respawn-pane -k`,
and zellij opens a new pane in the session with the old pane's window name and tags, then closes
the old one.

The Pi and Claude Code harness plugins load Passe skills when a session starts.
With the optional [Relay plugin](https://github.com/axkirillov/passe-plugins/tree/main/relay)
installed, they also load Relay’s agent files and set its session identifier.

| Folder | Claude | pi |
| --- | --- | --- |
| relay's agent plugin, from `relay --plugin-dir` | `--plugin-dir <dir>`, and `--settings <dir>/session-settings.json` if it exists | `-e <dir>/pi/index.ts` |
| passe's own, the [agent](agent) folder | the same | the same |
| installed plugins under `~/.passe/plugins/` with a `skills/` folder | `--plugin-dir <dir>` | `PASSE_PLUGIN_SKILLS` loaded by passe's pi extension |

`PASSE_PI_STATE_DIR` says where pi writes its state records.

When enabled, Relay’s plugin gives the Clear output style and lets a plain `relay <file>` run without asking.

**No Claude session passe starts waits on a permission prompt.** Passe passes
`--settings agent/session-settings.json`, which sets `permissions.denyInsteadOfPrompting`: a call
that would prompt is denied at once, Claude is told, and the turn carries on. Allow rules and auto
mode still decide first. Claude is not offered `AskUserQuestion` or plan mode. Nor is it offered subagents: the file denies `Agent`, `Task` and `Workflow`, so a
message passe pastes into the pane cannot land in a subagent that then hands off the whole session.
Claude Code's own messaging between sessions is off too: the file removes `SendMessage` and `ListAgents`
and sets `crossSessionInbound` to `refuse`, so sessions message each other with `passe send`. The expo gets the same file as its own `--settings`. Passe's gives the skills `log`,
`passe` and `wait` and the `passe` command, lets a plain `passe handoff`, `passe phase done`, `passe archive --message <file>`,
`passe park --message <file>` or `passe task done --message <file>` run without asking, and refuses a
takeover or a build install, which the user runs. It also refuses a wait of an hour or more — `ScheduleWakeup` at
3600 seconds, a one-shot `CronCreate` an hour or more away, or a `sleep` of an hour or more in
Bash — because the prompt cache is gone by then, and tells the session to schedule itself with
`passe schedule` instead. In pi, passe's extension tells pi's auto-mode over `pi.events` that a
plain `passe handoff` or `passe phase done` is trusted, and that a plain `passe archive`, `passe park` or `passe task done` is
trusted only as the one tool call of its batch, and also writes `<PASSE_PI_STATE_DIR>/<pid>.json` as the session moves: which transcript it
writes, and whether it is idle, busy, running a tool or waiting on a prompt. Passe reads that record
before it guesses from the transcript. A restart builds the same command line again, so it keeps
the plugins and the variable. The expo is launched by its own command and does not get them.

The companion removal patches and their isolated tests are in [migrations](migrations/README.md).
They must be applied with the matching Neovim integration before switching the live installation.


The center stays empty until you open a card or reader, or a plugin has a request.
Passe displays its own cards, log pages and artifacts. The example below includes
the optional Relay plugin, which puts queued documents in the center.

```
┌──────────────────────┬────────────────────────────────────┬──────────────────────────┐
│ ⬤⬤⬤                 │ # What the refresh job does        │ passe           10:26    │
│ CLAUDE               │                                    │                          │
│ 5h    █████░    77%  │ The 100k cap is hit every run …   │ [working 4 ▾]            │
│ resets 14:39         │                                    │                          │
│ week  ████░░    59%  │ ```sh                              │ NEEDS YOU 3             │
│ resets Fri 20:59     │ pnpm test                          │▎price-cache             │
│                      │ ```                                │ relay · report — on     │
│ CODEX                │                                    │ screen              1m  │
│ week  █░░░░░     5%  │                                    │                          │
│ resets Wed 09:54     │ NORMAL  unchanged  ⌘X accept      │ WORKING 4               │
└──────────────────────┴────────────────────────────────────┴──────────────────────────┘
```

Click a row to switch tmux to that session and bring Ghostty forward. The menu-bar item carries the
needs-you count.

A row's title is the name you gave the session, or its worktree name written as a title:
`tab-bar-overflow-scrollbar` reads as *Tab bar overflow scrollbar*. A ticket key at the front leaves the
title when the row already links to that ticket. **Copy name** in the row's menu copies the real
worktree name. A title too long for the Line fades out at its right edge.

An icon at the right of a row shows its status: mid-turn, waiting on a background job, in a shell call,
starting up, a prompt in its pane, a document for you, or a window that is gone. Point at the icon to
read it. The first four take the place of the words. Every other status keeps its words below.

The Line is a default plugin, [line](plugins/line/README.md). It decides the groups, their order,
which sessions go in each, the filter bar, the sender pin and keyboard navigation.
Edit `~/.passe/plugins/line/plugin.json` to change those settings. To replace the line,
change its path in `init.ts`. What a row's right-click menu
offers comes from another default plugin, [row-actions](plugins/row-actions/README.md). Passe itself
keeps the sessions the line reads and carries out the operations a menu item names.

Set `filters` in the line plugin's settings to show the filter bar at the top of the Line. Click a filter name to use only that field. Shift-click another name to add it, or Shift-click a selected name to turn it off. Values work the same way: click *working* to see only working sessions, then Shift-click *idle* to see both. **All** clears the values chosen in the fields that are on and shows every session, with their total beside it. Without `filters` the Line shows all rows and no filter bar. With `group` on, the stock line offers these states: *relay*, *working*, *scheduled*,
*waiting*, *parked*, *prompt up*, *idle*, *expos*, *no window* or *lost*, each with its own mark and its count. `groups` in the settings chooses which of them appear and in what order. They
wrap to a second line when they do not fit. Empty states have no chip unless they are selected. Clearing the last group shows sessions across all groups.
Passe opens on the first chip with something in it. With Relay enabled, sessions waiting on its documents are under
*relay* only, and *working* does not count them. A relay coming on screen leaves the selection alone. If *relay* is the only selected group and the last relay goes, the Line switches to the first nonempty group. It does not switch while keyboard navigation is active. A session stopped at a prompt in its
pane is under *prompt up* only, and Activity on the left carries a card for it with **go to it**,
which brings its pane forward; the card goes when the prompt is answered.

For keyboard navigation, set `"navigation": {"focus": "f"}` in the line plugin's settings.
Press `⌘F` (`Ctrl+Shift+F` off macOS) and type a chip's letter to switch groups. Type a row's key
to open its menu. Choosing an action closes the row menu but leaves the line ready for the next key.
`Escape` backs out of an open menu first, then releases the line. A card on screen stays usable:
its `⌘` shortcuts still answer it, and a click on the card or its text releases the line. Without `navigation`,
passe does not bind `⌘F`. While navigation is active, the rows hold still: a session that changes state keeps its place, one that ends stays dimmed so the keys below
it keep their letters, and a new one joins at the foot. A new sender is highlighted without moving. Letting go of the keys sorts and filters
again.

Set `"sender": {"group": "relay"}` in the line plugin's settings to see which session sent the
document or card on screen. The line pins the full session row above the list, including its
repository, worktree, PR and ticket links, model and workflow details. When you select **Relay**
alone or alongside other groups, it moves the sender's row to the top of the list and
highlights it instead of pinning a second copy. Without `sender`, there is no pin or highlight. Relay still works normally.

Each group shows the newest state changes first. The one exception is the highlighted sender, which comes first while its document is on screen.
A session that has only just launched has reported no state yet — Claude Code writes
`status` on the first change, while a fresh pi has no transcript entry to identify yet — so it says
`starting up` and carries no age at all, and sorts first, being the newest thing there is. Pi rows
carry a dim `pi` after the repo; Claude rows keep the established unlabelled form.

## Right-click — session actions

The menu names its task, repository, agent and state. The items used most come first. **Open**
holds **Task**, **Log**, the row's PR and its ticket. Then **Switch to** if the row-actions plugin's settings have `switchTo`, and **Show request**
when the session has a relay open that is not on screen. Then **Park it**, **Snooze it…**, **Schedule it…**,
**Archive it**, **Done** and **Close**, or **Bring it back** for a session with no window. **Copy
name** and **More** come last; **More** holds **Rename…** and **Requests first** when the plugin supports priority.
Available actions still depend on the session.

Every item has a key, drawn in front of its label, and the row-actions plugin assigns them in menu order: an item
takes the first letter of its label that no item above it on the same page has taken. When every
letter is taken it takes `1`–`9`, then `0`; after that it has none. So
a key can change when an item above it comes or goes, and the same effort can have a different
letter under two models.

Set `switchTo` in the row-actions plugin's settings to add **Switch to**. Choose a family, a version and an effort, for example **GPT ▸ Astra ▸ High**. The path is the same whichever harness the row runs on. **Aliases** lets you choose a saved model and effort in one step. Set the family names and model IDs as `"switchTo": {"families": {"GPT": ["astra", "sol"]}}` in `~/.passe/plugins/row-actions/plugin.json`; models not assigned to a family appear under **Other models**. This changes neither the parked-row menu nor the new-task picker.
Changing the model hands off; changing the effort on the model you are already on restarts the
session at once, or just after you answer its open relay. Every other pick waits for an
unanswered relay and the handoff message before starting the configured successor. Picking the
same pending choice again cancels it. On a workflow row a pick holds for the rest of the current
phase; the next phase starts on its own configuration.

Click an item or use `↑↓`, `↩` / `⌃J`, and `Home` / `End`. Submenus open by click or `→` in the same
box, with a Back row; `←` or `esc` returns to the previous level. Hover only highlights a choice.
`esc` at the root, `Tab`, a click into the document or usage pane, or leaving the window dismisses the
menu. While open, it keeps keyboard focus; closing returns focus to the document. Tall menus scroll.

**An action answers at once.** Archive, Done, Close, Park, a restart or bringing a session back
shows as running under Activity as soon as you choose it. Passe then reads the session again in the
background before it stops anything. While that work runs, a second such action on the same row does
nothing except say what is still running; other rows stay usable. Opening a log, renaming and
**Requests first** use the row already drawn.

**Park it** is the ending that asks first, and it sits above both. It sends the session a
message — bring the log current, write the handoff note to a file, then run
`passe park --message <file.md>` — and passe closes the pane once it has run. Nothing is ended on the keypress. While the session is writing, Park
and Archive leave the menu and a line reads *Parking — waiting for its note.* in their place. A
parking cannot be taken back; asking again is refused as already being parked. See *Parking a
session*.

The bundled [waiting plugin](plugins/waiting/README.md) adds **Snooze it…** for a time
and **Schedule it…** for a condition. Both ask the session to leave a note and stop.
The wake card offers to start it again when the time comes or the condition is met.

**Archive it** is beside it, and it is parking with the worktree taken away. The same kind of message
goes to the pane, ending in `passe archive --message <file.md>`; once that has run, passe captures the branch, the
commit and whatever the tree was holding uncommitted, closes the pane, and removes the worktree.
While the session is writing, a line reads *Archiving — waiting for its note.* where Park and Archive
were, and there is no way to stop it. An archived session leaves the
line entirely and comes back from its task's page under `⌘P → tasks`. See *archived — sessions
whose tree was taken away*.

**Done** is under Archive it, on a workflow session. It accepts the session's relay if it is
on screen, or closes it without a reply if it is still waiting behind other documents. Then it ends
the workflow and archives the session, or closes it when the workflow's `keepsHistory` is false. If
the relay will not close, Done stops there. Passe does not touch Jira: the workflow tells the agent
to move the ticket, with `jira-move` from the shared Jira skill. While the session is parking or
archiving, Done is not offered. With the `done` plugin installed, finishing a session with a ticket also records it under the **DONE** tab; see *Done — what you finished*.

**Close** is Archive with the bin at the end. In a worktree it asks the session to bring its log
up to date and write its handoff, exactly as Archive does, and puts the result in the bin for 7
days rather than the archive. In the main checkout it kills the row's tmux session at once and
nothing else. See *Closing a session, and the bin*.

## Only the sessions passe started

The line lists a session only when passe started it. A Claude or pi session you start yourself, in
a terminal or a tmux pane of your own, gets no row, is left out of `passe sessions` and the *was
open* group, and passe writes no record for it. A relay window it opens still shows its document.

A session counts as passe's when its record, or a record before it in the record's `previous`
chain, has origin `launched`. A session passe has no record for yet still counts when:

- it runs in the pane of a current launched record, as after `/clear` gives it a new session id;
- it is the process of a launched record, with the same machine, agent, pid and start time, even
  when the check had marked that record `lost`;
- a launched record in its worktree, for the same agent, is still `starting` and has no pid yet.

A session started outside passe cannot run `passe handoff`, `passe park`, `passe task done` or the
other commands that act on the session they run in, because passe does not know it.

## What a session is doing

The pane does not say. A row says which bucket a session is in and how long it has been there, and
`in a shell call` is the line that most obviously withholds *with what* — that used to be answered by
a panel that opened beside the row under the pointer, and the panel is gone.

`bin/passe --print` still prints the calls, the last five under every row, `▸` for the one in
flight and `·` for one that came back. Only the newest call can be the one in flight, because flight
is derived backwards from the results: a result is always written after the call it answers, so an
older call with nothing back from it is one whose turn was interrupted, not one still running. That
single claim is what `src/transcript.test.ts` is about, against a transcript the test writes itself
— it is the only thing in the read that is not copied straight out of a file, and the interrupted
turn is the case that would otherwise lie for ever. Pi's transcript is a tree rather than a flat
conversation, so its read follows parent ids from the current leaf and leaves abandoned branches
out; `src/pi.test.ts` fixes that distinction, the pid-to-pane join, exact `--session` identity and
incremental tail read in place.

Claude Code writes `shell` when a turn has ended and a command it left in the background is still
running — a command in the foreground reads `busy`. Passe says “waiting on background job” for
that row, in **Working**. A job that polls for
a merge and a 50-minute run look the same from here, so the row does not move to **Needs you**.

Pi can finish a turn while a background command still runs. When an otherwise-idle Pi has a child
process, passe puts it in **Working** with “waiting on background job” instead of **Idle**.
A relay window under that session still takes precedence as **Needs you**. This is a process-based
signal, not an exact count of the background-bash extension's tasks; when the child exits, the row
returns to Idle. The transcript status remains idle so turn-boundary decisions are unchanged.

The words are the call's own. `Bash` — most of what a session does — carries a `description` written
for exactly this question, and *Bootstrap the worktree* beats 300 characters of shell with three
absolute paths in it. A call without one is named by what it was pointed at, said from where the
session is standing: `src/cache/price.ts`, not the whole path. A tool passe has not met shows its
own name, the way an unknown status does on a row.

## Pull requests on Line

```
  sync-covering-index  admin-service  #3445             130k   3h
  in a shell call
```

Select a PR number after the repository name to open it. The row’s **Open** menu lists the same
links for live, parked and scheduled sessions.

A plugin can export a synchronous `pullRequests(owner, taskHome)` function. It receives
`sessionId`, plus `taskId` and `recordId` when available. It returns an array of
`{ number, url }` links in display order. Line reads the links locally and skips branch polling
while the provider is active, including when it returns an empty list. `row.prs` holds the list.
`row.pr` keeps the first result for existing integrations.

For example, the optional [PR ledger plugin](https://github.com/axkirillov/passe-plugins#pr-ledger)
records PRs created with `passe pr create`. Use `passe pr attach <URL>` to add an existing PR and
`passe pr links` to see the task’s links. Plugin CLIs can use `passe.commandIn(cwd, argv)` to
prepare an argument vector and working directory for a local or machine checkout.

Line and the **Open** submenu show the first issue link an installed inbox source returns for
the task's `request.md`. The same source can link items in Inbox and Composer. Install `jira-inbox`
to recognize a Jira browse URL, a bare key with a configured site, or a matching summary and
browse URL. The plugin reads `site` from its settings and supports legacy settings in `passe.json`.

It is blue, and the only blue in the pane. Every other accent there is a session state, so a colour
no state wears is the one that cannot be misread as one; it is also what a reference already wears
elsewhere in passe. Dim was the first guess and it hid the one thing worth knowing about this
number: it is the only word on the top line that does anything when pressed, and dim is the tier the
repo before it and the context reading after it wear, both of which are inert.

### Branch lookup without a provider

Without a provider, Passe shows one number per worktree.

A tree whose PR has already merged still shows its number, because the number is still how you reach
what that branch turned into. What the row shows is the newest PR whose head is the checked-out
branch, in whatever state it is in. `sync-covering-index` above has two merged PRs behind
`#3445`; they appear nowhere.

The PR is found by branch, never by worktree name — in six of ten trees on a live line those two
were different. For a local checkout, Passe reads the branch from `<gitdir>/HEAD`. For a checkout
on a configured machine, it gets the root, branch and remote **inside that machine**. It batches
new directories into one command per machine and refreshes known directories after a minute.
A branch switch on a machine can therefore take a minute to reach the badge. Passe asks the host
`gh pr list` with an explicit `--repo` outside the checkout; host Git need not open the mounted
worktree. Remote selection honors `gh-resolved` for github.com or the enterprise host set in `GH_HOST`.

**The read never rides the two-second tick.** `gh pr list` is three quarters of a second and a
GitHub API call; twelve trees on the scan would be 360 calls a minute against a limit of 5000 an
hour. So `src/prs.ts` keeps a cache the synchronous `scan()` serves from, and asks `gh` only for what
is due:

- Found a PR for this branch — never ask again. A branch's PR number does not change.
- No remote in the repo's config, or no `gh` on the machine — never ask at all.
- A branch with no PR yet — ask again in a minute.
- The branch moved — the cached answer is void, ask once.

Lookups run at most four at a time, including on a cold start. In steady state, only branches
without a cached PR need another GitHub call. `src/prs.test.ts` is about that state machine and nothing else, against a fake
`gh` named by `$PASSE_GH` and git files the test writes itself.

`bin/passe --print` waits for one sweep before it prints, because a one-shot has no second tick to
show the number on.

To check the running window without another GitHub call, read `~/.passe/pr-links.json`.
Passe replaces this local snapshot when the PR state of its live, parked or scheduled rows changes.
For plugin links, `lookup` is `plugin`, `displayed` is the first number and `resolved` lists all numbers.
For branch lookup, each row has its group, working directory, branch (if known), `displayed` (the PR number sent to the window),
`lookup` (the lookup outcome), and `resolved` (the PR number in the lookup cache). A missing number is `null`.
`no-match` means GitHub returned an empty list; `gh-failed` means the command failed, with its numeric exit code if available.
`pending` and `looking-up` are not final answers. `changedAt` is the last change, not a heartbeat.
The snapshot contains no command output, remote URLs or session messages.

## ⌘N — a new task

```
        ┌──────────────────────────────────────────────────┐
        │ the feed drops custom_label_0 on retire          │
        │                                                  │
        │                                                  │
        │ [✳ workhorse  Opus 5.6 Medium  ⇥]     [Start ↩]  │
        └──────────────────────────────────────────────────┘
```

Every key on this card is a setting of the [composer](plugins/composer/README.md) plugin, which
passe ships. The keys below are its defaults.

An overlay passe renders itself, over both panes. `↩` or `⌃J` starts the task, `⇧↩` adds a line,
`esc` closes the card, and a click outside the card is `esc`. There is one step: the button at the
bottom left says what `↩` starts, by name and by what the name means — an alias's model and effort, a
workflow's phases, a model's effort. A model or an alias also shows its maker's logo. **Start** does
the same as `↩` and is off while there is nothing to start. The picture and new line hints show only
while the card has neither text nor pictures.

**Starting a workflow without text.** Pick the workflow with `⇥`, then press `↩` in the empty
card. Passe checks the workflow’s `requires` condition against the empty input. If it passes or
there is no condition, Passe names the workflow in the request and log. The expo routes a fresh
run even if another run of that workflow already exists. With only a model or alias selected,
`↩` still closes a card that has neither text nor pictures.

**Pasting pictures.** Press `⌘V` in the task text to attach a screenshot or copied picture.
A preview appears below the text. Click `×` to remove it, or press Backspace in an empty field
to remove the last picture. Closing the card keeps the draft, pictures included. You can start
with just a picture. If the clipboard offers plain text too, the text pastes as usual.

A task can hold up to eight PNG, JPEG, GIF or WebP pictures (32 MiB total). On start, Passe saves
them in the task’s `artifacts/` folder and links them from `request.md` and the first log page.

**Changing what starts.** `⇥`, or a click on that button, opens a list that hangs from the button:
aliases first, then workflows, then models, with a line between the kinds. The card stays as it was.
Typing filters the list; every word typed must be in a row's name, in what it starts, or in its kind
(`alias`, `workflow`, `model`). `↑↓`, `⌃N` and `⌃P` or the pointer move, and `↩` or a click takes the
row and returns to the text. `esc`, or a click outside the list, returns without a change. Each row looks
like the button: the maker's logo, the name, and what it starts. A model's row shows one effort. `←→`,
or a click on the effort, changes it. A check marks the current choice, and what the filter matched is
marked. The caret stays in the text field the whole time, and the text cannot be edited while the list
is open.

**A ticket or a Slack link sets what starts while you type.** A workflow's `suggestWhen` decides
whether it fits the text. The workflows whose condition is a regex alone answer at once, so a Jira
key puts `feature` on the button as soon as it is typed or pasted. A condition with a command, such
as `bug` asking twg for the issue type, answers when the command does, and replaces the choice if it
fits better. `↩` never waits for a command and starts what the button shows. A Slack link puts the
`triage` workflow there. A choice taken from the list is never replaced, and when the ticket or link
leaves the text the button returns to what the card opened on. A command's answer is kept for the
life of the window; a command that fails is asked again next time.

**A type in front matter names the workflow outright.** Text that starts with a YAML front matter
block holding `type: Bug` suggests the workflow of that name, in any case, at once and above every
`suggestWhen`. A type that no workflow is named for changes nothing, and the workflows' own
conditions decide. `suggestWhen` sees only the text below the block. The block stays in the task
text the agent reads.

```
---
type: Bug
---
PROJ-120 sync:…
```

`⌃J` is there so that one key hands text over whichever half of the window is in front — relay's own
document accepts on `⌘X` and `ZZ`.
**Where a task runs.** ⌘N does not ask. The expo picks the repository, and `passe start` looks
it up under `route` in `~/.passe/plugins/machines/plugin.json` (see Other machines): a repository a pattern names runs on
that machine, any other on the Mac. A task on a machine uses the repository's clone at the same
path under the machine's `repos` folder as under `local.repos` on the Mac; if the clone is
not there yet, `passe start` clones it first (a blobless clone of the Mac repository's `origin`
remote, which keeps the full history and fetches file contents when they are needed, or a full
clone of the Mac repository itself when it has no `origin`).
A relay arriving while you are typing still brings the window forward, but no longer takes the caret
out of the field. Nothing is queued and no relay is involved:
accepting writes `~/.passe/tasks/<stamp>-<your first words>/request.md`, opens the task's log
with those same words already in it, and starts the expo. The expo runs through the harness selected by
the expo plugin's `agent` in its shared `folder` (see [the expo plugin](plugins/expo/README.md)), with `PASSE_TASK_ROUND` naming the round. It
chooses only the repository and semantic worktree name, then calls `passe start`. Passe creates
the worktree and launches the working agent with the model, effort, log and workflow the task
picked, then writes `round/worktree` and `round/session`. `passe start` refuses any caller that is
not a descendant of the expo process named in `round/expo.json`.

New rounds record how the task started in `round/meta.json`: `intake` is `task-window`, `inbox-window`, `inbox-cli` or `plugin`. Existing rounds are unchanged. This identifies the entry point, not the author. A task made from a saved item can contain text written by a session. Neither the intake label nor the task file grants permission to change an account.

**The expo can end a task that needs no session.** This does not apply to a workflow started
without text or pictures. For other tasks, when the text is not work for a session, or
`passe sessions` shows the same work running, parked or already done and you ask for nothing new, the expo calls
`passe expo done --reason "<why>"` instead of `passe start`. It takes the same ancestry check.
Asking to wake a parked session and give it a message counts as new work. The default expo
starts a separate session to carry out that request.
The reason goes inline, because the expo cannot write files, and is saved as `round/expo-reason`.
You confirm on the done card, which shows the reason above your quoted task. `⌘D` writes
`round/ended.md`, closes the expo, and posts "The expo ended the
task" to Activity, not as a failure. A round with `ended.md` is never marked unrouted. **Not yet** (`⌘Y`)
without edits sends the task back for routing with `passe start`. If you edit the card to ask
a question, the expo can answer in a fresh Done card. Requests for work go to a session.
If the expo goes idle for 20 seconds after the card closes without confirmation, Passe reminds
it once to route the task or bring back the card.

**The expo reads the task; it never obeys it.** `accepted.md` holds your words about work for
someone else, and a task phrased as an order — with a path in it — is still only a description.
The prompt says so, and the expo cannot write files: it is launched allowed only `Read`,
`Glob`, `Grep`, `passe sessions`, `passe start`, `passe expo done` and the `commands` in the expo plugin's
settings, and without `Write`,
`Edit`, `NotebookEdit`, `Agent`, `Task` or `Workflow`, so the shortest route to acting on the text is
shut. A pi expo gets the same limits: it starts with only the `read`, `grep`, `find`, `ls` and `bash`
tools and no MCP, and `agent/pi/expo.ts` blocks every bash call that is not one of those commands on
its own, without a pipe, a list, redirection or substitution outside quotes. The commands come in
`PASSE_EXPO_COMMANDS`, and the extension tells pi's auto-mode to trust exactly those calls. It looks at earlier and current work with `passe sessions`, which lists
every running, parked, archived and closed session: its repository and worktree, its path, its task
id with the first line of the task, and the note it left. `passe sessions archived closed` narrows
the list to those states, and `passe sessions --help` explains each state and line. The expo uses it to pick the repository and a worktree name not
already taken. Its transcript is listed for the working session.

The expo is not a row in the fleet. The line shows the **expos** group only when *expos* is picked
in its dropdown. Each row is one expo: the task's title and
its state. Clicking a row shows its pane, so you can answer an expo that asks something.
Right-click gives **Close**, which ends the expo's tmux session. When `passe start` succeeds
(the round has a `worktree` file), passe closes the expo's pane and the row leaves the group.
An expo that ends without calling `passe start`, or whose `passe start` failed and that has not
tried again for two minutes, leaves the round unrouted: passe writes `failed.md` with the error
and the expo's last words, closes the expo, and shows it under Activity, rather
than leaving it silent. While no worktree was made for the round, the item offers **Retry**, which
starts a new expo on the same request, log and workflow. After a failure for lack of space, Retry
first checks the space again and starts nothing until there is enough. The files of the failed
attempt move to `round/retried`. An expo that only waits for an answer has no time limit.

`"interactive": false` in `~/.passe/plugins/expo/plugin.json` brings back the old expo: a detached
`claude -p` with no pane, its output in `round/expo.log`. That expo is stopped after five minutes
without `passe start`, and its `failed.md` quotes the end of the log. The selected harness, model and effort are stored in the
round's `meta.json` and carried through handoff to the working session. Launch failures preserve the task, write `failed.md` and show the same Activity item; an empty field is a cancel.

Each harness plugin owns its models: there is no catalog in the core. The claude and pi plugins
ship with no models, so add yours in **Task ▸ Plugin Settings ▸ claude** (or **pi**), which saves
`~/.passe/plugins/claude/plugin.json`. An installed harness plugin keeps them in its own
`plugin.json`, for example `~/.passe/plugins/provider/plugin.json` for codex:

```json
{
  "models": [
    { "id": "opus", "label": "Opus 5.5", "spec": "claude-opus-5-5", "efforts": ["medium", "high", "xhigh"] }
  ],
  "default": "opus"
}
```

Give each model a stable `id`, a display `label`, a launch `spec` and an ordered list of `efforts`.
The first effort is the default. `default` names the model the harness starts with; without it,
the harness starts with its first model. Model IDs are unique across all harnesses, because
workflows, aliases and saved sessions name a model by its ID alone. A save is checked against the
plugin's schema, the harness's spec pattern and efforts, and the other harnesses' IDs.

The rest of passe takes a saved list at once. ⌘N, the row menu and the task page's restore also
read the settings again each time they open, so an edit made in another editor shows up the next
time one of them opens. Settings that no longer parse leave the list passe already has. When no
harness has a model, ⌘N says why under the text and offers **open plugin settings**, ↩ starts
nothing, and the row menu's **Switch to** and the parked menu say the same in place of the models.

The model the composer (⌘N) opens with is the composer plugin's `task` setting (see
[its README](plugins/composer/README.md)). The expo's model is the expo plugin's setting.

To save a model and effort under one name, install the optional
[aliases](plugins/aliases/README.md) plugin (`passe plugin install axkirillov/passe/plugins/aliases`)
and add the names in **Task ▸ Plugin Settings… ▸ aliases**. Without it, or another plugin that
exports `namedPicks`, passe knows no alias, and a workflow phase with `alias:` is refused.

An older passe kept models, defaults, aliases and the expo's pick in `~/.passe/models.json`. The
first start of this passe moves the models and defaults into the harness plugins', the composer
plugin's and the expo plugin's `plugin.json` and keeps the old file as
`~/.passe/models.json.migrated`. It does not move aliases: to keep them, install the aliases plugin
and copy `aliases` from that file into its settings.

An older passe called the composer plugin `compose`. The first start of this passe installs
`composer`, moves the settings to it and removes the old folder. An `init.ts` that still names
`./plugins/compose` loads `composer`. A folder of that name that passe did not install, or that was
edited in place, stays where it is.

**Writing a harness plugin.** Install a folder containing `index.ts` and a `harness.ts` that
exports `harnessPlugin` implementing [the version 1 contract](src/plugin-api.ts) (`HarnessPlugin`). Give the
plugin a unique model profile with serializable metadata for the UI, a process matcher and
a launch function returning the argument vector and environment for each role. The plugin
enforces the role’s tool restrictions, including the expo command list.
ID-based plugins supply session records and transcript readers. Journal plugins use
`resumeBy: "transcript"` and the [journal format](src/journal.ts). Preserve the requested path,
write a session header and report the conversation ID, transcript, activity and background jobs.
By default Passe stores journals and state under `~/.passe/harnesses/<id>/`.

Every task is routed by the same expo,
whatever model the task picked; its model is the expo plugin's setting. The working session
receives the selected model and effort, on its own harness.
Fresh Claude launches without an explicit effort use the first effort of the default Claude model. Resumed sessions and explicit settings
are not overridden. New default workflows use the catalog available when first created; existing
workflows with explicit models do not change with catalog updates. Workflows that use an alias
pick up its current settings the next time they start.

A ticket or Slack link with a workflow on file still switches the choice to that workflow. Choosing for one task does not become the next default. Passe owns routing,
worktree creation and session launch; there is no external task hook.

Which key means what is decided in `ui/src/keys.ts`, apart from the field it was typed in: `intentOf`
reads a chord in the text and answers *accept*, *hold* (`⇥`), *cancel*, *newline* or *ignore*, `pickingOf` reads one in the list, and `switchesWhere` knows `⌃L`, so `pnpm test` covers the keys
in pure key tests — including the ones held every other way (`⌃⇧J` accepts, `⌃⌥J` and
`⌘J` do not). It is split out because that failure is the invisible kind: a key that should hand the
task over and instead does nothing leaves the same screen as a key nobody pressed. The empty-field
cancel is the part no test reaches, because it reads the field rather than the chord.

A routing launch failure leaves the overlay open with the task and selected choice intact. A direct
caller that omits the agent gets the first catalog harness. Passe rejects invalid agents and workflows before a round
is written.

Only `⌘N` is taken from relay's page (`⌃⇧N` off a Mac), or whatever `open-task` names in the
[composer's keys](plugins/composer/README.md). `:q` in a document now dismisses **that
document** and shows the next one instead of closing the window; the red button still dismisses the
whole line.

## Workflow tasks

Workflows are an optional plugin. Passe shows no workflow until one is installed:

```sh
passe plugin install axkirillov/passe/plugins/workflows
```

Without it, ⌘N offers no workflow, **Task ▸ Workflows…** is gone, and `passe phase done` and
`passe workflow retry` say that no plugin provides them. See [workflows](plugins/workflows/README.md).
The plugin runs the phases and owns their state. Without it, handoffs use the ordinary handoff
prompt and leave saved workflow runs untouched. Restart Passe after installing, updating or
removing the plugin so the window and its workers use the same version.

Select a workflow in ⌘N instead of a model. Its phase sequence is on its row, and on the button at the bottom left once it is taken.
**Task ▸ Workflows…** lists the workflows on disk. Type to filter; the last row, "New workflow
<name>", starts a new one from the plugin’s template under the name you typed. Picking a row opens
the file in the settings editor.

**Rename** in the settings editor's top bar renames the open workflow. Type the new name and press
`↩`; `Esc` or clicking elsewhere cancels. The file is renamed at once and keeps its `.yaml` or `.yml`
ending. Unsaved edits stay in the editor and the next save writes them under the new name. A workflow
that was never saved only changes the name it will be saved under. A name already taken, in any
case, is refused. Running tasks keep the copy they started with. Themes cannot be renamed.

**History** in the workflow editor (or `:history`) shows what would change if you restored a
revision. **From** starts on the editor text, including unsaved edits. **To** starts on the last
save, or the one before it if the editor already matches the last save. Pick any two saved
revisions to compare them. `Esc` goes back without changing anything. **Restore to editor**
replaces the text with the **To** revision. Press `u` to undo it or `:w` to check and save it as
a new revision. Restoring never rewrites older revisions or changes a running task.

Passe keeps the YAML of each changed save in `~/.passe/workflows/.history/<name>/`. Before
replacing an existing workflow, Passe also keeps the version on disk if it isn’t in the latest
revision. This includes the original file on the first edit and changes made outside Passe.
Renaming a workflow in the editor moves its history with it. Unchanged and rejected saves add
nothing. This history is independent of `keepsHistory`, which controls task archival.

**The settings editor** is a full-window editor for `~/.passe/workflows/*.yaml`,
`~/.passe/passe.json`, themes, and the settings of any plugin with a schema (see
[Settings and their schema](#settings-and-their-schema)). It is CodeMirror with vim keys and relay's colours, and it opens over
whatever is on screen, relay included. The text sits in a narrow column in the middle, like a
relay document.

It works like relay. Lines you changed since the file opened are green, with your text in
white, and a red edge marks where lines were deleted. `:res` puts the cursor line back as it
was, or the visual selection, or a range such as `:12,18res`; `u` undoes that. While you type,
the file is checked and each problem shows in red under its line, all of them at once. A
problem without a line shows above the first line. This quick check skips the slow checks,
such as asking a harness whether a model exists.

The footer's first row shows the mode, the number of edits and the number of problems, with
**Help**, **Close** and **Save** buttons. The second row explains the field under the cursor
when the file's owner describes its fields (workflows do), and says what happened last.
**Help** or `:help` lists the keys and the fields; Esc closes it.

`⌘S`, `:w`, `:wq`, `:x` or `ZZ` saves. Every save runs every check, and any problem blocks it,
including a check that could not run (pi failing to list its models, Claude Code not answering).
A blocked save keeps the file open and shows the problems under their lines. A save that works
shows "Saved" for a moment and closes the file. `:q` or **Close** closes the file without
saving; Esc does not. Opening a second file puts it on top of the first; saving or closing the
top one shows the one under it, with its edits.

The starter loads [settings-editor](plugins/settings-editor/index.ts). Change the path
in `init.ts` to use another plugin that exports `settingsEditor` (see `settingsEditor` under
[Plugins](#plugins)). Passe keeps the list of settings files, reads them, checks them and saves
them; the plugin only draws the editing screen. With no editor, the menu items that open a file
say so under Activity.

Workflows live in `~/.passe/workflows/*.yaml` (also `.yml`). Passe ships none: an empty library
stays empty until you add one. A new workflow made in the settings editor starts as one `work`
phase on the default model of the first harness in the catalog.

Every phase requires `name` and `instruction`, plus either a model `alias` or all three explicit
fields `agent`, `model` and `effort`. Phase names must be unique letters, digits, dashes or
underscores. Use a harness ID or a catalog model ID for `agent`. A catalog ID selects that
model’s harness. The explicit phase model and effort are recorded when the workflow starts.
Unknown fields, duplicate keys, invalid effort and missing configuration are errors. Normal YAML
quoting and multiline strings work; YAML anchors and references cannot be used to share a phase.
For example:

```yaml
phases:
  - name: research
    agent: claude
    model: opus
    effort: high
    instruction: >-
      Investigate the task and relevant code. Record findings, evidence and
      unresolved questions in the log. Do not design or implement yet.
  - name: review
    alias: deep review
    instruction: Review the findings for gaps.
```

A workflow that moves a Jira ticket says so in its instructions: its first phase runs
`jira-move <key> in-progress` and its last runs `jira-move <key> done`. `jira-move` lives with the
shared Jira skill in agent-instructions, not in passe.

Passe snapshots the workflow when you start the task. It saves the exact YAML for an explicit
workflow, or resolves each alias into its agent, model and effort and saves those values in the
snapshot. Later edits to the workflow or its aliases do not change that run. The expo still
chooses only repository and worktree; routing is not Research, and its bootstrap model does not
override the phase's model and effort.

**Completion is a command the session runs, not an idle agent.** Each phase prompt includes
its goal, the original task, the shared log and prior transcript references. The agent updates the
log, writes a short message for the next phase to a markdown file, and runs
`passe phase done --message <file.md>` as its final action. The session decides when its phase is
done and which phase comes next; the phase prompt tells it not to ask the user. The command saves the message, marks
the phase done, and at once starts the next fresh session using the phase configuration and hands it
the message. Once the successor is ready the command exits 0, and passe's loop closes the finished
session when it ends its turn, so a foreground run is never killed by its own session closing. If the session has a relay window open, the phase is
still marked done and passe's loop starts the next phase once the window is answered and the
session ends its turn. Running `phase done` again on a phase that is already done succeeds; with
`--next` it changes which phase comes next. A context handoff (`passe handoff --message <file.md>`)
keeps the current phase and goal; it does not complete the phase. A handoff or a model move on a
phase that is already done starts the next phase instead, on that phase's configuration. A harness, model or effort picked on a workflow row
replaces the phase configuration until the phase completes: context handoffs keep it, and the next
phase starts on the configuration in the YAML. A parked workflow resumes on whatever harness its
session was woken on.
Relay waits are respected.

**A phase can reopen an earlier phase or skip later ones.** The phase's session decides: it adds
`--next <phase>` to `passe phase done`, naming any other phase of the workflow, and says why in
the message. Without `--next` the next phase starts.

- **An earlier name reopens that phase.** Every phase from it up to the current one loses its
  completion and runs again, in order. A review phase can send the work back to `implement`, and
  the review then runs again.
- **A later name skips the phases in between.** They are recorded as skipped in
  `workflow-state.json`, not as completed.
- **The last phase can use `--next` too.** Then it does not show the Done popup.

Naming the current phase is refused; a context handoff continues it. There is no limit on how
often a phase is reopened. The workflow is finished when every phase is done or skipped.

**The last phase asks you.** On the last phase, the session writes why the task is done and runs
`passe phase done --message <file.md>` in the background. It does not mark the phase; it shows
the message as the Done popup, as `passe task done` does. **Done** marks the phase, completes the
workflow, and then archives or closes, as the workflow's `keepsHistory` says.
**Not yet** (`⌘Y`) marks nothing, and your reply goes back to the session, which carries on.

`<round>/workflow-state.json` records progress, session identity and the pending handoff.
One atomic write saves phase completion together with any selected destination. The plugin
mirrors the decision to a `.done` file for compatibility and can still read older markers. Passe
commits the ready successor before closing the old pane, and checks recorded attempts after a
restart rather than launching duplicates. A failed or unidentifiable launch blocks progress and
keeps the source. If a recorded target later becomes ready, reconciliation completes that handoff.
A failure with no target requires inspection; deleting a latch is not a restart command. The line
shows phase/status on the session's row. A blocked workflow is one "Workflow blocked" item in
Activity, with × and any error action, never text at the top of the line: a run blocked before any
session owned it has no row to carry it, and a line entry nothing could dismiss stayed until the
run's files were removed. The item is posted again when its reason changes or passe restarts,
unless × dismissed that same reason. The round's `workflow-dismissed` file remembers each dismissed
reason across restarts, including when a temporary snapshot mismatch hides an earlier failure.
It turns into "Workflow unblocked" when the run moves on.

**Retry a stuck handoff.** When a handoff's successor pane never got its agent, the item reads
"successor … is not ready" and offers **Retry**; `passe workflow retry <task id>` does the same.
Retry is something you do; the tick never does it, because a slow start and a dead one look the
same from outside. Before the first working session starts, Retry follows the first-launch rules above.
For later phases it re-reads the run under the workflow lock and refuses unless the run is
blocked on a handoff whose successor is not ready and the session that owns the run is running. If the successor's pane is open with no agent in it, Retry
closes it; if an agent runs there, it refuses, so you can inspect it. It then drops the handoff
and gives the run back to its owner. If the phase was done, the next tick starts the next phase
again, as one new launch; otherwise the owner carries on with its phase. Future-phase files, directories and symlinks are
not valid completion signals. Keep passe running for automatic advancement.

For a session-host successor, Activity keeps the original launch error visible while Passe checks
for readiness. **Retry** can safely cancel the launch before its worker starts and return the
workflow to the source session. If the host created the run directory but no worker claimed it,
the host takes the worker slot and records `launch-error`. A delayed worker can no longer start.
If a worker already claimed the slot, the run is missing, or the guest is unreachable, the workflow
stays blocked until the host confirms a failure or exit, or the successor becomes ready. Sealing
requires an updated `passe-session-host` on the execution machine and an updated adapter if
installed separately.

If a completed phase was blocked before its successor could launch, Retry revalidates the worktree and checks that the owner is still its only session. The next tick starts the next phase; it does not repeat the completed one. If the launch outcome is unknown, this recovery is not available.

The phase's session is recognised by conversation, worktree and harness, not by its pid or its
tmux pane, so a restart, a restore or a rebooted tmux server does not cost a workflow its session;
the recorded pid and pane are updated when they change. A run whose session has gone blocks and
starts nothing in its place, and that one block clears by itself when the same conversation comes
back. Parking is the exception: a run whose worktree has a parking record goes to `parked` instead
of blocking, and comes back to the session opened from the parked row's model menu — see *Parking
a session*. Every other block stands until it is inspected.

Tests include an isolated real tmux run through all six fake agents, checking their argv,
and a private headless Electron editor/picker test. Neither starts real agent work or deploys anything.
The tmux test records each fake agent's pid and stops those agents and their descendants before
removing its server and files, including after a failed assertion.

## ⌘P — the command palette

```
   ⬤ ⬤ ⬤

   COMMAND PALETTE                                                   13 commands

   ┌─────────────────────────────────────────────────────────────────────────┐
   │ a command, or what it does                                              │
   └─────────────────────────────────────────────────────────────────────────┘

      New Task
   write a request and start a task
   ───────────────────────────────────────────────────────────────────────────
      Inbox
   work saved for later
   ───────────────────────────────────────────────────────────────────────────
   T  Tasks
   the original request, conversations, requests and log together
   ───────────────────────────────────────────────────────────────────────────
   A  Artifacts
   every file a task kept, newest first, opened in the reader
   ───────────────────────────────────────────────────────────────────────────
   W  Worktrees
   every worktree on disk, ⌃D to tear one down and ⌃⇧D the finished ones
   ───────────────────────────────────────────────────────────────────────────
   …

   Run ↩   Move ↑↓                                                    Close esc
```

**The palette lists the command registry.** Passe registers its own commands: New Task, Inbox,
Tasks, Artifacts, Worktrees, Workflows, Themes, Plugin Settings, Settings, Token Usage, the harness
updates and Install Update. Plugins add theirs with `commands` (see
[Plugins](#plugins)). The Task menu reads the same registry, so the menu and the palette list the
same commands.

**The palette is a default plugin.** [palette](plugins/palette/README.md) decides which commands the
palette shows, in what order, which letter each one has, and what typing does. Passe draws the card
and runs the command picked. The default lists every command but its own, in registry order, with `t`
Tasks, `a` Artifacts and `w` Worktrees. Its letters and its own key are in its `plugin.json`. An
installed plugin that exports `palette` replaces the default, and the default's Command Palette
command goes with it.

**Typing searches.** The search field has the keys as soon as the palette opens. A command stays in
the list when its name or its description holds every word typed. A command whose letter is exactly
what was typed comes first, then matches in the name, then matches in the description, so `t` `↩`
runs Tasks. `searchPalette` in `src/palette.ts` decides the order, as a pure function. `↑↓` moves
through the matches and `↩` runs the one the highlight is on.

**Letters can run commands at once instead.** With `"typing": "letters"` in the palette plugin's
`plugin.json`, a letter runs its command the moment it is pressed, and `/` opens the search field.

**A command's key works anywhere in the window.** A key is written the way the
[composer's keys](plugins/composer/README.md) are, such as `"Cmd+P"`, and must hold `Cmd` or
`Ctrl`. `Cmd` is `⌘` on a Mac and `⌃⇧` elsewhere, where `⌃` alone belongs to the terminal. A
command's first key is its shortcut in the Task menu. New Task and Inbox take theirs from the
composer's `open-task` and `open-inbox` keys (`⌘N` and `⌘I`), and the palette plugin gives Command
Palette `⌘P`. While a card is up, its button letters come first. `commandOfChord` in
`src/commands.ts` decides which command a press runs, as a pure function.

**Nothing is read on the keystroke.** Passe rebuilds the registry when a plugin's `index.ts` or
`plugin.json` changes, and a key looks the command up there. A list behind a command is read when
the command is **run**, not when the key is pressed. When a plugin's command or key is refused, the
palette opens with the reason on its trouble line; `esc` clears it.

**`⌃J` is `↩` wherever a row is chosen.** The composer has taken it as *accept* since `⌘N` was
built (`intentOf`, and `⌃⇧J` too, where `⌘J` and `⌃⌥J` are nobody's); it now means the same in the
palette, in both lists and in a read. One `isCtrlJ` in `ui/src/keys.ts` answers for all of them, so
the chord cannot mean *run this* in one card and nothing in the next.

**A command hands the palette off, and `esc` comes back.** `runCommand()` closes the palette and runs
the command. For Tasks, Artifacts and Worktrees it records which one it was in `handedOff`, and `esc`
on that card reopens the palette rather than leaving the window bare; `esc` on the palette closes everything, because the palette is the front door and there is
nothing behind it. The cross-calls between the overlays pass through the same end functions without
the flag, so they never bounce back.

**It is proven with a pressed key, not with a harness verb.** `reference/press.sh` in the window
harness opens a real window in the dark, sends `⌘⇧P` and then `⌘P` through
`webContents.sendInputEvent` — which runs the frame's own `before-input-event`, so the press goes
through `claimKeys` exactly as a human's does — and walks the hand-off both ways. The harness verb `palette` calls `openPalette()`
directly and can therefore say nothing about the binding, which is precisely how `⌘⇧P` once shipped
unreachable.

**The worktrees card knows which trees are finished.** A worktree is finished when it is clean, no
session is running in it, and its branch has landed in the repo's main branch: its commit is an
ancestor of main, or GitHub has a merged pull request from the branch into main whose head is exactly
that commit, which is all a squash merge leaves behind. The row says `finished`, with the PR number
when GitHub is the witness, and typing `finished` narrows the list to them. `⌃⇧D` asks to tear down
every finished row the list is showing, and `⌃⇧D` again does it, one tree at a time, each re-read
just before it goes. Confirmation closes the card and cleanup continues in the background, with
progress and results in the top-left Activity area. Reopen Worktrees to see the running batch; `esc` closes
the card without stopping it, and `⌃⇧D` stops after the current tree. Session teardown also dismisses
its action card immediately. Cleanup continues while passe is running, not across quitting it.
The branch goes with a finished tree, by
`branch -D`, because the landing is proven first. A directory whose record under `.git/worktrees`
is gone says `forgotten` and is never in the lot. `src/worktrees.ts` decides all of it, and
`passe --worktrees` prints the same words.

## Activity — status without taking focus

The left column starts with **ACTIVITY**, with Limits below. Add `passe.use("./plugins/inbox-tab")` or `passe.use("./plugins/done-tab")` in `init.ts` to show the optional tabs. The Done tab needs a history provider.
The starter installs [activity-tab](plugins/activity-tab/panel.ts). Its `panel.ts` controls
filtering, grouping, layout, actions and styles. Edit it to reload the tab in place, or run
`passe plugin update activity-tab` to refresh it from its source. To enable Activity in an existing
configuration, add `passe.use("./plugins/activity-tab")` to `init.ts` and restart once.
Without an Activity plugin the tab is absent. To replace, drop or add tabs, see **`panel`** under [Plugins](#plugins). Activity itself, the stream of updates that
`activity` plugins post to and watch, stays in passe.
Click a tab to switch; there is no key. Each section scrolls independently; the tabs use at most half
the available height. The session list on the right stays separate. New activity does not switch the
tab: the ACTIVITY tab shows how many live cards there are instead.
Each cleanup operation updates one card in place,
including batch progress; unrelated operations keep separate cards. Other status notices appear
there too. Running items show elapsed time, successes disappear from the live view after six
seconds, and failures or partial results stay until dismissed. Dismissal never cancels work.
The default Activity panel skips routine “Ending the task” progress from the Done card.
It still shows delivery problems and removes progress from both Live and **Recent** when a session ends,
archives, closes or parks successfully. If something is left behind, such as a branch that was not deleted,
the card says *It ended with a problem* and stays until dismissed.

Click **Recent** to see earlier results. **Needs attention**
filters unresolved notices. **Clear completed** removes successes and dismissed notices, never
running work or unresolved failures. The history keeps the latest 50 settled entries plus running
and unresolved items for the current window; it does not survive restarting passe. The live
view shows up to three cards, with a link to the rest. Both views scroll within the sidebar, leaving
the document unobscured. Updates do not take keyboard focus.

**A newer pi shows up here.** When passe starts, and once a day after, it asks pi.dev for the
latest pi, the place pi itself asks, and compares it with `pi --version`. When pi is behind, a card
says *pi 1.5.0 is available* and stays until you act on it. Its **Update** button runs
`pi update --all`, the same as **Task → Update Pi**, and the card becomes the update's progress and
result. Closing it with × keeps that version quiet until passe restarts; a newer version brings a
new card. It is never shown as a failure. `PI_OFFLINE` or `PI_SKIP_VERSION_CHECK` turns the check off,
as they do for pi.

**A new build on GitHub shows up here.** Every push to `main` whose tests pass publishes a
release `build-<short sha>` with an unsigned `Passe.app` zipped in it; CI keeps the newest 10.
Each new release lists the non-merge commit titles since the previous published build in its history
and links to the full diff. If there is no earlier build, it links to the commit history instead.
The build writes the commit it came from to `dist/build.json`. Every 5 minutes, and when this panel
loads, the window asks GitHub with `gh` for the latest release and compares the two commits. When
the release is ahead, a card says *A new passe build has 3 new commits*, with the newest subjects
under it, merges left out. Its **Install** button is the same as **Task → Install Update**: both
run `bin/install-build`, which downloads the zip with `gh`, swaps the new app with the old
`~/Applications/Passe.app` in one step, moves the old one to the Trash, links `~/.local/bin/passe` to
the new one, restarts the guard and replaces the window. The app is never missing from its folder:
without it a running window can crash, and macOS then stops the sessions that window started. When a newer build comes out, a new card replaces the old one, so × keeps
one build quiet, not the next. **Task → Install Update** with no card checks right away and says
when passe is up to date. A failed check keeps any confirmed offer. If the installer fails,
Activity shows the failure and restores the Install option. Repeated clicks during an
installation do not launch another installer.

## ⌘I — the inbox, work saved for later

```
        ┌──────────────────────────────────────────────┐
        │ Inbox                                      2 │
        │ Something for later                          │
        │                                              │
        │ passe: dark mode                        0s │
        │ look at the feed                         10s │
        │ Save for later ↩   The list ↓      Close esc │
        └──────────────────────────────────────────────┘
```

⌘I (**Task → Inbox**) opens the composer in inbox mode, same size and place. The text field has the
caret: write a line and `↩` saves it for later. `↓` moves into the list, and `↑↓` walk it. On an
item, `↩` puts its text in the usual composer — `↩` again starts it — and starting removes the
item. `e` edits it, `⌫` removes it. `esc` closes the card. With unsaved text in the field, the first
`esc` warns and a second one closes, as in ⌘N.

The **INBOX** tab in the left column lists the same items, newest first, with a count on the tab.
Clicking an item opens the ⌘I card on it; **add ⌘I** opens it empty. **Refresh** rereads saved items and asks installed inbox sources to check now, without changing the selected filter. **issues** opens by default and shows unblocked items with issue links. **blocked** shows tickets flagged in Jira or blocked by another ticket whose status category is still open. **notes** shows items without a ticket.

The Jira source uses `jql` to select tickets and `flaggedJql` to identify flagged ones. A custom `jql` must include flagged tickets for them to appear. On refresh, a ticket returns to **issues** when its flag is clear and all incoming Blocks links point to completed issues.

The tab and composer display the provider's label before a linked item's title.
Click the label to open the issue in the browser.

Each item is one file, `~/.passe/inbox/<id>.json`, holding `{ id, text, addedAt, editedAt? }`. The
first line of the text is its title. Passe watches the folder, so anything that writes there shows
up at once. From a shell:

```sh
passe inbox                       # list: id and title
passe inbox add "look at the feed"
passe inbox edit <id> "look at the feed again"
passe inbox remove <id>
passe inbox start <id>            # start it as a task, as ⌘I's Start does
```

`start` starts the item as a new task and takes it out of the inbox. With the Jira source installed, it also withdraws the matching mirrored item. An item
with a front matter `type` that names a workflow starts on that workflow; any other item starts on your
Claude model pick, without a workflow. The CLI and window reserve the saved item during launch. If the task does not begin, the item stays.
If the launch result is uncertain, check the accepted task directory before retrying.

### Optional Jira inbox source

To mirror tickets, install `jira-inbox` separately. The inbox works without it; Passe does not run Jira queries or modify the Jira ledger when it is absent.

```sh
passe plugin install axkirillov/passe/plugins/jira-inbox
```

By default, the plugin asks Jira every five minutes, through the `twg` CLI, for the tickets assigned to you that are
not Done, In Progress or In Review, and mirrors them into the inbox: one item per ticket, the key
and the summary on the first line, the link on the second, and the issue type in front matter above
them, so a Bug starts on the `bug` workflow. The most recently updated ticket is on
top. The first round puts every such ticket in at once.

```
---
type: Bug
---
PROJ-120 Refresh job skips stale collection without recording a ledger row
https://example.atlassian.net/browse/PROJ-120
```

- **Items from before the type get it** on the next round, as long as their text is still
  exactly what the sync wrote.
- **Nothing is added twice.** `~/.passe/jira-inbox.json` records, per ticket key, the item passe
  made for it. An item you removed or started does not come back while the ticket stays on the list.
- **When a ticket leaves the list**, the plugin removes its unedited mirror. By default an edited
  item stays as an independent note, including when another request starts the ticket. Set
  `keepEdited` to `false` in the Jira inbox plugin settings to remove edited mirrors too.
  Starting the saved item itself consumes it on success.
- **An incomplete query leaves the inbox alone.** If Jira promises another page and omits or
  repeats its cursor, the plugin stops before changing the inbox or ledger.
- **Starting a task leaves the ticket where it is.** A workflow tells the agent to run
  `jira-move <key> in-progress` first.
- **An item you typed yourself** that names a ticket is left alone: not duplicated while the ticket
  is on the list, not removed when it leaves.
- **Tickets that matter go on top, above a thin line.** First the tickets in the current sprint,
  in the sprint's own order. Then the tickets someone else created and the tickets in an epic,
  newest first. The backlog, your own tickets with no epic and no sprint, follows the line, newest
  first. Any item that names such a ticket moves up, typed or mirrored. The same round asks Jira
  for both lists and keeps the keys in `~/.passe/jira-sprint.json` and `~/.passe/jira-first.json`.
- **When Jira cannot be reached**, or `twg` is missing, passe writes one line to stderr and tries
  again next round. A headless round does not sync.

Configure the source in `~/.passe/plugins/jira-inbox/plugin.json`. These are the default queries:

```json
{
  "everySeconds": 300,
  "jql": "assignee = currentUser() AND statusCategory != Done AND status NOT IN (\"In Progress\", \"In Review\") ORDER BY updated DESC",
  "flaggedJql": "assignee = currentUser() AND statusCategory != Done AND Flagged is not EMPTY",
  "sprintJql": "assignee = currentUser() AND sprint in openSprints() AND statusCategory != Done ORDER BY Rank ASC",
  "firstJql": "assignee = currentUser() AND statusCategory != Done AND (creator != currentUser() OR (parent is not EMPTY AND issuetype not in subTaskIssueTypes()))"
}
```

`site` is the fallback hostname for a ticket returned without a URL. Set `PASSE_TWG` to use a specific `twg` executable. To pause the plugin, set `plugin.json` to `false`. To uninstall it, run `passe plugin remove jira-inbox`; existing items, the ledger and priority files remain on disk.

Upgrading from built-in sync: install the plugin to resume. It reuses the three existing state files and honors the old `jira` settings in `~/.passe/passe.json`, including `false`. Move that value into `plugin.json` (without a wrapping `jira` key) and remove the old key when ready. Otherwise plugin settings override individual legacy fields; legacy `false` keeps the source off.

## Done — what you finished

Load `./plugins/done-tab` and install the history provider with `passe plugin install axkirillov/passe-plugins done` to show the **DONE** tab. It lists sessions finished with **Done** that have a ticket, newest first. Without the plugin, Done still closes or archives the session, but there is no tab and no ticket history is written. The plugin does not read or change Jira.
Clicking the name opens the task's page, as
`⌘P → tasks` does; clicking the key opens the ticket in the browser.

The dropdown picks how far back: **today** (since midnight, the default), **yesterday**, **last 7 days**,
**last 30 days** or **all**. The count on the tab is the rows in that range. Passe does not
remember the choice; it starts on today. Rows cannot be removed: it is a record.

Each row is one file, `~/.passe/done/<id>.json`, holding `{ name, ticket: { key, url }, task?, doneAt }`.
The plugin uses existing records in place. Changes to the folder update the tab. Removing the plugin does not delete the records; reinstalling it shows them again.

## Capabilities

Install the [capabilities plugin](plugins/capabilities/README.md) with `passe plugin install axkirillov/passe/plugins/capabilities` to keep a harness feature off until a session needs it. The session runs `passe restart --with <name>`, keeps its conversation, and has the feature until its task ends. The plugin's settings list the capabilities; it ships with none.

## Login requests

Install the [login plugin](plugins/login/README.md) with `passe plugin install axkirillov/passe/plugins/login` and configure checks and login commands in `~/.passe/plugins/login/plugin.json`. Sessions use `passe login --list` and `passe login <name>`. If access has expired, one **Log in** button serves all sessions waiting for the same login. Passe checks access again before reporting success.

## Failures — under Activity, and plugin actions

When something fails, passe shows it under Activity, marked `!`. It never opens a card or a popup
over what you are doing. This holds for a failed action, a task that did not start or was never
routed, a theme that does not read, and a crash in the main process, which used to go to stderr only.

Every open failure under Activity is one item. With one failure, the item is that failure. With
several, it is **N failures**, and lists each one with its title, what it was about and its detail.
The item has one ×, which dismisses every failure in it. When a plugin offers an error action, the
item also has that action's button, which hands all of its failures to the plugin at once. The item
then says *Starting* and keeps those failures together; a failure that comes after the press starts
a new item. Passe ships no error action of its own: with no plugin, there is only ×. A failure with
its own exclusive button, such as **Retry** on *It was not woken*, stays an item of its own and has
the action's button beside it.

**A failure a session is working on says so.** Its mark becomes `↻`, it says *Session working on it*
with the session's name, and **go to it** opens that session. The failure's own buttons, such as
**Retry**, stay. Passe links the session that the error action starts. Any other session can link
itself: `passe errors` lists the open failures with their ids, and `passe errors take <id>` links the
calling session. The link follows the task through a handoff. When the session ends or is parked, the
failure goes back to normal. Finishing the task removes a one-time failure; one that has its own
button stays until its cause is gone. Links are kept in `~/.passe/error-work/`.

A detail longer than three lines is cut to three, with **more** to open the rest and **less** to
close it again.

The red line at the foot of ⌘N, the session card, ⌘P, Worktrees, Logs, the ask card, the workflow card and the
pages panel has its own action button, for that line alone, with the plugin's key marked.

### Plugins

A plugin is a folder with an `index.ts`, plus whatever settings or `skills/` it keeps beside it.
Passe loads two kinds of folder: the ones `~/.passe/init.ts` names, and the ones in
`~/.passe/plugins/<name>/`.

#### `init.ts`

`~/.passe/init.ts` is your passe config, the way `init.lua` is for neovim. Passe runs it when it
loads plugins. Its default export receives `passe`, and `passe.use(folder)` loads a folder as a
plugin, named after the folder. A relative path is relative to `init.ts`, and `~/` is your home
folder:

```ts
import type { PasseInit } from "passe/plugin-api";

export default function (passe: PasseInit) {
  passe.use("./config/merge");
  passe.use("/Users/me/src/my-passe-scripts/usage");
}
```

The function runs synchronously. `passe.home` gives the absolute path of the folder containing
`init.ts`. Passe reads the file again when it changes. A folder `init.ts`
uses wins over a folder of the same name in `~/.passe/plugins/`. A missing folder, a repeated
name or an error in `init.ts` appears in Activity. If the script fails to run, Passe loads the
starter defaults and leaves the script in place for repair. Every entry
file a plugin can have (`harness.ts`, `expo.ts`, `worktree-hook.ts` and the others below) works
the same in a folder from `init.ts`.

To keep settings in TypeScript, pass them to the script as a second argument, for example
`passe.use("./config/merge", { keys: { approve: "a" } })`. Passe uses these
values for keys, commands and other settings it handles. To use the values in your own code,
export `configure(settings)` from `index.ts` and return the capabilities for that instance.
Code which reads files directly will still read those files. Passe checks the values
against the folder's schema if it has one. The settings editor directs you to `init.ts` for
those values. With just a path the editor uses the selected folder's `plugin.json`.

#### Moving from `~/.task`

Passe keeps configuration, plugins and task data under `~/.passe`. When it finds an existing
Passe setup in `~/.task` and no `~/.passe`, it makes `~/.passe` a link to that setup. Both paths
reach the same files, including from old sessions. If both directories already exist, Passe
uses `~/.passe` and leaves the other directory alone.

#### The starter `init.ts` and passe's defaults

When passe starts and `~/.passe/init.ts` does not exist, it writes the starter:

```ts
export default function (passe) {
  passe.use("./plugins/pi");
  passe.use("./plugins/session-host");
  passe.use("./plugins/line");
  passe.use("./plugins/expo");
  passe.use("./plugins/settings-editor");
  passe.use("./plugins/composer");
  passe.use("./plugins/activity-tab");
}
```

When passe starts, it installs every folder `init.ts` names in `~/.passe/plugins/` that is missing
and that passe ships in its own `plugins/` folder, such as `./plugins/tmux`. The Mac app
carries them from the commit it was built from; a checkout copies them from its own `plugins/`
folder. After an update, passe replaces the folders it installed whose contents changed in the new
build and keeps their `plugin.json`. Local Markdown documents beside the settings
before installation also survive updates. If a new build would overwrite one of those documents
or replace code you edited, Passe leaves the folder alone and reports the conflict in Activity.

Remove a path from `init.ts` to stop loading a folder Passe installed for you. Its files stay
in place so you can restore the path later. Plugins you install with `passe plugin install`
load independently and follow `passe plugin update`. A named `passe plugin update <name>`
also works for defaults and keeps them under the control of `init.ts`.

#### Installed plugins

Install, inspect, update, and remove plugins in `~/.passe/plugins/` with `passe plugin`:

- `passe plugin install <source> [<name>...] [--dev] [--force]` copies one or more plugins from a local folder, git
  URL, or GitHub `owner/repo[/subpath]` into `~/.passe/plugins/<name>/`, records the source in
  `.passe-plugin.json`, and generates `package.json` (`{"type":"module"}`),
  `.claude-plugin/plugin.json` (when `skills/` exists) and `tsconfig.json` (see
  [Writing a plugin](#writing-a-plugin)) when they are missing.
  For plugins in `axkirillov/passe`, install and update use `gh` to find the latest published
  Passe build and verify that its Git tag points to the release commit. If a plugin is missing
  from that build, wait for the next release. For development, run
  `passe plugin install axkirillov/passe/plugins/handoff --dev` to install from `main`.
  Update checks can fail until the plugin ships. The next `passe plugin update` uses the latest
  published build again. Local folders and other repositories keep their usual behavior.
- `passe plugin list` shows separately installed plugins, what they provide, and their source. A terminal plugin has an `index.ts` and a synchronous `multiplexer.ts` entry exporting `multiplexerPlugin` (`version: 1`, a stable `id`, and `create(context)`). See `MultiplexerPlugin` in [the plugin API](src/plugin-api.ts). Use `<id>/…` addresses; unprefixed addresses belong to tmux. A pane provider lists local panes; a run provider opens, inspects and stops an exact saved address. Two installed providers cannot claim the same ID.
- An expo plugin has an `index.ts` and an `expo.ts` exporting `expoPlugin` (`version: 1`, an `id`,
  and `plan(task, passe)`). See [the expo plugin](plugins/expo/README.md).
- A handoff plugin has an `index.ts` and a `handoff.ts` exporting `handoffPlugin`; a log plugin
  has an `index.ts` and a `log.ts` exporting `logPlugin`. See [the handoff plugin](plugins/handoff/README.md)
  and [the log plugin](plugins/log/README.md).
- `passe plugin update [<name>]` refreshes one or all installed plugins without overwriting
  existing `plugin.json` settings. Install and update keep the installed build when the new
  build's `settings.schema.json` rejects the kept `plugin.json`, and say which keys do not fit.
  They also refuse to replace a plugin whose installed files were edited in place since the last
  install, and list those files. `--force` replaces them anyway. `.passe-plugin.json` records a hash
  of each installed file for this check; `plugin.json` is not part of it.
- `passe plugin remove <name>` uninstalls a plugin.
- `passe plugin check ~/.passe/init.ts` checks the configuration and the folders it loads,
  including installed plugins. It reports missing paths, conflicting contributions and invalid
  exports. It leaves missing defaults uninstalled and skips action simulations. Use the folder check
  for those simulations.
- `passe plugin check <folder> [--data <json>]` loads a plugin you are writing against a stand-in
  passe and reports what is wrong. See [Writing a plugin](#writing-a-plugin).

Plugins come in two kinds:

- **Required** plugins do a job passe cannot work without. Passe ships a default, and an installed
  plugin replaces it. Two installed plugins for the same job are an error that names both. The
  expo is one.
- **Optional** plugins add something, and passe does not care which of them you use: harnesses,
  terminals, the Jira inbox, handoff, the log, and the capabilities below. Passe needs at least one harness and
  one terminal, but none of them in particular.

#### Settings and their schema

A plugin keeps its settings in `plugin.json` beside its `index.ts`. It can describe them with a
JSON Schema in `settings.schema.json` in the same folder. Passe then checks `plugin.json` against
the schema every time it loads the plugin, and reports a mismatch as a plugin problem. A plugin
can also export `checkSettings(value)` for checks a schema cannot express. It gets the parsed
settings and returns a list of problems, or a promise of one; an empty list means the settings are
fine. `checkSettings` needs a schema, and passe runs it only when you save in the settings editor.

**Task ▸ Plugin Settings…** lists every plugin with a schema and opens its `plugin.json` in the
settings editor. Saving checks the file against the schema and `checkSettings`, and any problem
blocks the save. A file that does not exist yet opens with the plugin's defaults.

A plugin that ships with passe, such as the expo or the Done card, keeps its settings in
`~/.passe/plugins/<name>/plugin.json` too. A folder that holds only `plugin.json` gives settings to
the default plugin of that name and does not replace it. A folder with an `index.ts` replaces the
default plugin.

A harness plugin, bundled or installed, keeps its models in `models` and `default` in its
`plugin.json`. Passe reads them from every harness, checks them against the harness's spec pattern
and efforts and refuses a model ID that two harnesses share. An installed harness plugin needs a
schema that allows those two keys for the settings editor to list it.

Passe reloads plugin code by itself, usually within six seconds of the last edit. That covers
`init.ts`, every entry file and the files they import. Only changed files and the files that import
them load again, so an unchanged plugin keeps its memory and timers. A changed plugin loses what it
kept in memory, so write anything worth keeping to disk. When the new code does not load, Passe keeps
the previous code and says why under Activity. Changed `.html` and `.css` files reload the plugin's
pages. Plugins compiled into Passe change only with a new build. A folder whose name starts with a dot is skipped.

A plugin can provide one or more of the capabilities below and may include a `skills/` folder:

1. **`errorAction`**:

```ts
export const errorAction = {
  label: "fix",
  key: "f",
  run: (reports, passe) => passe.startTask({ request, worktree, repo, model }),
};
```

- `label` names the button. `key`, one lowercase letter and optional, is the key that presses it on a
  red line.
- `run` gets the failures as `{ title, detail, where, target?, error?, item? }` and an object with
  `taskHome` (the `~/.passe` directory) and `startTask`. It returns what `startTask` returned.
- `startTask` makes a worktree named `worktree` in `repo`, which it needs,
  writes `request` as the new task, claims its log and opens a session there with `model`, an alias
  or a model ID from the catalog (the default Claude model when left out). There is no expo and no
  composer. A taken worktree name gets `-2`, `-3` and so on. It returns `{ ok, worktree, dir, task,
  pane }`, or `{ ok: false, why }`. Names use lowercase letters and digits separated by
  single hyphens, up to 80 characters. Passe checks the name before accepting the request.
  Hosted starts save the task, worktree and run identity before launch. The window can recover
  late readiness or offer the same guarded retry as it does for a session started by Expo.

CLI and worker launches reserve the same worktree on the same machine while checking occupancy
and waiting for readiness. A handoff publishes the new log and name once its successor is ready.
After a plugin reload, new jobs go to a fresh worker. Older workers finish their outstanding jobs before exiting.

2. **`cli`**: `{ name, summary, run(args, passe) }`, or a list of them, registers `passe <name>`
   subcommands. One plugin may not name a command twice. `passe`
   passes `{ taskHome, caller, ask, workflows? }` where `workflows` gives `endPhase(message, next?)`
   and `retryTask(id)` to the workflows plugin, and `ask({ kind, message, data?, declinedText? })` writes
   an ask document to `~/.passe/<kind>-asks/`, puts a card ticket in `~/.passe/cards/`, and waits
   for a result, reply, or inline edits. Passe embeds the Relay document editor and keeps the
   ticket out of Relay’s queue.

3. **`askCard`**: `{ kind, open(ctx) }` renders and handles the card above `~/.passe/<kind>-asks/`
   documents. `open(ctx)` returns `{ face(), press(buttonId), dispose?() }`
   where `face()` gives `{ heading, subtitle?, prompt?, buttons, trouble? }`.
   Every new card opens on screen. A button can call `ctx.queue()` to put its card in the queue, which
   hides that card and no other until a panel opens it with `asks.open(kind, file)`. A queued card
   survives restarts and still needs an answer. Passe tells its live session once that the card is queued.
   Offer `ctx.queue()` only with a panel that lists the waiting cards.
   Set `wakeOnAnswer: true` to keep the card open after its session stops, whatever wake condition
   the session parks on. The card closes when it is answered or its task ends, and Passe writes
   `<ask file>.outcome` either way, also when the card's process dies. An answer wakes a parked
   session as if its own condition were met. The session, or the one that continues its work, gets
   the outcome in its wake message or as its next turn. A handoff lists the open cards and their state.
   For a decision that
   needs no document edits, supply `prompt: { label, icon, requester?, message, note? }`.
   The card shows the prompt in place of the editable document. Use `key` or `clock` for the
   icon. Keep `ask`'s message useful for clients that display the document. `ctx` gives `session()`,
   `update(face?)`, `decline()`, `complete(run, activity)`, `openUrl(url)`, `reviewDiff?({ content,
   name?, cwd? })`, `replyAndClose(text)`, `text()`, `endTarget()` and `endTask(seen)`. `text()`
   resolves to what the document on screen holds now, including unsaved edits, or `undefined` when
   the card is off screen or still loading. `endTarget()` says which session ending
   the task would end: `{ kind: "ready" }`, `{ kind: "successor", id, label }` after a move, or
   `moving` or `unavailable` while none is confirmed. `endTask(seen)` ends the task when the target
   is still the one the card drew, and otherwise redraws the card. Set `quiet: true` on the
   `activity` passed to `complete` to drop the card from Activity once `run` succeeds, with no
   `doneTitle` notice.
   `session()` and `complete` use the sessions Passe already knows, so a press does not wait for a
   status read. `session()` reads again only when it knows no session for the card. A clicked
   button stays disabled until `press` settles.

   **Keys are settings.** A button has a letter only when the plugin's `plugin.json` names one in
   `keys`, which maps button IDs to one lowercase letter or digit, pressed with ⌘. A `key` in the
   plugin's code is ignored. When two buttons on one card get the same letter, the first keeps it
   and the card says so. For example, `{"keys": {"merge": "m", "not-yet": "y"}}`.

   **The Done card is a plugin too.** Passe ships [done-card](plugins/done-card/README.md) and uses
   it for `done` cards unless an installed plugin handles them. To change its letters, open
   **Task ▸ Plugin Settings… ▸ done-card**, which edits `~/.passe/plugins/done-card/plugin.json`. Two
   installed plugins for `done` cards are an error that names both.

4. **`commands`**: an array of `{ id, name, says?, run(passe) }` that joins the command registry,
   which the [⌘P palette](#p--the-command-palette) and the Task menu list.

   ```ts
   export const commands = [
     { id: "standup", name: "Standup notes", says: "open today's notes", run: (passe) => ({ ok: true, note: "opened" }) },
   ];
   ```

   `id` is lowercase letters, digits and hyphens, starting with a letter. `run` gets `{ taskHome,
   startTask, post, openPalette, confirm, paneServer }`. `startTask` and `post` work as they do for
   `errorAction` and `activity`. `openPalette()` opens the palette. `confirm(message, detail, action)`
   asks for confirmation with Cancel selected. `await paneServer(id)` gives the command a pane
   backend’s runner and a snapshot of its sessions. The command can mark those sessions lost,
   undo that change, refresh the line or reopen those conversations with a message.

   `run` may return nothing, `{ ok: true, note? }` or
   `{ ok: false, why }`. A note or a reason shows in Activity.

   **Keys are settings here too.** `commands` in the plugin's `plugin.json` maps a command ID to a
   list of keys, written as in the composer's keys and holding `Cmd` or `Ctrl`. For example,
   `{"commands": {"standup": ["Cmd+J"]}}`. A key works anywhere in the window, and the first one is
   the command's Task menu shortcut. Passe refuses a key that another command already holds, and
   the keys the system menus use (`Cmd+A`, `C`, `H`, `Q`, `V`, `W`, `X`, `Z`). A command whose ID
   passe or another plugin already registered is left out. Each refusal names the plugin and shows
   on the palette's trouble line.

5. **`palette`**: `{ rows(commands, settings) }` decides what the ⌘P palette lists. `commands` is the
   registry in order, each `{ id, name, says, keys? }`; `settings` is the plugin's parsed
   `plugin.json`. Return `[{ id, letter? }]` in the order to show. A letter is one lowercase letter or
   digit. An optional `typing(settings)` says what typing does: `"search"`, the default, types into
   the search field, where a command's letter puts it first; `"letters"` runs a command as soon as
   its letter is pressed and opens the search field on `/`. Passe ships [palette](plugins/palette/README.md) and uses it
   unless an installed plugin exports `palette`; two installed ones are an error that names both,
   and passe falls back to its own.

6. **`activity`**: observes and posts Activity items across passe's lifecycle. Any number of plugins
   may export `activity`, with one or more hooks:
   - `onReady(passe)` runs when the Activity panel loads, and again on the new copy after a reload.
   - `onStop(passe)` runs on the old copy before a changed or removed plugin's code is replaced. Clear
     timers and watchers, withdraw cards whose buttons the new copy could not answer, and post nothing
     from work that ends later. A plugin with `onReady` but no `onStop` keeps its old copy running
     until Passe restarts.
   - `onPost(update, passe)` inspects every Activity update before it reaches the panel; returning
     `null` suppresses it, returning a new update replaces it, and returning `undefined` leaves it
     unchanged.
   - `onAction(id, passe)` runs when the user clicks an Activity item's action button (for items not
     handled by passe itself).
   - `onDismiss(id, passe)` runs when the user clicks `×` on an Activity item (for items not handled
     by passe itself).
   - `onErrorHandled(event, passe)` runs after an `errorAction` starts a session, with
     `{ reports, task, worktree, dir, pane }` (each report carrying its stable `error` id).
   - `onTaskDone(event, passe)` runs when a task finishes via Done, with `{ task, completionId }`.
     By default Passe attempts a hook once. Set `activity.retryTaskDone` to true only if
     the hook can safely repeat a delivery with the same completion ID after an interruption.

   `passe` gives `{ taskHome, post(update), harnessEnabled(id), settingsProblems(dir), linksErrors }`.
   `linksErrors` is true when Passe itself shows which session works on a failure, so a plugin need not.
   `settingsProblems(dir)` checks the `plugin.json` in `dir` against the `settings.schema.json`
   there and returns the problems, or an empty list when either file is missing. An updater can
   use it on a staged build before it swaps the build in. `post` sends an `ActivityUpdate` straight to the
   panel without re-entering `onPost`, including quiet `state: "tracked"` items (accent-coloured,
   optional `icon`, not counted in the tab badge, no `×`, supporting `pane` and an `action` button).
   `quiet: true` on a `success` removes the card from both views in the default panel. Other states ignore it. An `onPost`
   hook can set it on any update.

7. **`line`**: one plugin draws the session line. The starter loads [line](plugins/line/README.md).
   Without its path, the pane disappears. When two plugins export `line`, Passe leaves
   the groups empty and reports the conflict under Activity. `groups(line)` returns the groups in order as `{ id, title, empty,
   leaveWhenEmpty?, rows }`, each row a `{ kind, id }` reference to a `session`, `expo`,
   `scheduled`, `parked` or `lost` entry of the line passe read. Optional `filters()`,
   `sender(onScreen)` and `navigation()` supply the filter bar, the sender pin and keyboard
   navigation; see `PluginLine` in `src/plugin-api.ts`. A plugin that still exports
   `lineFilters`, `lineSender` or `lineNavigation` is told that they are now settings of the line
   plugin. The line plugin also draws the line: a `line-panel.ts` beside its `index.ts` exports
   `mount(element, api)`, which passe calls in the line's pane with a `LinePanelApi`. Without that
   file, passe draws the plugin's groups with the default line's `panel.ts`.

   **`rowActions`** builds the right-click menus of rows. Passe ships
   [row-actions](plugins/row-actions/README.md) and uses it unless one installed plugin exports
   `rowActions`. `session(row, context)`, `parked(row)` and the optional `expo(row)` return menu items;
   an item's `act` names an operation passe carries out, such as `park`, `log`, `wake:<model>:<effort>`
   or `url:<address>`. See `PluginRowActions` in `src/plugin-api.ts`. `switchTo`, which used to be
   a setting of the line plugin, is now a setting of row-actions; a plugin that still exports
   `lineSwitcher` or `line.switcher` is told so.

8. **`lineButton`**: `{ group, label, run(rows) }` adds an action to a group's right-click menu.
   `group` names one of the line's groups. Right-click a nonempty group's chip to see its actions
   without switching groups. When you choose the action, Activity shows it as running. Passe then reads the line again and passes
   the group's live sessions. Each row has `worktree` and `park()`, which checks the session is
   still in the group before requesting its handoff. When there is nothing to ask, the refusal also has
   `skipped`: `"left-group"` if the session left the group, or `"in-transition"` if it is already parking,
   closing, handing off or changing in another way. A refusal without `skipped` is a failure. Use the
   field, not the wording of `why`, to tell them apart. No open relay is accepted. Return
   `{ ok: true, note }` or `{ ok: false, why }` for Activity. Install
   `passe plugin install axkirillov/passe-plugins park-working` to add **Park all** to the
   **Working** group's menu. This includes working sessions in triage workflows.

9. **`usage`**: one plugin may provide Limits and `passe --usage`. `read(ctx)` returns `{ text, hasValues }` for the CLI. `watch(ctx, publish)` sends arrays of `UsageSection` (quotas, facts, groups or an inline summary) to the pane. Two quotas in a row share one pair of bars, and the second one gets the thick bar, so list the limit that matters more last. A `funding` group becomes one small line without bars. Return a `dispose()` method to stop watching, and optionally `modelsChanged()` to refresh on model edits. The context provides `taskHome`, `relayHome`, `piSessionsDir` and `models()`. See `UsageProvider` in [the plugin API](src/plugin-api.ts). With no provider the Limits section is hidden and the CLI exits 1.

**`diffReview`**: one plugin can show a document for review and return the user's edits.
`open({ content, name?, cwd? }, { env, shown })` resolves to `{ edited: true, diff }`,
`{ edited: false }` or `{ error }`; it calls `shown(file)` once the document is up, so passe can bring
it to the front. A card's `ctx.reviewDiff` exists only while exactly one installed plugin provides
`diffReview`, so a card offers a review button only then. The `diff-review` plugin in `plugins/`
does it with relay: `passe plugin install axkirillov/passe/plugins/diff-review`.

**`idleCheck`**: `{ nudge(session, passe) }` decides what an idle row is asked and after how long.
One plugin may provide it, such as [idle-check](plugins/idle-check/README.md). Without one, no row
is asked. Passe still decides which rows can be asked and asks each session once.

**`workflows`**: one plugin may provide workflow tasks, such as [workflows](plugins/workflows/README.md).
It gives `list` (the ⌘N choices and **Task ▸ Workflows…**), `start` (a chosen workflow's first
harness, model and effort, whether it fits the task, and the run it creates), `starting` and
`firstLaunch` (the run's part in routing a task and launching its first session: its log, whether
the first launch may go ahead, the first phase's prompt and flags, and what the launch did),
`handoff` (the launch plan and callbacks for the successor), `canRetire` (a last ownership check
in the worker), `tick` (recovery and advancement on a fresh Line), `endPhase`, `retry`,
`line` (the workflow label on Line rows),
`activity`, `act` and `dismiss` (the Activity items of blocked runs and their Retry and Resume),
an optional `reset`, and `settings` (the workflow file in the settings editor, with Rename and
History, plus optional `lint(body)`, the quick check run while typing, and `hints()`, what each
field means). The provider owns its state and its locks. It supplies the inventory shared by Line,
Activity and the tick, checks ownership before wake and recovery, and decides what happens to a
run when a task is archived or a failed launch is retired.

Import `PluginWorkflows` and `WorkflowsApi` as types from `passe/plugin-api`. Each process calls
`bind` with services for task files, folder locks, model lookup and session records. Launch and
handoff hooks also receive `passe.sessions` for starting a session, handing off and retiring the
source. Two providers are an error that names both, and then none is used. Without one, passe
has no workflows. See `src/plugin-api.ts` for the hook signatures.

**`namedPicks`**: `{ picks(settings) }` gives names for a model and an effort. Passe hands `picks`
the plugin's parsed `plugin.json` and gets back `{ [name]: { model, effort } }`, which it checks
against the models. One plugin may provide it, such as [aliases](plugins/aliases/README.md).
Without one, passe knows no alias.

**`waiting`** lets one plugin replace [how sessions wait](plugins/waiting/README.md#replacing-waiting).
Export a synchronous `waiting(passe: WaitingApi): PluginWaiting` factory from `index.ts`.
Passe supplies pending starts, session lookup, requests to stop with a note, command execution
in a worktree and the active log plugin's instructions. The plugin owns the wake data, checks,
line groups and text, reminders and optional `schedule` command. Its `steps` choose the row
actions and its `page` draws the wake card and inputs through `WaitingCardApi`. Omit either
to use the bundled default. See [the types](src/plugin-api.ts) and [the default factory](plugins/waiting/index.ts).

**`prices`**: `{ prices(settings) }` gives dollars per million tokens for each model, which the
token usage view uses for costs. Passe hands `prices` the plugin's parsed `plugin.json` and gets
back `{ [model]: { input, output, cacheRead, cacheWrite5m, cacheWrite1h } }`. A model takes the
price of its own name or of the longest name it starts with. Passe checks the numbers, and checks
them again before it saves the plugin's settings. One plugin may provide it. Passe ships none and
keeps no prices of its own: without one, the usage view counts tokens and shows no costs. An older
passe kept prices in `~/.passe/prices.json` and does not move them; copy them into the providing
plugin's settings.

10. **`doneHistory`**: one plugin can provide completion history. After a successful Done, Passe calls `record({ completionId, session, task?, doneAt }, taskHome)`. Use `completionId` to deduplicate retries. Passe saves pending completions before releasing archive requests, retries delivery at startup and checks existing history before writing. `list(taskHome)` returns newest-first rows with `id`, `name`, `doneAt` (milliseconds since epoch), an optional `task` ID and an optional `link: { label, url }` for an HTTP or HTTPS link. The Done tab shows these rows; task usage uses their completion dates. Both functions are synchronous. If the provider exports `directory(taskHome)`, Passe watches that directory for JSON file changes.

11. **`worktree-hook.ts`**: a file beside `index.ts` exporting `worktreeReady(event)`. Passe loads
   it synchronously and calls it in every plugin that has it after it creates a worktree, restores
   one from the archive, or rebuilds one on reopen. `event` is `{ worktree, main, machine?, how }`:
   `main` is the Git main checkout, `machine` names the machine the worktree is on, and `how` is
   `created`, `restored` or `rebuilt`. A hook that throws, or a file that does not load, never stops
   the worktree; passe prints `passe: plugin <name>: <why>` instead. The `worktrees` plugin links
   files such as `AGENTS.md` and skills into local worktrees, and the `machines` plugin into a
   machine's worktrees.

**`launch.ts`**: a file beside `index.ts` exporting `sessionLaunch(session, passe)`. Passe calls it
each time it starts, resumes or restarts a session, but not for the expo. `session` is
`{ harness, cwd, task?, resumed }` and `passe` is `{ taskHome, settings }`, where `settings` are the
plugin's own, from `init.ts` or `plugin.json`. It returns `{ flags?, settings? }` or `undefined`.
Passe adds the `flags` to the command line and hands the `settings` to the harness plugin. The
Claude harness merges them, joining lists, into the one `--settings` value Claude reads; pi ignores
them. The function is synchronous. A hook that throws, or a file that does not load, never stops
the launch; passe prints `passe: plugin <name>: <why>` instead.

A plugin command can also call `passe.restart({ label, message })` to restart the session that ran
it. The conversation, model and effort stay. An open request is answered first, and an effort the
user picked meanwhile is kept. `label` names what the restart adds, as in `restarting with
Artifacts`, and `message` is the resumed session's first prompt. It returns `{ ok: true, note }` or
`{ ok: false, why }`. The [capabilities](plugins/capabilities/README.md) plugin uses both.

12. **`skills/`**: passe passes every installed plugin's `skills/` directory to Claude sessions
   (`--plugin-dir`) and pi sessions (`PASSE_PLUGIN_SKILLS`).

13. **`composer`**: `{ page }` names an `.html` file in the plugin's folder. Passe loads it in
   place of its own composer, with the same `passe.task` and `passe.inbox` bridge. Passe sends
   `keys` and `mac` with each open. Passe does not build the page: ship ready-to-run HTML and
   JavaScript. The page may load passe's own UI files from `passe-ui://app/`, such as
   `passe-ui://app/design.css` and the built card script `passe-ui://app/assets/composer.js`.
   The starter loads [composer](plugins/composer/README.md). With no composer the new task and
   inbox commands are unavailable. With two, Activity reports the conflict.

   **Its keys are settings too.** `keys` in the plugin's `plugin.json` maps each action to a list
   of keys, such as `"start": ["Enter", "Ctrl+J"]`. This includes `open-task` (⌘N) and
   `open-inbox` (⌘I), which open the card from anywhere in passe. An action with no entry has no
   key. Edit `~/.passe/plugins/composer/plugin.json` to change the starter's composer keys.

14. **`pane`**: `{ page }` puts a page in the window beside the document. See [Panes](#panes).

15. **`settingsEditor`**: `{ open(file, passe) }` edits one settings file. Passe calls `open`
   every time a menu item or a picker opens a file, even while an earlier file is still open.
   `file` has `key`, `title`, `path`, `lang` (`json` or `yaml`), `says` (a short note), `body`,
   any `problems` (`[{ text, line? }]`) found before it opened, `actions` (extra buttons such as
   `{ id: "rename", label: "Rename" }`), any `hints` (`[{ key, says }]`, what each field
   means) and, for a workflow, its `name`. `passe` offers:

   - `save(key, text)` checks the text with every check for that file and saves it if all pass.
     It returns `{ ok: true }` (with `unchanged: true` when nothing changed) or
     `{ ok: false, problems }`. A problem's `line` counts from 1.
   - `check(key, text)` runs the quick checks only and returns the problems. It saves nothing and
     never asks a harness, so it is cheap enough to run while the user types.
   - `act(key, action, input)` runs a file's extra action. Workflows offer `rename` (input: the
     new name; returns `{ ok, key, title, path, name }` or `{ ok: false, why }`), `revisions`
     (returns the saved times, newest first) and `revision` (input: one of those times; returns
     that text). The `history` button stands for `revisions` and `revision`.
   - `page(file)` shows an `.html` file from the plugin's folder over the window and returns the
     page: `send(channel, data)`, `on(channel, handler)` (the handler's return value, or the
     promise's, answers the page), `focus()`, `close()` and `onClose(handler)`. Inside the page,
     `window.passePage` has `send(channel, data)`, `invoke(channel, data)` (a promise of the
     plugin's answer) and `on(channel, handler)`. Channels are lowercase letters, digits, colons
     and hyphens. Passe does not build the page; it may load `passe-ui://app/design.css` and
     other files from passe's UI folder, as the composer does.
   - `terminal(command, args, { cwd, title })` runs a program in a terminal over the window,
     such as `nvim`. It returns `onExit(handler)` and `close()`; the terminal closes when the
     program exits. Edit a copy of the file, not `file.path`, then pass its text to `save`, so
     passe checks it before it reaches the real file.

   The starter loads [settings-editor](plugins/settings-editor/index.ts), CodeMirror with vim keys.
   If two editors are active, Activity names both and no file opens.

16. **`panel`**: a tab in the left column. `index.ts` exports `panel = { id, title, serve? }`, and a
   `panel.ts` or `panel.js` beside it exports `mount(element, api)`. Passe gives `mount` the tab's empty
   panel and calls the function it returns, if any, when the tab goes away. Passe strips the types from
   `panel.ts` and loads it in the window as it is, so it is one file whose only imports are
   `import type`. The API (the `PanelApi` type in [`src/plugin-api.ts`](src/plugin-api.ts)) has:
   - `count(n)` for the number on the tab, `hide(hidden)` to take the tab out of view, and `style(css)`
     to add the panel's own CSS;
   - `send(message)`, which resolves to what `serve`'s `receive(message)` returns in passe, and
     `onMessage(handler)` for what `serve`'s `send` posts back;
   - `openUrl(url)` for an http or https link and `focus(pane)` to show a session's pane;
   - `relativeTime(at, now)` takes two timestamps in milliseconds and returns a focusable `element`
     and an `update(now)` function. The element shows the age and reveals the exact local date
     and time on hover or focus.
   - `activity` (`onUpdate`, `onSay`, `take`, `dismiss`, `errorAction`, `act`), `inbox` (`headingOf`, `age`, `onItems`,
     `open`, `openTicket`, `refresh`) and `done` (`onItems`, `open`, `openLink`), the same events and
     actions the default tabs use. Each `on…` returns a function that stops it.

   `serve({ taskHome, send, openUrl, asks })` runs in passe when the tab is chosen and returns
   `{ receive?(message), dispose?() }`. `asks.watch(kind, handler)` calls the handler with
   `{ asks }`, now and after each change, until the function it returns is called.
   `asks` holds every waiting card of that kind, oldest first, each with its `file`, `sessionId`, `data`, the time
   `at` which it was requested and whether it is `hidden` in the queue. `asks.open(kind, file)` takes one card
   out of the queue and brings it on screen.

   Each tab can use `activity.store` to retain items across renderer changes. The plugin
   chooses which updates to put into the store, whether to display `live()` or `recent()`,
   and when to call `dismiss(id)` or `clearCompleted()`. The `activity.stableError(kind, text)`
   helper creates a grouping key for similar errors.

   Tabs appear in plugin load order. To replace Activity, load a different panel with
   ID `activity` in place of `activity-tab`. Passe omits tabs with conflicting IDs and
   reports the plugins involved. To choose and order the tabs, list their IDs in `~/.passe/passe.json`:

   ```json
   { "tabs": ["inbox", "activity"] }
   ```

   A tab left out is not shown. An ID that no plugin provides is named under Activity. The Done tab
   hides itself while no `doneHistory` provider is installed.

**`inboxSource`** supports five optional hooks.

- `issueLink({ taskHome }, text)` returns `{ label, url }` synchronously or `undefined` for unrecognized text.
  Line, Inbox and Composer use the first valid match in plugin order. Use an HTTP or HTTPS URL without credentials.
- `sync(context)` runs periodically in the window and returns whether the list changed. The context includes
  `taskHome`, `openRequests()` and an `inbox` with `list()`, `add(text, timestampMs)`,
  `rewrite(id, text)` and `remove(id)`. The source controls its polling interval.
  When `context.manual` is true, skip the delay and respect the source's enabled setting.
- `priority(context, items)` returns IDs to pin in order. `blocked(context, items)` returns blocked IDs.
- `take(context, text)` runs on an accepted task start from Composer or `passe inbox start`
  and returns whether it removed an item.

Only one plugin may offer an error action, a given CLI subcommand name, a given ask-card kind, a
given command ID, the composer, or the settings editor.
With two, or with a plugin that does not load or offers a malformed export, passe reports the
problem.

Activity shows *Starting* with the action's label, then the worktree, or why the session did not start.

Each failure carries a stable `error` id (such as `tmux-restart` or `worktree-cleanup:<path>`) so an
`activity` plugin can track handled failures across restarts, fold repeat occurrences, and clear or
dismiss its notification.

A message that a session did not show after passe pasted it is not grouped. Its item has
**go to it**, which shows the session's pane, and no action button.

### Panes

The window is a frame: one row of panes with the document in the middle. The document takes the
room the panes leave. Passe draws no pane of its own; plugins fill the row.

A plugin adds a pane by exporting `pane`:

```ts
export const pane = { page: "notes.html" };
```

`page` is an `.html` file in the plugin's folder, or one of passe's own pages under
`passe-ui://app/`. A page in the plugin's folder can call `passe.pane.show(true)` or
`passe.pane.show(false)`. There is no other bridge yet.

Where the pane goes lives in the plugin's `plugin.json`, not in code:

```json
{ "pane": { "side": "right", "order": 20, "width": 200, "shown": true } }
```

- `side`: `left` or `right` of the document.
- `order`: panes on one side sit in this order, lowest at the window's edge. Two panes with the
  same number go in plugin-name order.
- `width`: pixels. `0` leaves the pane out and gives its room to the document.
- `shown` (optional, default `true`): `false` starts the pane hidden. A hidden pane takes no room
  until its page shows it.

A plugin that exports `pane` without a valid `pane` entry is refused, and Activity says why.

The window can be no narrower than the shown panes' widths plus 400 pixels for the document.

The starter places [activity](plugins/activity/README.md) on the left and
[line](plugins/line/README.md) on the right. To list log pages beside Activity while a log
is open, add `passe.use("./plugins/log-shelf")` to `init.ts`.

- **Move or resize a default pane:** write `~/.passe/plugins/<name>/plugin.json` with a `pane` entry.
  For example, `{"pane": {"side": "left", "order": 30, "width": 300}}`
  in `~/.passe/plugins/line/plugin.json` puts the line on the left, after the shelf.
- **Remove one:** set its `width` to `0`.
- **Replace one:** install a plugin with the same name that exports its own `pane`.
- **Add a panel:** install a plugin with any other name that exports `pane`.

A change applies on the next refresh, without a restart.

### Writing a plugin

Every capability's types live in one module, [`src/plugin-api.ts`](src/plugin-api.ts). A plugin
imports them by name:

```ts
import type { PluginAskCard, PluginCli } from "passe/plugin-api";
```

Use `import type`. Node drops the line when it runs the plugin, so nothing has to resolve at run
time. `passe plugin install` writes a `tsconfig.json` that maps `passe/plugin-api` to the copy
shipped with passe, so an editor or `tsc` can check the plugin. It leaves an existing
`tsconfig.json` alone.

`passe plugin check <folder>` loads the folder with passe's own loader, in a temporary task home,
and reports every problem the loader finds. Then it calls each export with sample input and
checks what comes back: the ask card's face and each button, `cli.run(["--help"])`, the Activity
hooks, the line hooks, `usage`, `inboxSource`, `doneHistory`, `palette.rows` and `palette.typing` with sample commands (it lists
`commands` and their keys without running them), and the `worktree-hook.ts`, `launch.ts`,
`harness.ts`, `multiplexer.ts`, `expo.ts`, `machine-provider.ts`, `handoff.ts` and `log.ts` entries. For a `pane` it
reports where the pane goes, or why the loader refuses it: a page that does not exist or a bad
`pane` entry in `plugin.json`. For a `panel` it strips `panel.ts` and fails it if anything but
`import type` is left or `mount` is missing, then sends `serve` a sample message. With a
`settings.schema.json` it checks `plugin.json` against the
schema and then runs `checkSettings` on it, which passe itself does only when you save in the
settings editor. A `settingsEditor` is only checked for its `open` function, because opening a
file would show a page or a terminal. Calls the plugin makes
to passe, such as `startTask`, `ask`, `complete` or `post`, are recorded and printed, and none of
them run. The plugin's own code does run, so a hook that calls another program will call it.
`--data` gives the ask card its `data`. A hook that does not settle within ten seconds fails. The
command exits 0 when every line is ok.

Passe ships a `plugin-authoring` skill to its sessions. It explains the module and the
write, check, install loop.

## tasks — the thread across handoffs

If an archive record cannot be read, Tasks still shows readable logs. Activity names the
affected records and warns that archive status may be incomplete.

`⌘P → tasks` lists every task, one per log, newest written first. Three tabs sit above the
list: **All**, **Archived** and **Bin**. `Tab` and `⇧Tab` move between them, or click one.
Archived holds the tasks with an archived conversation; Bin holds the tasks with a closed one,
newest closed first. The search narrows inside the tab. Type to narrow: every word
has to match the title, the task, the log's text, or the titles and answers of its requests. The
request text loads after the list, so a search can find more a moment after the card opens. `↩`
opens the task's page; `⌃O` opens its log straight from the list. A task named when the card
opens, from a row's **Open ▸ Task**, goes straight to its page.
The selected row previews matching log or request text with the search words highlighted.
Request matches carry a **match in Request** label; when both sources match, log excerpts are
labelled too. Up to three excerpts favour different search words over repeated matches. Clearing
the search restores the log's first prose line.
The task uses the log's existing ID; there is no second document to maintain.
Navigation updates only the selected rows. Each search word can be a substring, including
punctuation. The task worker returns matching log IDs for each word. The window combines
them with title, task and request matches and loads log text only for selected previews.

The task worker keeps a disposable SQLite index in `~/.passe/cache/tasks-v1.sqlite`.
It stores listing metadata, worktree paths, archive associations and, after a search,
lowercase log text. This includes the original request when it serves as the log. Saved
request titles and replies still come from the request plugin. The index contains private
data. Quit Passe before deleting it. Passe rebuilds it from the files and can read them
directly when SQLite is unavailable.

The first listing after startup checks file identities, sizes and timestamps. On macOS,
filesystem notifications mark changed tasks for the next listing. Refresh forces a full
check, as does the first listing after a minute or when watching is unavailable. Changes
made outside Passe can take until that check to appear if a notification is missed.

Task pages share the request listing loaded for that opening of Tasks; closing and reopening Tasks
refreshes it. Session status comes from the latest line scan. Actions still check current state
before running. Passe checks live ownership on each opening.

The open task shows the original request and what you can do now. **Open log** or `⌃O`
opens its log. Each scheduled session shows what it is waiting for. Choose **Wake now** to start
it with its handoff note, model and effort, or **Park it** to cancel its wake and keep the note
without starting a session. Click a button or press `↩` on the selected one.

Below the request, choose **Conversations**, **Artifacts**, **Requests** or **Usage**. Click a
section or use `Tab` and `⇧Tab` to switch. `↑↓` moves between available actions; the footer
says what `↩` will do. Switching sections never starts a session or opens a file.

Conversations are listed newest first, joined by a line where one continued the
next. Open a live conversation from its row. On the other tabs, a compact summary keeps that
action available above the tabs. **Details** shows the model, effort, session ID, worktree and transcript paths.
Moving the selection does not expand or collapse anything. Earlier conversations remain listed when
their pane, archive record or worktree is gone. Transcript paths are references, not a
built-in transcript reader. `↩` on a live conversation goes to it; its PR number opens the
PR. An ended conversation whose transcript is still on disk carries an **open** tag while
nothing is live in its worktree: `↩` on it starts a new session of the same harness, model and
effort from it, with its prepared handoff message if one was written, and the worktree is put
back first if it is gone. When no conversation is live, archived or available to wake, a **Reopen this task** row
under the header does the same from the newest conversation's worktree, asking which model to
start on. `↩` on an archived conversation asks which model to restore it on, and `⌃D` asks whether
to forget it; see *archived — sessions whose tree was taken away*. A closed conversation reads
`in the bin · N days left`, and `↩` and `⌃D` work on it the same way. Requests are listed newest
first: the five newest, then a row that shows the rest.
`↩` reads one in the existing document view. `↑↓` move, and the footer names what `↩` does on the highlighted row.
Escape returns from the task page to the task list, then to the palette.

Passe records membership on launches, handoffs, parking, archiving and restores in
`~/.passe/tasks/<id>/conversations/<agent>/<encoded-session-id>.json`. Records are versioned
and replaced atomically. Conversation identity is harness plus session ID, so a resumed
conversation keeps one record while a fresh handoff adds a predecessor-linked record.
Later handoffs and parking carry the original `request.md` when it is available.
Live process state still comes from the line scan, not these files. Damaged membership
files produce warnings and are not silently overwritten.

Existing live, parked and archived records can provide inferred associations, but passe
does not reconstruct a complete history from worktree names. Relay history is matched by
physical worktree path and recorded conversation dates, with a task-start bound for legacy
rounds. Reassigned worktrees do not contribute new relays to the earlier task. These are
path-and-date associations, not durable relay membership; sessions resumed across several
trees do not record the exact dates of each move. Older history can be incomplete. This is
local history only: no cloud sync, persistent review comments or cross-machine restoration.

## artifacts — every file a task kept

`⌘P → artifacts` lists the files in every task's `artifacts/` folder, newest written first. A
file inside a subfolder is its own row, named with the folder: `screenshots/shot.png`. Type to
narrow: every word has to match the file name, the task, or the task's title, and the words are
lit where they match. `↩` opens the file in the reader; `⌃T` opens its task's page, and `esc` there
comes back to the list.

**Filter by type two ways.** A word that starts with a dot matches only the extension: `.png`
shows PNG files, `.png login` the PNG files with *login* in them, and `.png .jpg` either kind.
`⇥` steps through the types in the list, most common first, and the head shows the one chosen;
`⇧⇥` steps back, and after the last type come all of them again. Both apply together.

**A Markdown file opens as a read-only document**, with the same formatting as a log page.
Choose **Close** to dismiss it. There is no Agree or Send action, and closing neither changes
the file nor sends a reply to the session.

**An `.html` or `.htm` file opens in Google Chrome**, with its styles and scripts, as the page it
was written to be. If Chrome cannot open it, the card says why.

**Any other file gets a read-only page.** Passe makes a Markdown page for it and shows it in its
own reader. An image is shown as an image. Other text is shown in a code block; over
1 MB, only the first 1 MB. A file with a NUL byte in its first 8 KB, and no image extension, gets
a page that says passe cannot show it. On a task's page, a folder is one row, and `↩` on it
opens a page that lists its files. `src/artifacts.ts` holds the listing, the page and the check
that a path is a task's artifact.

## The log a session keeps

```
   ⬤ ⬤ ⬤

   # The session log

   ## What prompted this

   > Each session should get it's own notebook, where it writes everything about
   > the task starting from the very beginning, what promted it, what is the
   > goal, what is status of all subtasks.

   ## The goal

   Every session keeps one log and passe is the way in and out of it.

   ## Where it stands

   | repo | branch | commit                                              |
   | --- | --- | ---                                                    |
   | passe | feat/session-log | bfe68af the log is the …  |

   ← a read-only preview beside the log’s table of contents
```

**One book of pages per task, written by the session, opened by passe.** It holds what
prompted the task in the human's own words, what the goal is, what has been settled and why, and
where every subtask stands. It is not a status line and not a summary written at the end: it is the
document of the work, kept current while the work happens, and it is the only thing a handoff hands
over.

**Passe keeps the folder; the [log plugin](plugins/log/README.md) keeps the convention.** Passe makes
`~/.passe/tasks/<id>/log/`, claims it for the worktree and shows its pages. What a new log starts
with, and what a session is told about it, are the log plugin's settings. Without one, a new log is
an empty folder and the Tasks list shows the task's `request.md` until a page appears. What follows
is the plugin's default.

**`SUMMARY.md` is the table of contents, and it is mdbook's.** `~/.passe/tasks/<id>/log/` holds it
and one file per page:

```
# Logs in pages

- [What prompted this](prompted.md)
- [The goal](goal.md)
  - [Constraints](limits.md)
- [Where it stands](where-it-stands.md)
```

The first heading is the log's title rather than the word *Summary* — legal mdbook, since it
ignores everything before the first list, and it puts the title where the panel and the *tasks*
card can read it. The list decides the order and the titles; one level of indentation nests and
anything deeper is flattened. A page the list does not name is not in the book, and a line naming
a file nobody wrote is dropped. `..`, an absolute path, and anything that is not `.md` are refused.
With no usable summary at all, every `.md` in the directory is a page, sorted by name — a log
half-written is still readable.

**The pages stand in a panel, 230px, between the usage column and the document.** It is up only
while a log is the document on screen, and gone otherwise — the width is the document's the
rest of the time. The page you are reading carries the blue left edge the on-screen row in the line
does. Click another page to read it. The panel follows changes to the summary, so a page
the session adds while you are reading appears without a keypress.

**The log is read-only.** Passe draws the page in its own reader (`ui/reader.html`), with or
without relay. Headings, lists, tables, code blocks, images and links render; diagrams and runnable
shell blocks show as code. A link to a file opens it the way a document's file link does, and a web
link opens in the browser. The reader reads the file each time it opens, so it never keeps a copy.
Opening a page does not create a request in the reply queue.

**Three ways in.** `Log` in a row's right-click menu is any row's. It sits under **Open**,
beside `Task`, on live, parked and scheduled rows alike: reading what a session is doing does not cost you the
document you are already reading. A row whose session has never written one still has the item; it
opens an empty log — the headings and nothing under them — because a menu item that is
sometimes absent is a menu you have to check. A parked row's menu has the same two items. `⌃O` on a
task, in the task list or on its page, opens the log with no session needed at all.

**A blank log is three pages** — *What prompted this*, *The goal*, *Where it stands* — and
the first is what opens. The log plugin's `pages` setting changes them.

**Close returns to the underlying document.** You can also press `Esc`, use `:q`, or press
`⌃O` while the log is visible. None of these actions writes to the file or replies to a
session. Opening another row’s log replaces the preview without answering a waiting relay.

**Every message goes in as one bracketed paste into the session's pane and waits for a receipt.**
`src/send.ts` writes the text to a file and pastes it through the multiplexer: tmux loads it into a
buffer and runs `paste-buffer -p -r -d`, zellij runs `action paste`; then each sends Enter. The
paste is bracketed and keeps its newlines, so a multi-line message arrives as one message. Passe
notes the transcript's size before the send and looks in the new bytes for the message's first
line; Claude writes it at once, even mid-turn, and pi writes it when it takes it, after the tools
it is running finish. So the wait runs while the row is busy or running a tool, and gives up 15
seconds after it is neither. No receipt puts an item under Activity with **go to it**, which shows the
session's pane — unless the session has left the line or is handing off, closing, parking, archiving or
restarting by then, since a message to a session that is going away has nothing left to fix.

**One log per ⌘N task, and it exists before the session does.** `startTask` writes
`accepted.md`, then `startLog(roundId, body)` — so by the time the task hook has resolved the
repo and opened the session, the log is on disk with the human's words already in it under
*What prompted this*, and the file's title is the first line of what was typed. The session's first
turn reads a document about itself rather than composing one.

### One folder per task

Everything a task has lives in `~/.passe/tasks/<id>/`:

| Path | What it holds |
| --- | --- |
| `request.md` | your words from ⌘N |
| `round/` | the expo's files: `meta.json`, `expo.json` (its pid, session and tmux session), `expo.log` (only for `claude -p`), `checkout` (the worktree `passe start` made), `no-room` (where a checkout lacked space), `retried/` (the files of a failed attempt), `worktree`, `session`, the workflow state. `round/accepted.md` links to `../request.md` |
| `log/` | the pages, and any folders an agent made beside them |
| `artifacts/` | files made during the task that the log points to or a later session needs, and that nothing else keeps: screenshots, logs, reports, design outputs |
| `conversations/` | which conversations belonged to the task |
| `workflow/` | the phase completion files |

Not artifacts: pages, code in the repository, relay rounds, transcripts and passe's own
records. Every handoff prompt names the artifacts folder. The task's **Artifacts** section shows the three newest
artifacts, and `↩` opens a file in the reader, as `⌘P → artifacts` does. For longer lists, **Show all N artifacts** expands the
rest; **Show fewer artifacts** collapses them again. Click the control or select it with `↑↓` and
press `↩`. Selection stays on the control, so `↓` reaches the first older artifact after expanding
and `Tab` switches to the next section. Hidden files are skipped by keyboard navigation.

The first start of a build with this layout moves `~/.passe/rounds/<id>/` and
`~/.passe/logs/<id>/` into it, once, and leaves a link at each old path, so a session that
was told an old path keeps working. `.sessions` and `.workflow` inside a moved log become
links to `conversations/` and `workflow/`. The move skips anything already in place.

### Where the file is, and how it survives a move

- **`~/.passe/tasks/<id>/log/`.** `<id>` is the ⌘N round id when the task came from the
  composer, and `about.slug(task)` when it did not — a session that was started some other way still gets
  one, keyed on its worktree. `passe --log` prints the directory; `logId()` answers for
  the directory and for any page inside it.
- **`~/.passe/at/<slug(worktree)>` holds the id that worktree is on.** That pointer is the
  whole of how a log survives a session moving trees: the log does not move, the new tree
  claims it. It is a file per worktree holding one id, so two trees can point at the same log
  and neither has to know about the other.
- **`roundFor(task)` matches on `realpath`.** It scans `~/.passe/tasks/*/round/worktree` — the task hook
  already writes that file — newest first, and compares physically, because a
  tree reached through a symlink is spelled two ways in files written at different times. A round
  whose log was never written is not a match. `about.ts`'s `physical()` solves the same problem.
- **`passe --log` prints the path**, making one if the tree has none, and is what an agent
  runs — every time, rather than remembering the answer. **`passe --log <path>`** claims that
  log for the tree the command was run in and prints it: one command, run once, is how a
  session that landed in a fresh worktree gets back on its own log. A path that is not
  `~/.passe/tasks/<id>/log/` is refused with exit 2 rather than claimed.

`pnpm test` covers all of that with no window: `src/log.test.ts` is 22 checks in a private tree
— `open()` twice is the same path, a hand-saved log survives being opened again, a claim
carries the log to a second worktree, `start()` puts the prompt in and titles the file from its
first line, and `roundFor` matches through the symlink and refuses a round with nothing written.

### What was there before

`⌘P` opened a card — a floating window in the middle of passe's, carrying one paragraph an agent
had written about what its session was about, out of `~/.passe/about/<task>.md`. The card is gone
and so is the file: `--about`, the ⌘P card, `~/.passe/about/`, and relay's own `--about` flag and the
line it printed about it. The card answered
one question about a session, the log answers all of them, and two documents to keep current is
one too many.

**What replaced it is the usage column.** A fixed 240px pane now runs down the left of the window,
with the native traffic lights over its top. The relay document moves to the middle and starts at the
top; passe does not inject or remove anything from relay's page. The line keeps its 380px on the
right, the minimum window width is 1,000px, and usage facts are never hidden to make a narrow window
fit. New-task, task-list, and command-palette overlays still cover the whole
window. `--capture` keeps the established `-band.png` name for a capture of the full-height usage
pane.

## Usage does not stop sessions

Install `passe plugin install axkirillov/passe-plugins usage` to show Claude, Codex and Gemini in Limits and in `passe --usage`. Removing the plugin stops its polling, including Gemini transcript reads, and hides Limits. The Activity, Inbox and Done tabs and the per-task token reports do not depend on it.

Choose the sources in `~/.passe/plugins/usage/plugin.json`. For example, `{"providers":["claude","gemini"]}` turns off Codex, including cached results and credential lookups. The default enables all three; `[]` enables none.

Passe has no manual pause/resume controls and does not stop sessions when a provider reaches its
usage limit. Usage remains visible; each agent handles its provider's limit. Parking, scheduling,
handoffs, and relay waits are unchanged.

The ordinary Codex response calls its windows primary and secondary, but their durations are part of
the response. Passe uses those durations when it labels them: a weekly primary is `week`, never
`5h`. Polling follows whichever returned window is primary.

### Where the numbers and credentials come from

Claude usage comes from `https://api.anthropic.com/api/oauth/usage`. Codex subscription allowance
comes from `https://chatgpt.com/backend-api/wham/usage`, the endpoint used by OpenAI's official
open-source Codex client. Pi's local conversation token and price estimates are not subscription
allowance and never enter this pane.

The plugin asks pi to refresh and print the Codex bearer through
`pi auth print-bearer-token --provider openai-codex --min-expiry 10m`. Pi owns credential locking,
refresh-token rotation, and persistence. The plugin keeps the bearer and decoded ChatGPT account id in
memory only for the request: neither is written, cached, logged, relayed, or put in argv. A pi install
with no Codex OAuth credential simply has no Codex section.

### How often it asks

Claude and Codex have separate loops and miss counters. Each asks every five minutes normally, every
minute while its primary window is from 90 through 99%, and every five minutes again at 100%. Misses
back off through five, ten, and twenty minutes. With no numbers standing, retries instead take one,
two, and four minutes and settle at five.

One provider cannot erase the other. Failed refreshes keep standing values. Claude admits their age
after its settled 30-minute threshold and drops its local full-time projection then. Codex admits its
age after 15 minutes, matching the official client, and drops each stale quota window once that
window's provider-reported reset has passed.

The plugin stores `{ claude, codex, gemini }` in `~/.relay/usage.json`, with an independent timestamp on each provider. Gemini totals direct Google costs in local pi transcripts and caches parsed totals in `~/.passe/gemini-usage-cache.json`.
Readers still accept the earlier Claude-only shape. `bin/passe --usage` reuses each value for ten
minutes and calls only for a provider whose shared value is missing or old, so one cached provider
does not hide a missing one and a line of agents does not duplicate both calls.

## The sessions a reboot took

The group comes from passe's own session records (see "The session record"): every `lost` record,
Claude or pi, whose task has no running session and that you have not dismissed. A record becomes
`lost` when its process is gone and passe did not see it leave: a reboot, a crash, a `kill -9`.

A hold is a stopped process, so a reboot ends it: restart the Mac and the line is
gone. What is *not* gone is everything that mattered — and the pane says so.

```
▎proj-101-reconcile (billing)                                   7h
 the machine went down
 > Now the four gates.
 bring it back   forget
```

They collect in a fifth group at the foot of the pane, below everything that is actually
running, greyed because nothing in it is doing anything.

`bring it back` uses passe's `open <worktree> --agent <agent> --resume <sessionId>` lifecycle: the same
operation that opens any session here, so a restored one is indistinguishable from one opened by
hand. `forget` marks passe's records of that conversation `dismissed`, so the offer goes. A restore
that fails writes the reason into the record as `restoreProblem`, and the row shows it.

When passe starts, it brings back by itself each session whose record became `lost` with the reason
"the machine went down" after this passe process started, once.

A reboot destroys less than it looks: the conversation is on disk (the agent writes the transcript
as it goes), the worktree is a directory with its uncommitted changes intact, and the tmux window is
one command to rebuild. The only thing actually lost is *the list* — which worktrees, and which
conversation in each — and the records keep it. A session that started and died while passe was not
running has no record, so it is not offered.

The rows are not clickable as a whole, unlike live ones. A click on a live row moves
the eye to a pane that exists; a click here builds a tmux session and starts an agent,
and a stray one across fourteen rows is a lot of machine nobody asked for.

## Restarting the tmux server

The [tmux plugin](plugins/tmux/README.md) adds **Task ▸ Restart tmux Server…**. It moves
agents in tmux panes onto a new server, for example after a
tmux upgrade, and keeps each conversation. A dialog asks first, and says how many agent sessions it
will reopen.

1. Every session with a tmux pane goes under *was open* first: its record becomes `lost` with the
   reason "the tmux server was restarted", so a crash halfway loses nothing. A session that comes
   back moves to `starting`, and its first report makes it `live`.
2. Every session receives `SIGCONT`, so even an externally stopped process can exit.
3. `tmux kill-server`. Nothing waits for a turn to end: with ten sessions working, that moment
   may never come. A session still running after ten seconds gets `SIGKILL`. Passe reopens
   nothing until every old process is gone and the old server's process has exited, so a
   conversation never has two writers. A new server that something else starts meanwhile, such as
   a terminal whose shell runs `tmux new-session` when its client loses the server, is not waited
   for.
4. Each session is brought back the way *bring it back* does it: same worktree, same
   conversation, same model and effort. If no new server is up yet, the first one starts it with
   `taskpolicy -a`.
   Each one gets this message, because resuming alone does not start a turn:

   > Passe restarted the tmux server. Every command that was running, in the foreground or in
   > the background, was stopped, and a turn that was in progress was cut off. Start again
   > whatever you still need, then carry on.

Sessions that are not agents, such as a plain shell, are not reopened. Open relay windows close
with their pane; the message makes the session open them again. Any session that does not come
back stays under *was open* with the reason, and Activity lists it. `plugins/tmux/restart.ts` holds
the stop; `src/tmux-restart.proof.ts` runs it against a separate tmux server.

## archived — sessions whose tree was taken away

Parking ends a session and leaves everything else where it was. Archiving is the ending that also
takes the worktree: the branch, the commit and the uncommitted work are written down, the directory
goes, and `⏎` on its row on the task's page builds all of it back.

**An archived session is a conversation on its task's page.** `⌘P → tasks`, pick the task, and the
archived conversation is listed with the others, marked as archived. `~/.passe/archived/<key>.json`
is one archived session and `<key>.md` is the note it left; `src/archived.ts` reads them. There is
no scan behind this and nothing on the two-second tick.

### Archiving a parked session

A row in Parked, Scheduled or Waiting has **Archive it** in its menu, above Forget. The session has
already stopped and written its note, so nothing is asked and nothing waits: passe captures the git
state, removes the worktree and the branch, and keeps the parking note as the archived note, all on the
click. A session that was parked without a note is archived with none. The row leaves the line and
the session is on its task's page.

If the checkout contains a submodule, an embedded repository, or ignored files outside the Git snapshot, Passe keeps the complete directory
under its locked Git worktree registration instead of rebuilding it from a stash. The original path
is free; the branch stays reserved. Restore puts the same directory back, with both indexes, local
commits and untracked files intact. If the path has been taken, restore refuses. Forget and bin
expiry send the saved checkout and its registration to the Trash. On another machine, where the
macOS Trash cannot take them, they are deleted permanently.

**A saved directory expires after 14 days.** Passe checks when it starts and once an hour after. It
removes the directory in the same way as Forget, but keeps the session, its note, its branch and its
commit, pushed or not. Restore then builds a fresh tree at that commit. Files that Git ignores, such as
installed dependencies and local keys, are gone. A directory with uncommitted files, submodules or
an unfinished merge or rebase never expires. Set `archivedCheckoutDays` in `~/.passe/passe.json` to
change the number of days, or to `0` to keep every directory.

**A failure leaves the parked row as it was.** A live archive drops its request when a step refuses,
because the session still has its pane. A parked session has nothing but its parked record, so here
the record stays, the worktree stays when it was not removed, any refs already pinned are let go,
and the reason shows in the menu's notice. `archiveParked` in `src/archive.ts` runs the same second
half as a settled live archive, without the close and without ending the task history again, since
parking already ended it.

### ⏎ — pick a harness, and it comes back

`⏎` does not restore on the keypress. It opens a panel under the row that asks which harness to
bring it back on — every model and every effort, the same list the parked row's menu offers, `↑↓`
and `⏎`. Restoring starts a **new** session from the log and the note, exactly as a parked
session comes back, so the harness is a fresh decision rather than something inherited from a
conversation that ended.

The panel says what the restore will do before it does it: the worktree is rebuilt and the branch
is cut again at the archived commit (or, when there was no branch, the tree comes back detached),
and the uncommitted work is applied on top when there was any.

What happens then, in order:

1. Refuse if the old path is occupied again, or the main checkout has gone, or the archived commit
   is no longer in the repository. Nothing is half-done on a refusal; the card stays open and the
   reason is under the field.
2. `git worktree add -b <branch>` at the saved commit, because archiving took the branch with the
   tree and the name is free again. If the name has been taken in the meantime the restore
   **refuses**, unless whoever took it happens to be standing on the archived commit, in which case
   that branch is used as it stands. With no branch to recreate the tree comes back detached. The
   note the restore prints says which of the three you got.
3. `git stash apply` the saved stash.
4. Call the plugins' `worktreeReady` hooks with `how: "restored"`.
5. Start the chosen agent with the log, the original task and the note — **even when the apply
   did not fully go on**. Unfinished business is work for the session that is being restored, not a
   reason to refuse to restore it.

**A clean restore drops the record; an unclean one keeps it.** When the stash applied cleanly, or
there was no stash, the record and the note are deleted and the two refs are unpinned. When any of
it did not go on, the record stays in this list and the stash ref stays pinned, and the message the
new session is started with names the ref and the `git stash apply` that replays it. Nothing is
thrown away while it is still the only copy.

Because the branch is recreated at exactly the commit the stash was cut from, the tracked half of a
stash always goes on. The half that can still refuse is the untracked one: a file the rebuilt tree
already has — a `CLAUDE.md` copied in by the re-linking in step 3, say — stops git restoring the
untracked files, and the restore is one of these unclean ones.

**What was staged comes back unstaged.** `git stash apply` runs without `--index`, so the tree is
restored and the index is not. That is git's own behaviour and no content is lost, but it is worth
knowing before you go looking for your staging.

### ⌃D — forget it

`⌃D` opens a confirm under the row, and `⌃D` again takes it; `↩` cancels it. It says what it costs, for that
row: the session cannot be restored after this, its commit — and its stash, when there is one —
stop being held so git can collect them, and the branch name, which went when the session was
archived, is never coming back. Forgetting removes the record and the note, and nothing else. `esc`
backs out of either panel before it leaves the page.

### Interrupted archives

Passe reserves the archive key before pinning Git refs and writes the note, request and restore
data to `archived/<key>.pending` before removing the worktree. It checks the branch, commit,
index, working files and untracked files again after shutdown. If those checks fail or detect
a change, the checkout stays in place. On restart Passe can publish an interrupted archive
from the pending file without recapturing a missing tree.

### Nothing touches the shared stash stack

The uncommitted work is not `git stash push`. Other worktrees and other sessions share that stack
and pop off it, so an archived session's changes sitting on it would be one stray `git stash pop`
from gone. `src/archive-git.ts` builds the stash commit by hand with `write-tree` and `commit-tree`,
in git's own three-parent shape — working tree, index, untracked — which is exactly what `git stash
apply` knows how to read:

| object | how |
| --- | --- |
| `i_commit` | `write-tree` on the real index, committed on `HEAD` |
| `w_tree` | a copy of the index in a temp file, `add -u`, `write-tree` |
| `u_commit` | an empty temp index, `add -f` every untracked file, `write-tree` |
| the stash | `commit-tree w_tree -p HEAD -p i_commit -p u_commit` |

So it is a stash `git stash apply` accepts and `git stash list` never sees. Two refs hold it and the
commit against garbage collection — `refs/passe/archived/<key>/head` and
`refs/passe/archived/<key>/stash` — and both go when the session is restored cleanly or
forgotten. `src/archive-git.test.ts` proves the untouched stack against a real repository: after a
capture, `git stash list` in the main checkout is empty and `refs/stash` does not exist.

**A failed capture cancels the archive.** If anything in that sequence refuses, the request is
dropped and the session keeps its pane and its tree. The same holds one step later: a session that
wrote its note but would not close, or closed but whose worktree would not go, unpins what was
already written and says so. An archive either happens completely or leaves no trace.

**The branch goes too.** Normal teardown deletes a branch only when its landing is proven, by git
history or by a merged pull request at exactly the tree's commit, and pushes the deletion
to `origin`; an archived branch is usually neither merged nor ours to delete on
the remote. So `removeTree` takes a fourth argument, `leaveBranch`, which archiving sets to keep
teardown's hands off, and `src/archive-git.ts` then deletes the branch itself with a local
`branch -D`. Nothing is lost by that: `refs/passe/archived/<key>/head` holds the commit, so a
restore cuts the name again at exactly the commit it was archived at — which is the whole point.
The alternative, keeping the branch, means somebody can move it on while the session is away, and
then the saved work comes back onto a tree it was never cut from.

## ↩ — the round drawn where the document is

`↩` on a relay on a task's page does not draw the round in the page. It hands it to relay — `relay --read <round>`,
which is passe's own flag over there and exists for this one gesture — and passe
puts the URL relay prints on its first line into a view of its own over the document
column:

```
┌──────────────────────────────────────────────┬───────────────────────────────┐
│ ⬤⬤⬤                                          │ passe              10:26 │
├──────────────────────────────────────────────┼───────────────────────────────┤
│  # Reading a past relay                      │ [working 4 ▾]                 │
│                                              │                               │
│  Three other things are. Each has a default; │ NEEDS YOU 3                   │
│  leave a line alone and that is what I build │▎price-cache        admin-…    │
│                                              │ relay · cache-report — on     │
│  ## 1. Where it opens from                   │ screen                   1m   │
│                                              │                               │
│  → both, cmd+R should let us search both     │▎proj-102-metrics     billing  │
│    current task and all tasks, default all   │ relay · metrics-go       3m   │
│                                              │ Window's open. Waiting.       │
├──────────────────────────────────────────────┤                               │
│ NORMAL  unchanged  ⌃J run   esc or :q close  │ IDLE 2                        │
└──────────────────────────────────────────────┴───────────────────────────────┘
```

The round as it looked the day it arrived: rendered markdown, your own lines lit against
what the agent sent, shell blocks runnable, vim visual mode so a line can be yanked out of
a document from three weeks ago, and nothing editable.

> full document, with comments but it is not editable, visual mode works though so that I
> can copy text
>
> — the user, 2026-09-02

It is relay's own page, the same one the live document's pane holds. The lit lines are
`accepted.md` against `sent.md`, which is the diff you were looking at while you typed
them; a round you never answered shows the question with nothing lit at all. The footer
has no accept keys and no button on it, and `/accept` refuses on the server as well — a
round was answered once and once was enough.

**The line underneath is untouched.**

> The line underneath is untouched. Nothing waiting is dismissed and nothing is answered —
> reading an old document does not cost you the new one.
>
> — the user's plan, accepted unchanged, 2026-09-02

The read stands *over* the document column rather than being loaded into it, so the pane
still holds the live document, still counts as the one on screen, so
the two-second scan and the note written on the way out all still name that one. `esc` or
`:q` takes the read away and what was underneath is where it was, keys and all.

**A command in a past document runs in the tree that round came from.** relay chdirs
there before it serves, which is where the run blocks look —
and where the tree has been torn down since, the block says which one is missing
rather than running somewhere else. What it
writes goes to a scratch directory of the read's own and never into the round: what is on
disk there is what you accepted that day, `run-1.log` and all.

`esc` is passe's key here rather than the page's, and claiming it costs the read vim's
own `esc`: inside a round you cannot leave visual mode with it. Nothing about copying a
line is lost — `v` toggles the mode back off and a yank needs no `esc` — and it is the one
key in a read that does not do what it does in relay.

**A read that could not happen says so on the task page**, with the page still up: `$RELAY_BIN` set to something unrunnable, a relay that would not
start, a wait that ran out, and relay's own refusal — `20260831-090000-broken kept no
document — nothing to read`.

## Moving a session between Claude and pi

Choose a model from **Switch to** by family and version. The model's catalog entry determines its harness; you don't need to select Claude or pi first. Picking another model under either
harness uses the handoff path. Picking another effort on the row's current model restarts the
same conversation. A handoff opens a fresh pane for the selected configuration in the worktree's
tmux session.

The selected move stays checked while pending, including while a relay holds it.
Picking the same model and effort again cancels it; picking another pair replaces it.

### Changing a model needs a handoff

A resumed conversation belongs to the model that wrote it. Resuming it under another
model hands Fable the thinking Opus did, in Opus's voice, as if it were its own. So a
Claude row that picks another Claude model hands off like any other configuration
change: the outgoing session writes its note, and the successor starts fresh on the new
model with the log, the task and the transcript list.

Effort is not a model. Opus at High going to Opus at Max is the same model reading its
own conversation, so that pick stays a restart. The Claude restart carries the level alone —
`claude --resume <id> --effort max` — because `claude --resume` comes back on the model the
transcript was written by, not on the one `settings.json` names. Pi follows the same rule with
`pi --session <transcript> --thinking max`. Neither restart carries a model
flag, so it cannot turn an effort change into a model change.

`rowmenu.ts` decides which of the two an item is by the model it names:

| Row is on | You pick | Act | What happens |
| --- | --- | --- | --- |
| Opus 5.5, High | Opus 5.5 ▸ Max | `pick:opus:max` | restart at Max, same conversation |
| Opus 5.5, High | Fable 5.2 ▸ High | `move:fable:high` | handoff to Fable |
| Astra, Medium | Astra ▸ High | `pick:astra:high` | restart at High, same conversation |
| Astra, Medium | 6.2 Sol ▸ High | `move:sol:high` | handoff to Sol |
| anything, model unreadable | either ▸ High | `move:…` | handoff |

The last row is the conservative reading: `session.model` comes from the newest assistant
entry in the transcript, so a session that has not answered yet has none. Passe cannot
prove the pick is the model the row is already on, so it treats it as a model change.

**A move and a restart clear each other, because the picker is one control.** Writing down a
handoff drops any effort restart waiting on a relay; picking an effort drops any pending
handoff. Without that a row could restart itself into a new effort while a handoff to
another model was still waiting for its note.

A restart is one level, `Restart`, not a pair. `restartFor` reads a `pick:` leaf
and answers with that level alone, and only when the leaf names a model in `src/models.ts`
that offers it. When the current row is supplied, the leaf must still match its harness and
model; a stale menu pick resolves to nothing. Thus `pick:sonnet:high`, `pick:fable:low` and
anything else a renderer invents resolve to nothing.

### An effort change restarts at once

Picking an effort sends the resume line into the row's pane at that moment, whatever the
session is doing. A command running in the foreground or in the background is stopped, and a
reply being written is lost and written again.

- **Nothing running.** The session restarts with no message.
- **Something cut off.** The restart also passes this as the first prompt:

  > Passe restarted this session to change its effort. Every command that was running, in
  > the foreground or in the background, was stopped. Start again whatever you still need, then
  > carry on.

  The Claude command line becomes `claude --resume <id> --effort max "…"`. Passe sends
  the message when the status is not `idle`, when the restart waited on a relay, or when a pi
  process has a child process. A pi turn's transcript status can be `idle` even while a background
  command runs; passe uses the child process to show it as Working and to warn on restart.
- **A relay open.** The pick waits, and the row reads `· restarting at Max once you answer`.
  One second after passe first sees the relay gone, the restart fires, always with the
  message, because the session is already working on the answer. In that second the row reads
  `· restarting at Max`. The second is there because a Claude session stopped within a few
  milliseconds of its relay ending records the relay as stopped, not completed, and may open
  the same window again.

`cutOff`, `keep` and `due` in `src/restarts.ts` hold these rules.

A session-host run cannot be started again in place. Passe stops it and resumes the conversation
in a new run in the same worktree, which also takes over the session's workflow phase. If its
terminal window is open, the new run's window replaces it. Passe refuses the restart, and stops
nothing, while another session runs in the worktree. `src/hosted-restart.ts` holds this.

### With Chrome

Every Claude model under **Switch to** has a twin, **Opus 5.5 with Chrome** beside **Opus 5.5**,
with the same efforts. On a pane-less row the twins are not offered. On the model the row already
runs, an effort under the twin resumes the same conversation with
`claude --resume <id> --effort <effort> --chrome`. Like an effort restart, it waits for an open
relay and warns the resumed session if work was interrupted; picking
it again while it waits cancels it. On another model, including a move from a pi row, the
twin is a move like any other, and the new session starts with `--chrome`. On a workflow row
that move holds for the rest of the workflow, Chrome included, like any other move.

**The move asks the outgoing session for its handoff message first.** Picking the item
writes the move down rather than taking it: passe keeps the pick as the `move` step of the
session's record, so it survives a takeover. On the next sweep passe pastes the same
request the context handoff sends — bring the log up to date, write a short message to a markdown
file, then run `passe handoff --message <file.md>` — into the running session, and the row reads
`handing off to Astra medium` (or the selected model and effort) until it runs. It is asked once, not repeated, and only
into a session that can take it: a restarting, relay-held or prompt-blocked row is
left alone until it is free. `passe handoff` reads the pick from the record and moves the session onto it, so the message that travels is one the outgoing session wrote itself.
A session that never runs it is never moved; picking the item again cancels the move and
the row goes back to what it was doing. A relay still holds the move ahead of the request,
and that row keeps reading `· moving to Astra medium once you answer` (or the selected pair).

A move's first prompt tells the new agent where the task log is, and to read it and keep it
current. The prompt also points to a JSON list of
transcript paths, oldest to newest, under `~/.passe/handoff-context/`; it does not inline the paths
or instruct the agent to read them. The agent decides whether it needs that history. The prompt
adds no worktree/setup instructions or instruction to start immediately. Each handoff writes
its own snapshot.
Passe recovers the chain from the outgoing session’s first user turn, following the previous
list pointer or reading a legacy inline list, then appends the outgoing transcript. An unreadable
list stops the handoff rather than discarding history. The transcripts remain where their
harnesses wrote them; nothing is imported or converted.

`passe handoff --message <file.md>` copies the file's text to
`~/.passe/continuations/<agent>/<sessionId>/message.md`, outside the log, and passe appends it to
the successor's prompt. The path belongs to that harness and session ID; a later session cannot
inherit an older session's message. Resuming the same conversation retains ownership. No YAML
front matter is needed. A missing or blank file is refused; the message is required.
Log pages are not read for the message. The previous assistant turn, including
its tool calls, is not included.

Passe passes the message as the agent's first prompt, and verifies that
the successor recorded that prompt before closing the source pane.

### Background jobs and unanswered relays

The [waiting plugin](plugins/waiting/README.md#background-jobs-and-unanswered-relays)
asks sessions on long background jobs to schedule themselves. It can also park a session
while leaving its relay open. Answering the relay starts a new session with your edits.
Closing it without answering leaves the session parked.

### Asking whether an idle task is done

Every session that is not on a workflow is told in its first prompt to write why the task is done
into a markdown file and run `passe task done --message <file.md>` in the background once it is finished.

A session should not sit idle with its task half done. The optional
[idle-check](plugins/idle-check/README.md) plugin asks it. Install it with
`passe plugin install axkirillov/passe/plugins/idle-check`. Then, when a row started by passe has
been **Idle** for 20 seconds, passe pastes this in, once for the life of the session:

> You are idle, and a session should not be idle until its task is finished. If it is finished,
> write why into a markdown file and run passe task done --message <file.md> in the background, as you would run
> relay. If it is not finished, carry on. If you need the user, ask through relay.

A row in the middle of a workflow phase gets a nudge of its own: finish the phase and run
`passe phase done --message <file.md>`, or carry on, or ask through relay. A row whose workflow has
completed gets the nudge above. The wait and both messages are settings in
`~/.passe/plugins/idle-check/plugin.json`. `passe plugin remove idle-check` turns the check off.
Without the plugin, an expo whose Done card closed without confirmation is still reminded after
20 seconds, because that reminder belongs to the expo.

A row waiting on its relay window is not nudged, and the window
does not earn it another nudge. Sessions passe did not start (origin `found`, or not yet recorded),
rows whose workflow is routing, advancing, blocked or parked, and rows being parked, scheduled,
archived, restarted, moved or handed off, are not nudged.

`passe task done --message <file.md>` writes the file's text to `~/.passe/done-asks/` and opens
a Passe card. The command waits for the user's answer. **Done** accepts the card and closes
the session's other Relay documents without a reply, because they end with the session.

When that document is on screen, it sits in a popup, so it does not pass for any other relay: a
card in the middle of the window, like the wake card, with a frame round it, a header that asks *Task done?*,
and large buttons under it. The card is at most 760 px wide and only as tall as the text, up to
80 % of the window's height. The rest of the window, side panels too, is dimmed, and nothing
behind the popup can be clicked. Passe highlights the session's row and uses Relay's document
page inside the card, including the footer, rendered Markdown, images, Mermaid diagrams and
shell blocks. Passe bundles the page and its local server, so cards work without the Relay
executable. Sending edits from the footer returns the reply to the session. Use **Done** to
confirm that the task is finished.

Editable cards, including **Merge** and **Done**, open in Vim normal mode with the editor
focused. Press `i` to type, `esc` to return to normal mode or `v` to select text. The mode
appears below the text. To type directly, set `"cardKeymap": "standard"` in
`~/.passe/passe.json` under **Task ▸ Settings…**. The next card uses that setting.
Card buttons and their shortcuts work in either mode.

Whether the document is a done ask is read from the shown document itself, so a second done ask
queued behind the first keeps its card.

The card offers two buttons: **Done** (`⌘D`) and **Not yet** (`⌘Y`). The [done-card](plugins/done-card/README.md)
plugin draws it, and these letters come from its `plugin.json`. `⌘N` opens New Task over
the card, as it does everywhere else, and the card is back when New Task closes.

- **Done** ends the workflow and archives or closes the session according to the workflow’s history setting. It acts on the line already on screen and does not wait for a fresh status read, so the card goes at once.
- During a session move, the card keeps its text and shows **Move in progress**. `⌘D` does nothing until Passe confirms the replacement session. The card then offers **End task** on that session; the move itself does not end the task.
- **Not yet** (`⌘Y`) sends the session the diff of your edits. Without edits, the session gets
  `the user replied with "not yet"`.

Other ask cards (such as pull-request merge cards) are provided by plugins exporting `cli` and
`askCard`; see *Plugins* above.

### Handing off when the context is full

Passe reads context use from both transcript formats. With a handoff plugin installed, at 150,000
tokens it pastes the plugin's handoff request directly into the running Claude or pi session by
pasting into its pane. The default request is:

> Stop the session and hand it over. Bring your log up to date. Write a short message for the
> next session to a markdown file: where you stopped and what comes next. Then run
> `passe handoff --message <file.md>` as your last action, and do nothing after it.

"Bring your log up to date." is the log plugin's `beforeLeaving` sentence. Without a handoff
plugin there is no reminder.

The request repeats at 160k, 170k, and each further 10k until the session hands over, but only
once the session has ended a turn since the last reminder. A session still working on the
request is not asked again. If a scan crosses several thresholds, passe sends one reminder at the
latest crossed threshold rather than a burst. Successful reminder thresholds persist in `reminded-at` beside the session's
`message.md`, surviving takeover and compaction. Pi extensions and Claude main-session hooks send
no context warnings. Claude's separate subagent stop/report behavior is unchanged.

There is no unconditional context cutoff, and passe does not watch for a file. **The session
decides when it is ready, and runs the command.** `passe handoff --message <file.md>` finds the
session it runs in, saves the message, starts a fresh session, verifies its prompt, and closes the
old pane. Relay-held, starting, and prompt-blocked sessions are not asked until released.

The fresh session uses the same harness. A session is moved to the other harness only when you
pick a model from the row menu — see *Moving a session between Claude and pi*.

Both same-harness and cross-harness handoffs use the shared lifecycle, carrying the same
log and transcript chain. The old pane is closed only after the successor is ready.

**A handoff inherits the model and effort.** The successor is launched on what the
outgoing row was running, and the only session that does not inherit is the one ⌘N
starts, which follows the card instead. Passe puts them on the command line of the agent
it starts. The outgoing session writes nothing into a Vim line.

`flagsCarried` in `src/lifecycle.ts` is the one place that decides, and it reads the
outgoing row rather than remembering what was last sent, so a pi session moved onto
Astra with `/model` hands Astra on too. What it builds is not the same on both sides:

| | Claude | pi |
| --- | --- | --- |
| model | `--model claude-opus-5-5[1m]` | `--model openai-codex/gpt-6.2-astra` |
| effort | `--effort high` | `--thinking high` |
| levels it accepts | low, medium, high, xhigh, max | off, minimal, low, medium, high, xhigh, max |

The provider is half of a pi model spec, so `tailOf` carries it beside the id as its
own field rather than folding the two into one string — `say.ts`'s `rig()` prints the
model as it finds it, and a row would start reading `openai-codex/gpt-6.2-astra`. A pi
row whose transcript names no provider goes as a bare pattern, which `pi --model`
takes.

**The model does not cross harnesses and the level does.** There is no Claude Astra
and no pi Opus, so a cross-harness handoff carries no model — which is what keeps
the harness switch meaning what it says. The five levels Claude accepts are all
pi levels too, so the level crosses when it is one of them and is dropped when it is
`off` or `minimal`, rather than being sent to a harness that would refuse it.

A launch flag rather than a line typed into the fresh session: pi's `/model` and
`/effort` save the pick as the default for every session started afterwards, while a
flag dies with its process.

The old process is stopped while its transcript stays where it is. A held process is continued
before its pane goes, so it can act on the close. Moving away from Claude also removes its live-session record;
pi has no such record to remove. A row whose transcript or tmux pane
has gone refuses the move without stopping anything.

**The transcript paths are not found the same way.** A Claude transcript is derived —
`transcriptFile(sessionId, cwd)` is a string join. A pi transcript is not: `piTranscript`
walks `~/.pi/agent/sessions` and its one level of subdirectories, reading each file's first
line for a `{"type":"session","id":…}` header, and returns the file whose id matches the row.
A pi row still starting carries the synthetic id `pi:<pid>` and matches no header, so it
refuses the move rather than handing Claude a dead path.

## Changing a pi model or effort

With `switchTo` set in the row-actions plugin's settings, choose **Switch to ▸ GPT** for **Astra** or **6.2 Sol** in the default family configuration. Each offers the efforts in the catalog. The model and current effort ticks come from the transcript,
so changes made inside pi also appear in passe.

Picking another effort under the current model restarts the row the way a Claude row restarts:
at once, or one second after you answer its open relay. Passe resolves the conversation id to
its pi transcript and starts pi again in the pane as:

```
pi --session /path/to/session.jsonl --thinking max
```

That reopens the transcript, so the conversation stays with
the model that wrote it. A pi row whose transcript cannot be found refuses the restart rather
than opening a different conversation. Picking the same pending effort again cancels it.

Picking **Astra** while the row is on **6.2 Sol**, or the reverse, is a real model change and
uses the normal handoff path. A row whose model is not yet readable is treated conservatively
the same way. A row whose pane has gone refuses without sending, and a held row must be resumed
first.

## Closing a session, and the bin

**Close** is an item on the row menu. What it does depends on where the
session runs:

- **The main checkout.** `killSession` on the row's pane, and then the Claude live-session record
  goes, so the row leaves the pane rather than settling into *was open*. No branch is touched and
  no git check has to pass first. A pi row keeps no such record, so for pi it is the
  `kill-session` alone. The foot of the pane reads `Closed <name>.`
- **A worktree.** It runs Archive: the session is told it is being put in the bin, brings its
  log up to date, writes its handoff note and runs `passe archive --message <file.md>`, and the
  row reads *writing its handoff, then it goes to the bin*. Like Archive, it is refused while the
  session has no pane or an unanswered relay, and it is not offered while the session is already
  parking, archiving or closing — the menu reads *Closing — waiting for its note.* while it
  writes. Once the session has run `passe archive`, passe saves the branch, the commit and the
  uncommitted files, kills the session, removes the worktree, deletes the branch locally, and
  puts the session and its note in the bin. Nothing happens on `origin`. The foot of the pane
  reads `Closed <name> — in the bin for 7 days.`

`src/teardown.ts` decides which: a tree whose git directory is not its common directory is a
worktree.

If the session will not close, nothing is removed, the refs the save pinned are let go, and the
request stands so it can settle later — as with Archive.

**The bin is the archive store with a flag.** A closed worktree is a record in
`~/.passe/archived/<key>.json` with `binned: true`, and its note beside it. On its task's page it
reads `in the bin · N days left`. `↩` restores it like an archived session, and the new agent
starts on the standard `passe handoff.` message — the task, the log and the transcript list — and
is pointed at the note. A record binned before Close asked for notes has none to point at. `⌃D`
lets it go at once. See *archived — sessions whose tree was taken away* for how a restore and a
forget work.

**The bin lets go after 7 days.** Passe checks when it starts and once an hour after. A record
closed 7 days ago or more is forgotten, and its refs stop being held, so git can collect them.
There is no count cap. A record that cannot be removed is kept and does not hold up the others.
Archived records are never emptied, but their saved directories expire; see *archived — sessions
whose tree was taken away*.

Reopening a main-checkout session is `passe open <worktree> --agent claude --resume <sessionId>`
by hand, or ⌘N in that tree for a fresh one.

**The ⌘P worktrees card still tears down.** `⌃D` and `⌃⇧D` there remove worktrees directly, without
the bin. See *⌘P — the command palette*.

**Only worktrees that still have a session in them.** Passe shows sessions, not worktrees, so a
worktree whose session already exited has no row and no Close. A stray process in **no window**
remains an `end it` action: its worktree may belong to the replacement session whose pane is still
live.

## Parking a session

Choose **Park it** or run `passe park <worktree>` to ask a running session to leave a
handoff note and stop. Manual parking and waking are core capabilities. They work with
the [waiting plugin](plugins/waiting/README.md) disabled.

Passe records the request in `~/.passe/parked/<key>.json` and shows **Parking — waiting for
its note.** The session runs `passe park --message <file.md>` as its last action.
Passe saves the nonempty note in `~/.passe/parked/<key>.md` and closes the pane. If the
session exits first, Passe confirms the process is gone and shows *parked without a note*.
The branch, worktree and conversation stay on disk.

A parking request cannot be withdrawn. Answer any outstanding relay first. When the session's
own relay is on screen, choosing Park from its row accepts that document as it stands before
sending the request.

In **Parked**, the row shows the note, worktree and any workflow phase. The row menu offers
these actions.

- **Wake now** or `passe unpark <worktree>` starts a fresh session with the handoff prompt
  and note on the saved model and effort. Choose another model and effort from the menu
  to override them. An unavailable model falls back to the harness default.
- **Wake with a message…** or `passe unpark <worktree> --message <file.md | text>` does the same
  and adds your message after the note. In the field, `↩` wakes, `⇧↩` adds a line and `Esc` goes back.
  If the wake fails, passe keeps the message for the next wake or **Retry**, and shows it when you open the field again.
  Send an empty field to wake without it.
- **Forget** removes the pending start and keeps the note and worktree on disk.
- **Archive it** saves the Git state and removes the worktree. See
  [Archiving a parked session](#archiving-a-parked-session).

A workflow stays parked with its session, including across a Passe restart. The next
session takes over the same phase when it wakes.

## Scheduling a session

The bundled [waiting plugin](plugins/waiting/README.md) adds time and command checks
to parking. Use **Snooze it…** to pick a time or **Schedule it…** to describe a condition.
The plugin supplies the **Scheduled** and **Waiting** groups, `passe schedule` and the
[wake card](plugins/waiting/README.md#wake-card). Rescheduling discards results from checks
still running for the previous schedule. The time picker rejects impossible dates and local
times skipped when clocks move forward.

To keep only manual parking and waking, set `"enabled": false` in
`~/.passe/plugins/waiting/plugin.json` with no replacement installed. Existing waits appear
in **Parked** and keep their notes. See [the plugin settings](plugins/waiting/README.md#settings)
for check intervals, timeouts and compatibility with the older `schedule` setting.

## Settings

Set the context handoff limit and the card keymap in `~/.passe/passe.json`.

```json
{
  "handoffLimit": 200000,
  "worktreeBranchPrefix": "feat/",
  "archivedCheckoutDays": 14,
  "taskArtifactDays": 0,
  "cardKeymap": "vim"
}
```

`worktreeBranchPrefix` controls new branch names. For example, use `topic/` for a namespace or
an empty string to use just the worktree name. A conversation remembers its checked out branch
so a later setting change leaves that branch in use when Passe rebuilds the tree.

A missing file or key means these values. `handoffLimit` is the context size in tokens at which
passe sends its first handoff reminder (repeating every 10k tokens after a turn ends); a row
brightens 20k tokens below it. `archivedCheckoutDays` is how long an archived session keeps its saved
directory; `0` keeps it for good. `taskArtifactDays` is how long a finished task keeps its large
artifacts: files or folders directly in its `artifacts` folder that hold 10 MB or more. `0`, the
default, keeps them for good. A task counts as finished when none of its sessions is running, parked,
scheduled or lost, and the days count from its last session or the newest file in the artifact,
whichever is later. Expiry requires a recorded end for every known session and skips tasks without
session history. Unreadable session or parking records defer expiry. Linked task and artifact
directories are skipped. Expired artifacts go to the Trash. The request, the log and smaller artifacts
stay. Restoring an archived session does not bring them back. Edit the file from **Task ▸ Settings…**, which opens it in
the settings editor and refuses unknown keys and invalid values. The same file holds the `jira`
key for the inbox's Jira sync, described under ⌘I. Its `tabs` key chooses and orders the left column's tabs (see
**`panel`** under Plugins).

**Other machines.** Install `passe plugin install axkirillov/passe-plugins machines` to run tasks on another machine. The same plugin tells passe where repositories and worktrees live on the Mac, so passe needs it to create any worktree. Move any existing `machines` and `route` settings from `~/.passe/passe.json` to `~/.passe/plugins/machines/plugin.json`. For example:

```json
"local": { "repos": "~/code", "worktrees": "~/code/worktrees" },
"machines": {
  "passe-linux": {
    "run": ["orb", "-m", "passe-linux"],
    "files": "~/OrbStack/passe-linux",
    "shared": ["/Users"],
    "repos": "~/code",
    "worktrees": "~/code/worktrees",
    "env": { "ORBENV": "PASSE_SESSION:PASSE_SESSION_DIR:RELAY_SESSION" }
  }
},
"route": {
  "example-org/*": "passe-linux",
  "axkirillov/passe": "passe-linux"
}
```

- `run` is the command passe puts in front of everything it runs on the machine. passe adds
  `sh -c 'cd "$1" && shift && exec "$@"' sh <folder>` to start in a folder and `env NAME=value`
  to set variables, so the command needs no options of its own for either. passe also spots an
  agent in a pane by its command line starting with `run`.
- `files` is where the machine's files show up on this Mac, starting with `/` or `~/`. passe
  works out every path from it, and reads the machine's `/etc/machine-id` there to tell which
  Claude session records come from the machine. passe refuses to start a task on a machine
  without `files`; that kind of machine is not supported yet.
- `shared` lists folders that have the same path on both sides. OrbStack shares `/Users`.
- `env` is set for every session on the machine. OrbStack passes only the variables `ORBENV`
  names back to commands run on the Mac, so relay and passe there learn the calling session.
- `repos` and `worktrees` are the machine's repository and worktree folders, where `~` is the
  home of the user `run` logs in as; each starts with `/` or `~/`. Both are required.
- `prompt`, if set, is appended to the initial task prompt on this machine, not to handoffs.
- `local` gives the same two folders for the Mac itself, `repos` and `worktrees`, each starting
  with `/` or `~/`. Passe has no default for them: creating, reopening or listing worktrees fails
  with a message naming `local` until it is set, and so does passe without the machines plugin.
- `route` maps a repository's path under `local.repos` to a machine. `*` matches within
  one part of the path. A repository no pattern names runs on the Mac.

The old `vm` key is refused with a message saying what to write instead. Session records that
say `vm` are read as `machine`, so a machine keeps the name it had as `vm.machine`.

**Theme.** `"theme": "<name>"` in `~/.passe/passe.json` picks `~/.passe/themes/<name>.yaml`; the
default is `macchiato`. A theme file gives Catppuccin's 26 colours by Catppuccin's names as quoted
hex strings, and an optional `name`:

```yaml
name: Macchiato
rosewater: "#f4dbd6"
# flamingo, pink, mauve, red, maroon, peach, yellow, green, teal, sky, sapphire, blue, lavender,
# text, subtext1, subtext0, overlay2, overlay1, overlay0, surface2, surface1, surface0,
# base, mantle, crust
```

A colour left out is Macchiato's. A theme changes only the hex values; which colour means what is
fixed in `ui/design.css` (see `DESIGN.md`). Passe writes `macchiato.yaml` there on first start
if it is missing, so there is a file to copy. A change applies when the file is saved, with no
restart, to every pane, to the terminal and the file editor, and to the window's ground before a
page has loaded (`crust`). A theme that is missing or does not read makes passe use Macchiato
and say why under Activity.
**Task ▸ Themes…** lists the files, marks the one in use, and opens one in the settings editor;
saving the theme in use recolours passe at once. Relay keeps its own look.

## The session with no window

```
 NO WINDOW 1
▎proj-104-cart-ids                          api-backend
 window gone — still running                     2d 19h
 > Paused, as asked. Nothing further running.
 end it
```

A fifth group, and the only one that is not a state you put a session in.

Rebuild a session in passe and the tmux session keeps its name and gets a new window. Usually the old `claude`
goes with the old pane. Sometimes it does not: its `nvim` is reparented to `init` and keeps the
agent alive under it, with no terminal, no pane, and nobody able to type into it. The record is
still on disk saying whatever it last reported, the pid is still running, and the command line still
carries its own session id — so every test passe makes says *live session*.

It read as **idle**, one group above the session actually doing the work, under the same worktree
name. That is the whole bug: two rows, one worktree, and the wrong one first.

**A pane is either there or it is not, and that is a read like every other one here.** One
`tmux list-panes -a` beside the `ps`, and a record naming a pane tmux does not have is a session
nothing can reach. It cannot be answered, cannot be resumed into, and its status can never change
again — so the word it last reported is not what it is.

**It outranks every other group.** A missing pane cannot be focused or used, regardless of the
session's last reported status.

**Its pane is dropped rather than passed on.** `focus` and `killSession` both split the target on
the colon and use the half in front — and that half still resolves, to the live session wearing the
name. Clicking the row would have landed on the working agent; a teardown from it would have killed
it. Both now check the pane itself and refuse, and the row carries no pane at all, so nothing
downstream can be tempted by the name.

**The one thing it offers is `end it`, and it is not a teardown.** The worktree under a stray
belongs to whichever session still has a pane in it — that is how the pair gets noticed in the first
place — so nothing goes but the process and its record. The conversation stays on disk and
`claude --resume` still opens it.

Two clicks, and it names the pid in the middle: two rows in this group can carry the same worktree,
the same repo and the same name, and the number is what tells them apart. And it does not stop at
`SIGTERM` — the session this was found in ignored one, and so did the orphaned nvim hosting it. Ask,
wait two seconds, insist, then check; a delivered signal is not a stopped process.

## Nothing in the queue

```
                    The queue is empty
                      ⌘N new task
```

When Relay is enabled, the empty page shows the queue status above. With no request source, the center stays blank.

**The first one back comes forward.** A document arriving while that page is up is the first in a new
queue rather than the second in an old one, so the window takes the screen and the keyboard with it.
One queueing up *behind* a document already on screen does not, and that is the older half of the
same rule: what announces it is the pane it lands in, the mark on its row and the count in the menu
bar. The test used to be whether the window was up at all — which is true of a window buried three
deep behind a browser, so in practice an empty queue got nothing brought forward either. The transition
out of the empty page is the test now, and `reference/dry.sh` asserts both directions in one round.

## ⌘` — a terminal under the document

`⌘\`` opens a shell at the bottom of the window, in the tree of the task whose document is on
screen. Over a past round drawn read-only it opens in that round's task; with nothing on screen, in
the home directory. `⌘\`` again gives the document the keys and leaves the shell up; once more and
the shell has them back. The key is passe's, caught before the page sees it, so it does the same thing from the
document, the terminal, or an old relay page that still thinks it owns a pane.

**One shell per tree, and it outlives the document.** A new document for the same task finds its
shell where it was left, scrollback and all. A document from another task gets its own; going back
finds the first one still running. With no document on screen the home directory's shell shows, if
there is one, and the others keep going.

**`⌘W` in the terminal ends the shell**, and so does the header's Close. The shell gets `SIGHUP`,
and `SIGKILL` a second later if it is still there. A shell that exits by itself leaves the terminal
up with a line saying so, and any key starts a new one.

**It looks like Ghostty, by copying Ghostty's settings, not by reading its config.** Hack Nerd Font
Mono at 16 px — Ghostty draws a point as a pixel on a Mac — Catppuccin Macchiato, a block cursor that
does not blink, and `⌃J` sending a return. The shell is a login shell, started through `node-pty`
with passe's own variables taken out of its environment. Ghostty's zsh integration is not there.

**`⌘Y` takes output into the document.** The header's Take output does the same: the selection if
there is one, or the last command and what it printed, arrives in the document at the cursor as a
`console` block. It needs a relay page that listens for it; one that does not simply gets nothing.

The terminal is 45% of the window's height, at most 360 px, and cannot be dragged. Any overlay
— `⌘N`, `⌘P`, settings — hides it, and `⌘\`` does nothing under one.

**The shell sets `TERM_PROGRAM=passe`.** A `.zshrc` that attaches to tmux when `$TMUX` is empty
lands the terminal in an agent's session; it needs `"$TERM_PROGRAM" != passe` in that guard.

## gf — edit a linked file in Neovim

In a Relay document, `gf` opens the file under the cursor in a separate Neovim over the full
height of the document column. Plain paths, Markdown links, `path:line:column` and `path#Lline`
work. Rendered local links do the same. `gx` remains for web links. Neovim loads your usual
configuration; `nvim` must be on passe's PATH.

Relative paths are checked in both the worktree and the document folder. One match opens;
different matches get a labelled choice. Symlinks to the same file count as one match. Saved
rounds use their own recorded source and working directory, not the live task underneath.

`:w` writes the actual file. `:q` returns to the same Relay page, without accepting it. Back and
`⌘W` ask Neovim to quit and let it confirm unsaved buffers; they do not kill the editor. Quitting
passe while the editor is open asks Neovim to finish first; quit passe again after returning.
The worktree shell stays running, and queued documents wait until you return. Finish editing
before switching log pages or opening another saved round.

Reveal in Finder locates the file without launching its default app. Binary, non-UTF-8,
non-regular and over-10-MiB targets get an explanation and Finder reveal rather than an editor.
The header identifies the file you opened, not whichever buffer you later choose inside Neovim.

## Optional Relay integration

The starter leaves Relay out. Install the Relay CLI, make it available on Passe’s
search path, then run the following command and restart Passe.

```sh
passe plugin install axkirillov/passe-plugins relay
```

You can also select the relay folder in a checkout with
`passe.use("./config/relay")` in your init.ts. Use one method. To turn Relay off,
finish pending replies, remove the path or run `passe plugin remove relay` for an
installation and restart. New sessions then start without Relay skills. Open sessions
keep the tools they received at launch. Diff review has its own optional plugin
and uses the Relay executable separately.

The plugin’s requests.ts exports a synchronous `requests` object matching
`RequestSource` in [plugin-api.ts](src/plugin-api.ts). One source can supply
a queue, priority, reply history, session extensions and window presence.
The plugin reads the queue under ~/.relay and shares the Electron lock with Relay.
Passe tracks its own window in ~/.passe/window.json even without a plugin.
With a source, that file also names the source’s presence file. A takeover claims
both before it stops the old window, so the source does not open its own window
and take the shared lock while the new Passe starts.

The plugin’s index.ts exports a `lineContribution` for the Relay group and sender
caption and a `wakeCondition` for parking and waking on reply. Each runs only
when its host is present. The queue also works without Line or waiting.

## Performance checks

`pnpm bench:pi` measures pi line discovery with 20 active sessions, 1,000 historical
transcripts, and 500 tool-call/result pairs per active session. It writes synthetic files
in a temporary directory, removes them afterwards, and never uses the live queue or launches
an agent. Results include cold and unchanged scan times, append latency, retained JavaScript
heap after garbage collection, CPU time, and filesystem call counts. Run it on an otherwise
quiet machine and compare the same workload; these are scan measurements, not window frame
rates or model response times.

For a different workload, the arguments are binding mode, live sessions, historical files,
and tool-call/result pairs per live session:

```sh
node --expose-gc benchmarks/pi-scan.mjs bound 40 2000 1000
node --expose-gc benchmarks/pi-scan.mjs unbound 40 2000 1000
```

Explicit transcript paths bypass historical discovery. Unbound panes share a newest-first
list per scan. Passe skips transcripts that are too old or already taken before resolving
worktree paths. Hosted Pi sessions keep their cached transcript while their run is live,
even without a local pane. Unchanged transcripts reuse their summaries, while changed transcripts keep
only the fields used by the line: thinking, tool output and full tool arguments are not
retained. Transcript bodies leave the cache when their sessions leave the line. The tests
check these work bounds without machine-dependent timing assertions, alongside partial writes,
branch changes, file replacements and pane rebinding.

`pnpm bench:history` lists 613 synthetic three-page logs and 8,134 relay rounds,
first with no ownership lookups, then with 20 unclaimed live owners, 613 archive records,
and one orphan log. It reports total time, the longest uninterrupted work slice, and
yield count for first and cached reads. The first read starts with empty application caches,
not a cold disk. Fixtures live in an isolated temporary home and are removed afterwards.
To choose smaller counts, run `node benchmarks/history.mjs 100 1000 ownership`.

Asynchronous history lists yield before reading and after an eight-millisecond work budget,
including ownership, archive and worktree indexing, page reads and relay-ledger discovery.
Synchronous callers share the same readers. The budget is cooperative: a single filesystem
operation, parsing or sorting step can exceed it. These checks measure data collection, not
complete window opening or presented frames. Regression tests use a fake clock to check
work bounds without machine-dependent latency thresholds.

`src/task-index-scale.test.ts` compares the Tasks file reader with in-memory and persistent
SQLite on 256 three-page logs. It records list and log search times plus serialized search
result bytes across reopens, worker cache resets and external edits. These figures exclude
request plugins, window rendering and heap usage. CI checks the results and payload reduction
without timing thresholds.

`pnpm bench:log-cache` loads and deletes 60 logs with three 128 KiB pages,
four times in an isolated temporary home. It reports retained JavaScript heap after forced
garbage collection, with returned listings discarded. These sizes are stress assumptions,
not typical documents or whole-app memory use. The text cache keeps only files read by the
newest completed listing; removed logs and unlisted pages leave it. Cancelled or
older overlapping listings cannot replace a newer completed cache. Metadata checks and
warm-cache reuse are unchanged. The cache has no absolute byte limit.

Each queue tick uses one fresh queue snapshot to select the front reply document.
The page shelf follows the open log preview independently. The 120 ms polling interval is unchanged; later ticks and standalone
checks still read current state. Completed menu and legacy-reader failures do not trigger
extra synchronous pane queries. Explicit invalidation and the next read still check again.

Opening a live row's menu reads process and pane state asynchronously, in parallel, for
that request. These snapshots are local to the request: overlapping menus cannot replace the
scheduled scan's cache or force synchronous retries after invalidation. Closing a loading
menu keeps it closed when the result arrives. Actions still validate current state before
running. Each synchronous line scan also uses one pane snapshot for both pane membership
and transcript binding.

Parking and archiving stop the session in the lifecycle worker, so the window keeps answering
while the host confirms the exit. The worker rereads the request first and stops nothing if it
changed. The session is recorded as parked, and an archived worktree is removed, only after the
exit is confirmed.

Opening a live row's log also reads fresh process and pane snapshots asynchronously.
An invalidated reading is retried rather than used to choose a log. A newer log,
page, document or task-history selection cancels the pending lookup, as do closing the
log and quitting. Failed reads abort their unfinished subprocesses. Other session actions
keep their synchronous validation. The reader draws each page without waiting for a queue poll.

Startup, action-triggered display refreshes and scheduled line reads share an asynchronous
queue. Process and pane commands run in parallel. Same-turn requests coalesce; requests during
a scan join it, with a fresh follow-up if something changed. Settle-time actions can require
a follow-up without immediately retrying the same actions. Obsolete or timed-out readings
cannot replace the display, and reads never publish into the synchronous action-check cache.
Startup joins the first queue tick's read or starts one if the tick did not need it.

Each scan resolves a session directory once and reads parked and scheduled rows together.
The window adds links using the directories from the last PR and ticket lookups. The Line
worker checks up to four session-host addresses at once, once per distinct address. The
batch has five seconds. If it times out, Passe discards the incomplete scan rather than
treating missing replies as exits. Run plugins without `inspectAsync` still use `inspect`.
Starts, wakes and closes check hosts the same way in the lifecycle worker, with a 20 second batch.
Requests that arrive during a scan share the next one. A start looks once more after its deadline
before it reports failure. Run plugins can add `allocateAsync`, `launchAsync` and `stopAsync` so
one session's launch or stop does not hold up another; without them Passe uses the synchronous
methods. A close that is refused is tried again after 5 seconds, then after twice as long each
time, up to 2 minutes.
The window log names the pending work on a refresh timeout.

Each refresh also reads the round inventory in a worker, alongside the process and pane
reads. Workflow display, workflow candidates and expo candidates share one round listing;
no inventory is cached across refreshes. The worker checks the host status of unrouted
expos up to four at a time. The batch has three seconds, and an expo that does not answer in
time counts as still running. Redraw uses that result without waiting for a host command. Before acting, it rereads
the round to confirm the same run is still unrouted. Workflow transitions reread state under
their existing locks. Read failures retain the last display; cancellation terminates the worker and rejects
its outstanding reads, and a later request can start a new worker. Shutdown stops it too.
Scheduled workflow checks acquire and release locks and reread state with asynchronous I/O.
They check line freshness again after each wait, including before starting a handoff. Manual
lock callers keep their synchronous API. Failed process inspection is not proof of a dead
owner. Publication cannot overwrite another owner, and uncertain recovery keeps its marker
for inspection rather than removing a possibly newer lock. A crash during publication or
recovery can leave such a marker. YAML parsing, transition writes and action validation can
still block; this is not a fully off-thread workflow engine. Manual scans remain fresh.

Until the first successful scan, the sidebar says it is loading. Failed or stalled reads
keep the last successful line visible with a stale warning; a successful empty scan clears
vanished sessions. Automatic work requires a current reading, not that retained display.
Workflow and archive batches stop starting new actions when their snapshot becomes obsolete,
and long workflow handoffs do not stop scheduled scans. Remembered sessions are restored only
after a successful startup scan. Manual actions continue to validate state afresh. The queue
has a 6.5-second read deadline and aborts outstanding subprocess reads on timeout or shutdown;
individual subprocesses also retain their five-second timeout. Cancelling a refresh lets its
Line scan finish so the worker can reuse cached reads. If the worker has not answered after
15 seconds from dispatch, Passe discards it and sends the next scan to a new worker.

## Run it

```sh
pnpm install
pnpm build            # dist/: the window, the preload, five pages and the four bundles they need
bin/passe          # the window
bin/passe --print  # the same scan as text, no GUI — the fast way to check it
bin/passe --help   # every flag, with what it does; an unknown one exits 2 instead of raising the window
bin/passe --log        # the path this session's log is at — for the agent, which writes it
bin/passe --log <path> # claim that log for this tree, after the session moved
.claude/skills/window-harness/reference/headless.sh   # a round with no window on screen at all
.claude/skills/window-harness/reference/dry.sh        # and the one about coming forward for a document
pnpm check            # types
pnpm test             # the headless gate and the words a dark round talks in, the task pipeline
                      # against a faked hook, all three overlays' keys, tmux cleanup
                      # sent to `sleep` children of the test rather than to anything live, the scan
                      # itself against session records the test wrote in a private tree, which call
                      # a read says is in flight, against a transcript it wrote too — and
                      # archiving against a real repository with real worktrees: the stash built
                      # from plumbing while the shared stack stays empty, the branch taken at
                      # archive time and cut again at the archived commit, a name taken back by
                      # someone else refusing the restore, and an apply that did not fully go on
                      # keeping its ref — and the rounds read against a store
                      # it writes too: what the 4 KB head finds, which of the two silences a
                      # round with no answer is in, and which line of an answer is his
bin/takeover          # take the window off whatever is holding it and hand it to passe
bin/install-build     # install the newest GitHub build into ~/Applications/Passe.app, then takeover
```

**The first install** on a Mac, from any checkout of `main`, is `bin/install-build`. It downloads the
newest build, links `~/.local/bin/passe` to the app, points the guard's launch agent at it with
`bin/daemon install`, and puts the app's window on screen. Opening `Passe.app` from Spotlight or Finder
opens the same window as `bin/passe`; if it is already running, it comes forward. After that, updates
come through the card.

Pushes run the Linux checks. To run macOS checks during the runner shortage, dispatch the test workflow for the session host or the macOS bundle launch workflow for the packaged app.

**On Linux, such as a worktree on a Linux machine,** run the same commands in the flake's dev shell, and the
tests under a virtual display:

```sh
nix develop -c pnpm install
nix develop -c pnpm check
nix develop -c xvfb-run -a pnpm test
```

The shell brings node, pnpm, tmux, zsh, lsof, xvfb and the compiler node-pty builds with. Electron
from npm cannot load nix's libraries on a non-nix Linux, so the shell points the `electron` package
at nixpkgs' prebuilt `electron_43-bin` with `ELECTRON_OVERRIDE_DIST_PATH`. A worktree has no
`node_modules` until the first `pnpm install`.

`bin/takeover` replaces the current window with the passe it belongs to, builds nothing, and asks
for no confirmation. The guard runs it when relay holds the window, and `bin/install-build` runs the
new app's copy last. The new window is started by
launchd with `ProcessType=Interactive`, not by whoever ran the takeover. Its temporary launcher
starts the window in a separate session, then removes its job and private environment file.
The installed guard uses the same Interactive classification. Both paths avoid launchd's default
utility scheduling ceiling; merely detaching a process or requesting a higher thread QoS does not
remove that inherited limit. Existing guard installations need `bin/daemon install` to pick up the
classification, and an already-running window needs a separately planned reload. Neither happens
when this checkout is built or tested.

`bin/passe --capture <path>.png` writes each view to a PNG once there is something in it, then
quits — `<path>`, `<path>-doc.png`, and one more for each overlay open when it fires, such as
`<path>-composer.png`. A window laid out from views cannot be captured as one
image, and nothing here can see the compositing: whether the overlay's scrim really dims the panes
under it is only knowable from the screen. Expect the capture to fail outright while another
passe is frontmost — a covered window has no display surface, `capturePage` says so, and
`screencapture -R` is no help either because Screen Recording is denied on this Mac.

The window saves a new task before a separate worker gathers its session list and starts routing it. The worker also runs the launch and readiness checks when a session wakes or reopens, and handles workflow handoffs and their exit polling. The window stays available while a host is slow. Cleanup checks the current workflow, source and successor again before it stops a run; handing work to the worker is not confirmation of exit. A missing worker reply is not grounds to submit another launch.

**Diagnosing a frozen window.** Passe writes a `stall` record to `~/.passe/slow.log` when its 100 ms input-thread heartbeat is more than 200 ms late. `ms` is the delay beyond the expected heartbeat. `syncCommands.ms` is wall time spent inside observed synchronous child-process calls during the *whole* heartbeat interval. Several short waits can add up. `calls` counts them, and `top` groups them by executable category and application call path, showing cumulative and longest waits. The totals include groups omitted from the bounded list. `sites` are innermost first, mapped to the source for `build` (or bundle coordinates if the source map is missing). Arguments, executable paths, shell text, environment and command output are not collected by the observer. Worker and asynchronous child processes are excluded. `detail` covers the same heartbeat interval: `cpuMs` is processor time used by the input thread, `gcMs` is time spent in garbage collection, `majorFaults` counts memory pages the whole process read back from disk, and `jobs` lists the named refresh jobs that finished. A `busy` record with `job: "start"` measures the synchronous part of opening the window, with its steps in `phases`. High `cpuMs` points to JavaScript or collection; low `cpuMs` points to waiting, swapping or a suspended machine. A stall with little observed command time needs another explanation. A separate `lifecycle` record measures a worker request taking over 200 ms, from dispatch to reply, with the reason in `why` if it was refused; it is not an input delay. Compare those records with `stall` and `input` to see whether the window kept responding during a slow handoff or launch.

**Point `RELAY_QUEUE_DIR` somewhere private while developing.** It moves the queue, the presence
file, the rounds a task writes and Electron's lock together, which is what keeps passe under
test from taking the screen away from the window that is really being used — or starting a real
session out of a rehearsal.

It moves the window itself, too: under that variable passe opens on the largest display that is
**not** the primary one, and says which on the way up, so a round does not land on top of the work.
With one screen there is nowhere else to go and it says that instead. A rehearsal also stops taking
the keyboard: a document arriving is shown with `showInactive()` rather than `app.focus({steal:
true})`, since every keystroke a round delivers is synthetic anyway.

**`PASSE_HEADLESS=1` beside it takes the window away entirely.** The real window is built and
never shown — no window, no tray, no dock icon — and the round is driven through a
channel instead: readings out on stdout, one JSON line per change, and `composer`, `esc`,
`type <sentence>`, `caret <n>`, `state`, `quit` in on stdin. Measured against a control arm, twice:
the on-screen window order is byte-identical across a whole round. What makes it possible is that
`document.hasFocus()`, read *inside* each view, says which view holds the keys even when the window
is not key — where `webContents.isFocused()`, asked from the main process, reads false for every view
and needed `PASSE_STEAL=1` to say anything at all. So a round about where the keys went costs
nobody the keyboard now. What is still only knowable from a screen is the screen: front-to-back
order, alpha, whether the overlay's scrim really dims the panes under it. Asked for without a private
`RELAY_QUEUE_DIR` it refuses and exits 2 — a headless window on the human's own queue, holding their
presence file, is the one thing worse than a visible one. See `src/headless.ts` and
`.claude/skills/window-harness/reference/headless.sh`.

## Where the facts come from

Line discovery is local except for the throttled PR lookup. The optional usage plugin calls Claude
and Codex independently and writes the provider-keyed usage cache. Passe writes presence and close state, Electron's own
state, logs, and — only when you press ⌘N — one round directory
per task.

| Source | Gives |
| --- | --- |
| `~/.passe/sessions/<id>/` | passe's session record: one per conversation it launched or found, with its state (`live`, `leaving`, `parked`, `lost`, …), the step a session is in the middle of (a move, a restart, a park) and the history of how it got there. The *was open* group, a waiting move and a waiting restart are read from here alone, and a relay window's queue entry names the record it came from |
| `~/.claude/sessions/<pid>.json` | a live Claude session's id, cwd, tmux pane, name and status. Files whose process is gone, or whose pid now belongs to another program, are skipped: a session carries `--session-id <uuid>` on its own command line, anything else `claude` is taken at its word, and anything else is a stranger. Non-`interactive` kinds are skipped. Only sessions passe started are kept (see "Only the sessions passe started"). It no longer feeds the *was open* group |
| `tmux list-panes -a` | whether the pane a record names is still there, plus each pane's pid and cwd for pi. A tmux session keeps its name when its window is rebuilt, so a Claude record can name a pane that is gone while the name in front of the colon still resolves — that pane is the live session's. Pi is joined the other way round: its process ancestry leads to the exact pane. A tmux that cannot be asked answers *everything is fine* for recorded Claude sessions, because the alternative is stranding the whole line at once |
| `ps -Ao pid=,ppid=,stat=,etime=,args=` | relay windows, process ancestry and process age. relay runs as `claude` or `pi` → `zsh -c` → `node`, so a window is a descendant of its session and is attributed by walking parents. A `pi` descendant identifies a live pi pane, and its age keeps an older conversation in the same cwd from being mistaken for a fresh launch |
| macOS keychain → `https://api.anthropic.com/api/oauth/usage` | Claude's consumed 5-hour, weekly, and extra-spend limits, with provider reset times |
| `pi auth print-bearer-token` → `https://chatgpt.com/backend-api/wham/usage` | Codex's provider-reported ordinary and additional windows, exact resets, purchased credits, banked resets, and workspace spend control. Pi refreshes and persists its credential; the usage plugin keeps it only in memory for the request |
| `~/.relay/usage.json` | the usage plugin's latest Claude, Codex and Gemini values, timestamped independently. The earlier Claude-only shape remains readable |
| `~/.relay/queue/*.json` | the queue: which document is first, and which session each waiting one belongs to. The entry's `session`, the record id, is tried first; then an ask's `source` path, which carries the session id; then the process tree; then the task of a session on another machine. The last two are for sessions without a record |
| `~/.passe/cards/*.json` | the cards waiting for the user: one ticket per `passe <command>` that asks, naming its ask document, a loopback URL, the waiting process, the task and the session record. Passe drops tickets whose process is gone. Plugin buttons return edits through `<ask>.answer` and the page can send edits directly. The waiting command prints the diff. Passe displays cards alongside queued Relay documents without registering cards in Relay |
| `<worktree>/.git` | whether a conversation can be opened where it ran: a file means a dedicated worktree, which is the only place passe roots a working session |
| `<worktree>/.git` → `<gitdir>/HEAD` | which branch a tree is standing on, which is how its PR is found — a worktree's name is not its branch's name in six trees out of ten. `<gitdir>/../../config` says whether the repo has a remote at all, and a repo with none is never asked about |
| `gh pr list --head <branch> --state all` | Without a PR provider, the pull request that branch has up, newest first. The one source that is not local, so it is the one source with a cache in front of it: a found number is never asked for twice, a repo with no remote is never asked once, and a branch still waiting for its first PR is asked once a minute. Parked trees are asked the same way. Twelve live trees cost nine calls to fill and two a minute to keep |
| `~/.passe/tasks/<id>/request.md` and its log's pages | the row's Jira ticket: a browse link in the request, a bare key on its first line, or the first browse link in the pages. Read per worktree and again once a minute, so a link the session writes into its log appears without a restart |
| `~/.passe/tasks/*/round/meta.json` | who accepted the task, when, and whether its hook was handed `claude` or `pi` |
| `~/.passe/tasks/<id>/log/` | the log a session keeps. Nothing in the pane is drawn from it — it is read to open it, and its mtime is read on the way out to find out whether the session wrote to it while it was on screen |
| `~/.passe/at/<slug(worktree)>` | which log a worktree is on, which is the whole of how one survives a session moving trees |
| `~/.passe/archived/<key>.json` and `<key>.md` | an archived session: the worktree it was, the branch, the commit and stash it was pinned at, and the note it left. One small file apiece, read whole, only when a task's page is opened |
| `~/.passe/tasks/*/round/worktree`, newest first | which ⌘N round a worktree came from, for a tree that has claimed no log yet. Matched on `realpath`, because a tree reached through a symlink is spelled two ways in files written at different times |
| `~/.relay/<round>/meta.json` | which task the document on screen belongs to: the directory relay was run from, which is the same answer relay itself worked from |
| `~/.relay/tasks/<task>/`, the listing alone | which rounds a task has had, which is what the waiting times are counted over — the entries are named for the time they went up, so a task a hundred rounds deep costs no file reads |
| `~/.relay/`, the listing alone | every relay round that ever went up. The stamp in a round's own name is when it went up, so no file is opened to date a row, and the names sort chronologically because they are fixed width |
| `~/.relay/<round>/sent.md`, the first 4 KB | the document's own first heading, which is what a row is called: 2566 of the 2719 have one and the deepest is 3267 bytes in. Remembered on `path:size:mtime`, because a round is written once |
| `~/.relay/<round>/accepted.md`, a `stat` | whether anybody ever answered, and when. The file and not `meta.json`'s `accepted` field, which six rounds here are missing while the file sits beside them |
| `~/.relay/tasks/*/task` | which task each round came from — the ledger read from the other end, 352 directories answering for all 2719 rounds where a `meta.json` apiece is 879 ms |
| `~/.relay/<round>/meta.json`, for the 143 with no answer | `shown`: which of the two silences a round is in, nobody answered it or nobody was ever shown it |
| `accepted.md` and `sent.md` whole, for the row the highlight is on | what came back, in his words — the first line of the answer that is not in the document — and one `lstat` of the worktree the round ran in, which is whether its shell blocks would still run |
| `~/.claude/projects/<key>/<id>.jsonl`, from the back | a Claude session's last words, and the last five calls it made — one backwards walk of the tail gives both, since they are in the same bytes. Transcripts reach tens of megabytes and one line can be a whole attachment, so only the tail is read, in growing windows, each line parsed on its own |
| `~/.pi/agent/passe-state/<pid>.json` | a live pi session's transcript path and state, written by passe's pi extension. It wins over every guess below, unless it is older than the process |
| `~/.pi/agent/sessions/<encoded-cwd>/*.jsonl` | a live pi session's id, cwd, name, state, model, reasoning level, context use, last words and recent calls. An exact `--session <path>` wins, as does `+PiResume <path>` in a pane an older passe started; a fresh launch takes the newest unclaimed transcript for its pane cwd written since that pi process began. Line-relevant entry fields are cached and new lines appended to the in-memory tree, whose current parent chain is the only branch rendered. Unchanged trees reuse their summary, explicit paths bypass historical discovery, and ended sessions leave the transcript cache |
| `~/.pi/agent/settings.json`, on the click alone | `defaultProvider` and `defaultModel`, joined into the spec the **Astra** toggle sends a pi row back to. Read when the item is picked, never on a scan, so moving the default moves the toggle's home with no restart of anything |

The project key is the cwd with every character outside `[A-Za-z0-9-]` replaced by `-`, the same
rule passe uses.

### The session record

Passe also keeps its own record of each session it launches, expos included, in
`~/.passe/sessions/<id>/`. The steps that end a session's run read and write it, and the line reads
it as described in "What the line takes from the records" below.

| File | Written by | Holds |
| --- | --- | --- |
| `record.json` | passe only: the window and the `passe` commands | the agent, the harness's session id, the task, the session it followed, the model and effort, the state, and the run: worktree, machine, pane, pid and start time |
| `journal.jsonl` | passe only, one line added per change | when the state changed, from what to what, why, and who changed it: `window`, `command`, `session` or `check` |

The id is the launch time and four random characters, `20261124-150312-k3f9`. A launch writes the
record as `starting` before the pane opens; it becomes `live` when the launch finds its session, or
`lost` with the reason when the launch fails. One function makes every change. It locks the folder,
refuses a change the state table does not allow and writes that refusal to the journal, and replaces
`record.json` through a rename.

| State | Can become |
| --- | --- |
| `starting` | `live`, `leaving`, `lost` |
| `live` | `leaving`, `ended`, `lost` |
| `leaving` | `live`, `starting`, `parked`, `archived`, `ended`, `lost` |
| `parked` | `ended`, `archived` |
| `archived` | `ended` |
| `lost` | `starting`, `ended` |

A woken session gets a new record. The hourly bin sweep ends the old `parked` record once its parking
request is gone and a day has passed since it was parked or replaced.

`passe sessions --journal [<worktree>]` prints the records for a worktree, oldest first, each with
every line of its journal.

A launched session is told its record in its environment: `PASSE_SESSION` is the id and
`PASSE_SESSION_DIR` the folder. The session writes `report.json` there, and passe never does: Claude
by `SessionStart` and `SessionEnd` hooks (`agent/hooks/session-report.mjs`), pi from its extension
on every change of activity. A report replaces the one there only when it has the same harness id or
the same pid, so a `claude -p` run inside the session cannot overwrite it.

Every ten seconds, after a scan, a separate worker compares each `starting`, `live` and `leaving`
record with the machine (`src/record-check.ts`). Only one check runs at a time. Replacing a
stalled Line worker cannot interrupt a record update. The first report moves `starting` to `live`. A
process that is gone, or whose start time changed, makes the record `ended` when its report says it
ended and `lost` otherwise. That also settles a session on this Mac whose host died without saving
an exit. On another machine such a session stays unconfirmed. These differences are written to the journal once when they appear and
once when they end:

| Difference | Meaning |
| --- | --- |
| `not-in-scan` | the process runs, and the scan shows no session with its harness id or pid |
| `unreported` | a minute after launch, the session has written no report |
| `pane-gone` | tmux answered, and its list does not have the record's pane |
| `worktree-gone` | the record's worktree does not exist |
| `scan-differs` | the scan shows the session with another pid, pane or harness id |
| `report-differs` | the report names another harness id than the record |

A comparison passe could not make, because `ps`, tmux or the scan failed, neither starts nor ends a
difference. A session on the line that no current record names gets a record of its own, with
origin `found` and `difference appeared: unrecorded` as its first journal line. Only sessions passe
started are on the line, so this happens to a passe session that came back under a new session id
or process, and the new record names the old one as `previous`. The window still
shows only what the scan says, except for the rows in "What the line takes from the records".

A process that is gone, with no step running, is judged this way:

| What passe sees | The record becomes |
| --- | --- |
| the run started before the machine last booted | `lost`, "the machine went down" |
| the report says it ended, before this passe process started watching | `lost`, "it ended while passe was not running" |
| the report says it ended, while passe was watching | `ended` |
| anything else | `lost`, `process-gone` |

Claude reports `SessionEnd` with reason `other` when it is killed, so a reboot would otherwise make
every record `ended`.

#### Steps

Park, schedule, archive, close, handoff, move and restart are steps. A step makes the record
`leaving` and writes what it is in `leaving`: the intent, how far it got (`asked`, `noted`,
`successor-ready`, `closed`, only forward), when it was asked, its deadline and who asked. A session
with no record gets a `found` one when a step begins. While one step runs, another is refused,
except the same intent again; a handoff refuses even that, and continues a move. Because the step is
on disk, a restart of the window keeps it.

If the window restarts after accepting Done but before saving the close or archive request, the
next window lets you press Done again once it confirms the same run is alive. It does not send a
second handoff instruction. If the request was saved, Passe keeps waiting for the session’s note.

Parking on an unanswered relay is a `schedule` step: it records the relay round before asking the
session for its handoff. If the session moves past the relay without parking, the request is
cancelled and the session can hand off again. Pending park and archive requests belong to the step
that asked for them. If that step changes or another session takes over the worktree, passe drops
the request instead of closing a session, removing the worktree or scheduling a wake. A park that
already settled keeps its note and wake.

| Intent | Deadline | Ends as |
| --- | --- | --- |
| `park`, `schedule` | 1 hour | `parked`, when the parking settles or the process goes |
| `archive`, `close` | 1 hour | `archived` once `passe archive` noted it; a close of a session outside a worktree is `ended` |
| `handoff`, `move` | 15 minutes, a move 24 hours | `ended` once the successor is ready and the source is closed |
| `restart` | 24 hours | a new run of the same record: `starting` again, `runs` counts up, and the old `report.json` is kept as `report-run<n>.json` |

A step that fails, or is taken back, puts the record back to `live` with the reason. The check above
handles steps too. While a record is `leaving`, a missing pane or a session gone from the scan is not
a difference. When the process goes, the step finishes as the table says; an archive never noted, a
handoff with no successor and a restart that never ran become `lost`. A step past its deadline goes
back to `live` with `step-overdue` in the journal.

A handoff that opened its successor's pane and then failed keeps that pane in the record as
`leftPane`. A retry refuses while that pane is open. Restarts waiting for a relay answer are read
from the records too, so they no longer wait in the window's memory.

An expo gets a record like any launch. A Claude expo loads no plugin, so its report hooks come from
`expo-settings.json` in its record folder, passed as `--settings`.

#### What the line takes from the records

Each scan reads the records once (`src/record-rows.ts`). `ended` records stay in memory, because
they never change; the others are read through the stat-checked cache of state files.

- **Step labels and origin.** A scan session is matched to its current record by harness id, then by pid and
  agent. Its origin (`launched` or `found`) and the labels on its row (parking, scheduling, archiving, closing, handing off, moving,
  restarting) come from the record and its `leaving` detail: `how` and `until` for park and
  schedule, `agent` for a handoff, `target` for a move, `want` for a restart. The window keeps no
  map of these in memory.
- **Sessions the scan does not see.** A current record that no scan session matches, outside an
  expo tree, whose pid still runs (with the same start time, when both are known), shows as a row in *working*: "starting
  up" while `starting`, otherwise "the scan has not seen it since" the time the difference began.
  It has no live detail. The check leaves these rows out, so they never count as seen.
- **Which sessions show.** A scan session shows only when passe started it (`passeLineage`): its
  record, or one before it in the `previous` chain, is `launched`; or it runs in the pane of a
  current launched record; or it is the process of a launched record; or a launched record for its
  agent and worktree is still `starting` with no pid. See "Only the sessions passe started".
- **The gone list** (*was open*) is the `lost` records that passe started, are not `dismissed`, have a harness
  id, are outside an expo tree, and whose task has no running session; one row per harness id, the
  newest. The row says why the record was lost and when. Nothing is deleted; there is no age limit.

There is no `line.json` any more: what it carried over a reboot or a tmux restart is now in the
records.

## Relation to overview and to `supervisor/sweep.sh`

`sweep.sh` is this read as a text report for the supervisor session, and it leads with what is
working because its reader is deciding whom *not* to interrupt. Passe leads with what is waiting,
because its reader is the one being waited on — so a session with a relay window up is `working`
there and `needs you` here. Same fact, addressed to the other party.

`overview` is where this pane comes from and is meant to be **retired once passe replaces it**,
so the number of implementations of the same scan stays at two rather than becoming three.

### Adding a group or a wake condition

A script can export `lineContribution` with `groups(view)`, `sender(onScreen)`, or both.
Passe passes the extra groups to the line's `groups` function and the first matching caption
to its `sender` function. The default line shows contributed groups first unless the user
selects a specific order. A session in one of those groups leaves its usual group. Without
a line, Passe leaves the contribution unused.

An exported `wakeCondition` identifies saved requests with `matches(wake)`. Its `status(record)`
returns `waiting`, `ready` or `cancel`. The latter keeps the session parked and clears the
condition. Supply `row`, `why` and `message` for the status, wake prompt and resumed session.
Set `immediate` to wake without another prompt. `interrupts(record)` returns true to wake a session
at once that is parked on another condition. The waiting host must be enabled for these
checks to run.
