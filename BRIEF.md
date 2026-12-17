# passe — brief

> We need a new tool, called podium, it will allow me to combine relay and overview into a
> single window, running them as if they are one application
>
> — the user, 2026-08-17

## What is being combined

Two tools that already exist and are used every day, built on stacks that cannot host each other:

| | what it is | stack |
| --- | --- | --- |
| **relay** (`~/development/repos/axkirillov/relay`) | hands a markdown document to the human and blocks until they answer; a vim-modal editor, run blocks, a real pty, their own nvim | TypeScript, ~8.8k lines, an **Electron** window over a loopback HTTP server |
| **overview** (`~/development/repos/axkirillov/overview`) | every live Claude Code session, grouped by whether it wants something from you | Swift, ~1k lines, **SwiftUI/AppKit** |

So "one window" is not a layout problem, it is a hosting problem: one of the two has to be rebuilt
in the other's stack, or a third thing has to hold both.

## Decisions

**The Electron side wins, and the line is what moves.** relay's window is 8.8k lines of
CodeMirror, xterm and vim keymaps, verified with real keystrokes because it is exactly the kind of
thing that looks fine and is broken. overview is ~1k lines of Swift, of which ~460 is reading small
files and one `ps`. Moving the cheap, mechanical half is the trade; re-hosting the editor in a
`WKWebView` to keep 190 lines of SwiftUI is not.

Worth saying, because it was checked rather than assumed: **relay's page has no Electron API in
it.** `contextIsolation: true, nodeIntegration: false`, everything that touches the OS reached over
loopback HTTP — so the page *would* run in a `WKWebView`. The Swift host was possible. It was
turned down on risk, not on feasibility.

**Passe owns the window; neither half is embedded in the other.** One `BaseWindow` with two
`WebContentsView`s side by side — the document filling the window, the line down the right.
The document view is what relay's own window did, loading whatever URL is first in the queue;
the line view is passe's own page, fed by a scan the main process runs. They are two top-level
documents rather than a page in an iframe, so focus, keyboard and clipboard behave as they do today.

The reason it has to be this shape: **relay's window replaces its entire page every time a document
is answered.** A line rendered inside the document page would be destroyed and rebuilt on every
swap, and its data would have to come from whichever relay process happened to be at the head. The
frame is the only thing in this design that outlives a document, so the frame is where the line
belongs.

**Nothing in the pane says what a session is *doing*.** It was tried twice. First as a block that
unfolded inside the row, where the pane's 380px ellipsed every call and the list moved under the
pointer; then as a real window beside the row — `BaseWindow` + `WebContentsView`, 460 wide, labels
wrapping, the pane holding still — which read well and cost five rounds of window-order rigs to
make safe, because showing a child window raises its parent to the front of the global order with
no app activation anywhere. Both are gone. A row says which bucket a session is in and how long it
has been there; `bin/passe --print` says what it called. What the second attempt left behind is
`park`/`unpark` in `main.ts`, which the card over the document still stands on.

**Passe is a drop-in for the window relay used to start for itself, and relay needs no change.**
The window was never relay's in particular — any relay that finds none up starts one, and the
contract is entirely on disk. Passe holds `~/.relay/window.json`, follows `~/.relay/queue/` and
writes `~/.relay/closed` on the way out. A relay finds a window up and never starts a second one. Both keep Electron's single-instance lock on the same
`userData` path, so relay's own shell and passe lock each other out: *there is one window*
survives both implementations existing at once.

**⌘N is passe's own overlay, and a task is no longer a relay.**

> All I want is that once I press cmd+n an overlay appears with an input field and that starts a new
> task. I don't want this to be coupled with relay anymore
>
> — the user, 2026-08-17

It used to go the long way round: ⌘N was a key in relay's page, and it asked relay to spawn a second
relay process, which put an empty document in the queue at rank `top`, which the window then had to
show, so that there was somewhere to type. Every part of that was a window pretending to be a form,
and the pretence had a cost — a task written and then discarded stayed in the queue at rank `top` for
ever, pinning the head with everything in the queue stuck behind it. That is what *"I lost all my relays and
cannot ⌘N again"* was.

Now ⌘N puts up a third view over both panes: passe's own page, a field, and three keys. Nothing
queues. Accepting writes one file and starts one process, and the contract it feeds is the one the
hook already had — **it is run with one argument, a directory, and that directory holds
`accepted.md`, what the human wrote in their own words.** Everything after that is the hook's own:
it resolves the repo, makes the worktree, opens the session, and — only if it cannot get that far —
banners and puts a relay in the queue itself. It no longer announces a task that is merely starting,
because a starting task is a row in the line; that row is why the notifications went.

Two things follow from *no relay*:

- **The text reaches disk before anything can fail.** `accepted.md` is written before the hook is
  resolved or spawned, so a hook that has moved, lost its execute bit or will not start still leaves
  a path to point at. The overlay stays up, with every character still in the field, and says so —
  because there is no document in the queue to carry a complaint any more.
- **The hook is resolved rather than named.** It lived at `~/.relay/task` while relay owned tasks
  and now lives at `~/.task/task`, so both are looked for and `$RELAY_TASK` still overrides — one
  variable moves relay and passe together. An override that is set but unrunnable is reported
  rather than quietly resolved somewhere else. The rounds followed the hook out of `~/.relay`, into
  `~/.task/rounds/`, which keeps the hook beside them findable rather than buried among hundreds of
  round directories the way `~/.relay` buries its own.
- **A rehearsal cannot reach the installed hook.** `RELAY_QUEUE_DIR` moves the rounds *and* the
  place the hook is looked for, because moving only the rounds is not isolation: the test suite
  found the real `~/.task/task` the day it was installed and opened a real worktree from a test
  called *"this one has nowhere to go"*.

**The agent choice crosses the task-hook boundary without changing its argument.** The overlay puts
`agent  [Claude] [pi]` between the field and its keys. A click chooses one; `Tab` and `Shift-Tab`
toggle it while the textarea keeps focus. Every open reads `~/.task/models.json` afresh and starts on
its default Claude model at that model's first effort; a choice in the overlay is not remembered.

The hook still receives exactly one positional argument: the round directory. The choice reaches it
as `TASK_AGENT=claude|pi` and is written as `agent` in that round's `meta.json`. An omitted choice is
Claude for older direct callers; an unknown value is rejected before even a round directory is
claimed, because the renderer is not trusted to invent a third agent. A hook-resolution or spawn
failure leaves the text and the same selected agent on screen.

Passe now owns the rest too. It starts the selected router directly, and that router makes only
two decisions: the repository and a semantic worktree name. One `passe handoff` call creates the
worktree, carries the task and log, starts the working session, verifies its prompt, and closes
the router. There is no external task hook or second session manager.

**A repository's first worktree used to strand the router.** Claude records workspace trust against
the repository's main checkout rather than the worktree, resolving one to the other through
`--git-common-dir`. A repo cloned moments earlier is not trusted, so the session passe started in
its first worktree put up the folder-trust dialog, never reported ready, and the handoff kept the
router alive — which is the right rule for a session with work in it, and left this one retrying,
trying `passe move`, and finally typing `Down Enter` into the successor's pane itself. Passe
now records that trust before it launches, and failing to write it is silent — it costs nothing that
was not already lost, and the readiness error names the dialog.

**The two harnesses key trust at different depths, so passe writes two different things.** Claude
keys `~/.claude.json` by the main checkout and matches it exactly: `~/repos` being trusted did not
cover `~/repos/example-org/data-schemas` under it. Passe writes `hasTrustDialogAccepted` for the
checkout `mainCheckout()` already resolved, only when it is absent, through a temporary file and a
rename. pi keys `~/.pi/agent/trust.json` by the worktree itself and walks *up* from it to the nearest
decision, so passe writes the worktree path — and writes nothing at all when an ancestor already
answers, including when that ancestor says no. pi guards that file with a lock; passe takes the
same lock, which is a directory beside it, rather than writing across a session answering its own
dialog.

The key is claimed twice: as a menu accelerator, so it works whichever pane has focus, and with
`before-input-event` on the document view, so relay's own ⌘N never fires. `escape` is handled in the
frame as well as in the page — an overlay whose page failed to load is otherwise a blank sheet over
the whole window with no way out.

**Two keys accept, and a relay arriving takes neither the screen nor the caret.**

> cmd+n overlay should also accept on ctrl+j
>
> when a relay arrives while I am typing in the new task overlay, it should not grab my cursor from
> under me
>
> — the user, 2026-08-17

`↵` starts a task and so does `⌃J`. The argument for a second key is that one gesture should hand
text over whichever half of the window is in front: relay's document accepts on `⌘X` and `ZZ`, and a
key that cannot also mean a newline is the only kind a field can share with them — `↵` here has to
stay able to be a line. `⌃J` *is* the control code for a line feed, so it is read off the physical
key as well as the character, against a browser that reports `\n` and would otherwise fall into the
`Enter` branch; Chromium in fact reports `j`, checked by pressing it at the real built page.

The caret is the other half of the same window being one application. Focus inside it is per-view,
and a document arriving reaches for it three times over — the window is brought forward by
`surface`, a `:q` rebuilds the document pane and re-adds it on top, and the pane takes the keys
itself once relay's page has loaded enough to want them. The window still comes forward, because a
relay is somebody waiting on an answer and making that obvious is what this window is for; what it
no longer does is take the sentence being written. It is asserted at all three rather than avoided
at the one that matters, because which of them actually takes the caret is not knowable from the
main process. The third is a listener on the pane's own `focus` rather than on its load: relay
focuses its editor at the end of `boot()`, after three fetches have come back, so anything hung on
`did-finish-load` fires before the steal it was meant to answer.

Whether the document should arrive *at all* while the overlay is up — loaded behind the scrim, as
here, or held in the queue until the overlay goes — is the human's, and open.

**A pause is a stopped process, and paused-ness is read rather than remembered.**

> podium needs a way to clenly pause/resume all current sessions.
>
> — the user, 2026-08-17

A session on this machine is `tmux → nvim +Claude → nvim --embed → claude`, and the pid in
`~/.claude/sessions/<pid>.json` *is* the claude process. So *pause all* is `SIGSTOP` to that pid and
*resume all* is `SIGCONT`. Nothing is written, nothing is asked of the agent, no conversation is re-opened, and
every session comes back on the word it was on.

Two properties won it, and both are consequences of it being a signal rather than a protocol:

- **Nothing is remembered, because the machine already knows.** A stopped process says so in `ps`:
  its state field starts with `T`. Passe reads the whole process table anyway — that is how it
  finds relay windows — so *which sessions are paused* is a read of the machine like every other fact
  in this window, not a list this window keeps. Quit passe with the line held and the next
  passe still knows and can still let it go, which is the only thing that makes a held line
  recoverable once the window is gone. It is also what lets one control mean *resume* on a first press: held is
  `armed **or** anything actually stopped`.
- **The signal goes to the session's own pid and nowhere else** — not the process group, not the tree.
  Verified from `ps -Ao pid,ppid,pgid`: a relay window's CLI is a grandchild of its session in a
  process group of its own (`claude` → `zsh -c` → `node relay.js`), while MCP servers share claude's
  group. So freezing the pid leaves the relay CLI serving its document: a document already on screen
  stays answerable and the answer waits in the pipe for the session to wake. Freezing the *group*
  would have blanked the human's own document pane — the one thing this window must never do.

**"Cleanly" is a wait for a boundary, and it is affordable.** The only thing a freeze can break is an
HTTP request open at that moment, and `busy` is the only status that can have one — `shell` (which is
what a relay window is), `waiting`, `idle` and a record that has not reported a state yet have all
finished their last request and not sent the next. So a pause *arms* a hold: everything at rest stops on
that scan, and anything mid-turn stops on whichever later scan first catches it at a boundary, with
the existing 2s scan as the clock. Because a working session crosses `shell` at every tool call, that
wait is normally seconds, and the pane says it is waiting (`mid-turn · pausing at the next boundary`)
rather than looking ignored. A row's context-menu `Pause` remains the immediate action for one named
session.

Measured rather than assumed: **a `claude -p` frozen for 90 seconds mid-request finished normally on
SIGCONT** (`exit=0`). Over hours it will not — the socket goes and that turn needs a retry — which is
precisely why the default waits.

**There is no keyboard shortcut for it, and that is why ⌘P was free.** ⌘P and ⇧⌘P were built for
pause and then taken out again:

> I think a key combo is oberkill, just give me a button or a menu item
>
> — the user, 2026-08-17

⌘P is the log's now, and it got there by this ruling rather than in spite of it — the key
came back to the pool the day pause gave it up, went to the about card, and outlived it. ⇧⌘P went
the same way and to the same place: it is every log on disk (below), which is why the list is
the log key shifted rather than a letter of its own.

So the control is a word at the end of the counts row — in the pane, beside the line it acts on and
beside the count that says whether it is held. It has no Task-menu duplicate. This also retires the
one delicate thing about a key here: ⌘N is claimed twice, as a menu accelerator *and* in each page,
because relay's own page binds it; opening the overlay twice is opening it once, but a **toggle**
answered twice for one press would pause and instantly resume, and look like a dead key.

**⌘N while the line is held disarms the hold.** An armed hold would otherwise freeze the session it
is about to start the moment it drew breath. Asking for a new task is the opposite intention from
putting everything down; what is already stopped stays stopped, because that is on the machine rather
than in this window. Sessions paused one at a time are left alone: those name worktrees rather than
the line, and starting work somewhere else contradicts none of them.

**One session pauses from its context menu, immediately.**

> I do not see a way to pause a single session from the fleet
>
> — the user, 2026-08-21

The first answer put a pause word directly in every row and made it wait for a quiet boundary. That
was the wrong place and the wrong timing:

> Pause should not be a fleet pane row element, instead it should be a right click and it should not
> wait for the sessions turn.
>
> — the user, 2026-09-09

The row now stays a reading. Right-clicking it offers one `Pause` action, or `Resume` when the process
is stopped. A row pause sends `SIGSTOP` immediately even when the session is mid-turn; there is no
separate `Pause Now` item and no per-session intention waiting in passe. The line-wide control
keeps its quiet-boundary wait.

A part-held line remains an ordinary state. The counts-row control offers `resume all` only when
every session is held, while the context menu is the way to resume one.

**The alternative reading is the backup, and it needed no snapshot.** *Put the line away and reopen
it later* was offered as the other thing "pause and resume all" could mean, and the answer was both:

> Kinda both, I think the main mechanism should be A, and B kept for backup (to resume in case of
> reboot). If there are other ways we can backup paused sessions, you can tell me.
>
> — the user, 2026-08-17

It was drafted as a write-down — snapshot `{worktree, sessionId}` when the line is held, replay it
with `passe open <worktree> --resume <sid>` afterwards. It is better than that, and the reason is
what a reboot actually destroys. The conversation survives it (Claude Code writes the transcript as
it goes, and `--resume` opens it). The worktree survives it, uncommitted changes and all. The tmux
window does not, and is one command to rebuild. **Only the list is lost** — which worktrees, and
which conversation in each.

And the list is already on disk, being thrown away. Claude Code deletes
`~/.claude/sessions/<pid>.json` when a session exits, so a record whose process is gone is a session
that *never got to exit*. `line.ts` skipped precisely those (`if (!running(record.pid)) continue`);
reading them instead is the whole of B. So: no roster, no write on pause, nothing to keep in step,
and the same rule as the hold — read the machine, remember nothing. It is also retroactive, which no
snapshot could be: it finds sessions lost before it existed.

A write-down would additionally have been *wrong at the moment it matters*. It can only record a
line that was deliberately put away, and a reboot does not wait to be asked — the 3am panic with
fourteen sessions working is exactly the case a pause-time snapshot misses and this one covers.

**A pid is not an identity, and this is where that became load-bearing.** Pids are handed out in a
ring, so "the pid is running" is not "this is its process" — and a record left by a reboot on a
re-issued number would have shown as a session frozen mid-turn for ever, *and a pause would have sent
`SIGSTOP` to whatever the human was actually running under it*. `isItsProcess` settles it from the
command line `ps` already gives: a session carries `--session-id <uuid>`, which is decisive; anything
else `claude` is taken at its word, since two claudes colliding on one recycled pid is not worth a
false negative — and a false negative is the expensive direction, taking a live session out of the
pane and offering to re-open one that is running.

**Two further backups were offered and declined**, which is worth writing down because both will look
like omissions later. *Stash or commit each held worktree on pause* answers a different loss — the
disk, not the machine — and is the only thing above that is safe merely because the SSD is fine; it
was declined, and it would touch the human's repos. *Write the list down in passe's own file as
well* is belt-and-braces against Claude Code changing where it keeps session records, and buys
nothing on any day that has not happened.

> yes, leave it at 3
>
> — the user, 2026-08-17, on leaving it at *nothing further*

So the claim this feature rests on is deliberate and singular: **the record is the backup.** If
Claude Code ever stops writing `~/.claude/sessions/<pid>.json`, or starts sweeping stale ones at
startup, B is gone with it and there is no second copy — that is the accepted cost of having nothing
to keep in step.

**`sessionsDir()` moves with `RELAY_QUEUE_DIR` now**, alongside the queue, `window.json`, `closed`
and `taskHome()`. Passe signals what it finds in that directory and now *deletes* from it, so a
rehearsal reading the real one could freeze a session the human is using or forget a record that was
going to bring one back. It also makes the scan testable for the first time: `restore.test.ts` calls
`scan()` against records it wrote itself, which `pause.test.ts` still must not do.

**And the screen moves with it too — a rehearsal opens on the second one.**

> when testing podium, open it on my second screen, to not interfere with my work
>
> — the user, 2026-08-21

Everything the variable moved until now was a path. This is not one: passe's window has always
come up on the primary display, which is right for the window that is really being used and wrong
for every rehearsal of it, because the primary display is the one with the menu bar, the Dock and
the work on it. A probe round holds the screen for twelve to fourteen seconds, and the harness could
only say *expect to have interrupted somebody*.

So `rehearsing()` is the same variable asked as a question, and `stage()` answers with the largest
display that is not the primary — largest because `create()` sizes itself off the display it lands
on, and a run on a small screen is testing a narrower document column than the real one. Hung off
`RELAY_QUEUE_DIR` rather than a switch of its own: a second variable you have to remember is one
that gets forgotten in exactly the run that needed it, and every probe already sets this one.

**And it stops taking the keyboard, which the screen alone did not fix.**

> Oh. Damn. That interrupts my work though. Is there nothing we can do?
>
> — the user, 2026-08-21, on the focus steal surviving the move

There was, and it was worth measuring rather than asserting. Sampling the frontmost app once a
second through a round: with `surface()` as it was, `Slack … Slack, Electron, Electron, Slack …` at
exactly the second the document landed; with a rehearsal shown by `showInactive()` instead,
`Slack` for all thirteen seconds. Nothing in a round needs the OS keyboard — every keystroke a probe
delivers is synthetic, through `sendInputEvent` or `executeJavaScript`. That round predated
`windowUp()`, which now keeps a visible window from surfacing at all — so what this governs is the
away routes, and an attempt to re-demonstrate it on the rebased build with a hand-written queue
ticket never reached `surface()` at all, which says more about the fabricated ticket than the code.

The cost is exact and it is why the steal is not simply deleted. `isFocused()` on a view reads false
for *every* view while the window is not key, so the `overlayHasKeys` / `docHasKeys` pair — what the
harness calls the answer — comes back `false/false` whether an arrival was handled correctly or not.
What survives a quiet round is `caret=text@9` holding and `docCaret` flipping to relay's editor,
which is *nothing moved under the human*; what does not survive is *which view has the keys*. So
`PASSE_STEAL=1` exists, a focus round sets it and pays the interruption knowingly, and every
other kind of round — bounds, compositing, ordering, the band — no longer pays it at all. The old
harness line, *there is no invisible mode worth having here*, turns out to be true of exactly one
question rather than all of them.

Two things it deliberately does not do. It does **not** avoid the display the *pointer* is on, which
is the better guess at where somebody is looking — "my second screen" is a place, and a rule that
followed the mouse would put two runs on two different screens, which is precisely the comparison
`PASSE_NOFIX` exists to make. And it does **not** stop the keys being taken: a document arriving
still calls `app.focus({steal: true})`, on whichever screen, because that is the behaviour under
test. The second screen buys back the screen, not the keyboard.

With one display — a laptop alone, a lid closed since the last run — there is nowhere to go and the
window comes up where it always did. That case is said the louder of the two on the way up, because
it is the old behaviour arriving unannounced at the one moment somebody has stopped expecting it.

**A document may now be dismissed without dismissing the queue.** `:q` in relay's keymap is
`window.close()`. In relay's window that closed the window, because the document *was* the window;
here it destroys a view and would leave the frame holding a corpse — the line still ticking beside a
dead half that can never be shown in again. Passe rebuilds the pane, dismisses **only that
document**, and shows the next. The red button still dismisses everything in the queue, as before. This
does change what `:q` means, and it is four lines to revert.

**An empty queue is a page, not a relay.**

> relay still shows "idle" relay once queue is exhausted. Instead we need to show an empty window
> with "queue is empty" message
>
> — the user, 2026-08-17

Two things had made the empty queue a *document*: relay's window closed when the queue ran dry, and ⌘N
needed a document to type in. The overlay answered the second and this window answers the first — it
is the human's window, and the line is worth having on its own — so what is left is a page passe
renders: `ui/empty.html`, *the queue is empty*, and the key that fills it. Nothing is spawned,
nothing queues, and there is nothing to bury on the way out — which retires the most delicate
argument in this file, that a blank started a moment before the window goes waits for ever for a
screen nobody will give it, because a relay gives up only on a close newer than the moment it went
in the queue.

**And a blank already in the queue is ended rather than shown.** relay gives rank `idle` to exactly
one thing, the blank a window starts for want of anyone else — a task the human types into one is
promoted, and demoting it restores the rank it entered with, so nothing else can arrive wearing it.
Passe no longer starts them, so one in the queue is a leftover: relay's own shell held the window
before a takeover, or the takeover's `kill -9` ran no handler that would have buried it. Nobody is
waiting on the other end of a blank, which is what makes ending one different from ending a
document.

Passe overrules relay nowhere at all. The usage pane owns the window's left edge and its traffic
lights. Relay's document starts at the top of the middle column, unchanged; nothing is injected into
or removed from relay's page.

**The scan is ported, not shelled out to.** `Overview --json` as passe's data source was the
alternative and would have kept one implementation. Rejected: a Swift process spawned every two
seconds for a read that is two dozen `readFileSync`s in the process that already exists. The count
of implementations stays where it is (`supervisor/sweep.sh` and this) **provided overview's app is
retired once passe replaces it** — otherwise it becomes three, and the README's promise that the
sweep and the graphical twin cannot disagree gets harder to keep.

**Tokyonight, relay's own values.** Not a second palette that looks similar. The line pane is a
shade lighter than the document beside it (`#1a1b26` against `#16161e`), which is the whole visual
argument of the window: this side is the frame, that side is the thing being read.

**A worktree is taken back by passe, never by its agent.** The line already knows the worktree,
its repository and the exact pane to close, so cleanup does not need a conversational path or a
self-terminating command inside the session. The directory goes first, the branch follows only when
`git branch -d` accepts it, and the session goes last.

The ordinary path keeps git's own interlock: `git worktree remove` is plain and unforced, so tracked
or untracked changes make it refuse and nothing after it runs. The explicit destructive path runs
`git reset --hard HEAD` and `git clean -fd` first, then follows that same path. It discards working
files, not committed history; an unmerged branch still survives. `src/teardown.test.ts` uses a real
repository and real linked worktrees for both paths.

**The two choices live under Tear Down in every session-with-a-pane right-click menu.** Passe does
not infer that only an idle session may be finished: the human can take back a worktree while its
session is mid-turn, holding a document open, or stopped where it stands. The main process resolves
the session again when the choice arrives, so a stale row cannot target something that has already
gone. A **no window** row stays the separate `end it` case because its worktree may belong to the
replacement session whose pane is still live.

**The outcome needs somewhere to go, and it is the first line in this pane that is not a reading of
the machine.** A success has no row by the next scan, so `#notice` sits under the list and carries the
sentence worth having: *the worktree is gone; `proj-101` was kept — git does not see it as merged*.
A squash merge lands the commits under new SHAs, so git reads the branch as unmerged; teardown then
asks GitHub, and a merged PR whose head is exactly the branch tip counts as landed. The note is left
for a branch neither of them vouches for.

The same line carries the other thing a teardown can leave: a session that would not close. The
worktree is genuinely gone — so this is not a failure — and something is still running where it was.
Its record is deliberately *not* deleted in that case, inverting the rule above: a record with no
process behind it is a false offer, but a record with one is the only reason the pane can still draw
the row. Taking the row away and leaving the session is the single worst outcome available here, and
it is what discarding `killSession`'s answer would have quietly produced.

**A row goes bright from 130k, and orchestrator mode is why the number is 130k.** Promotion —
ticking a session to direct subagents instead of working — was removed on 2026-09-17 along with
the harness gate behind it. The threshold outlived it. The reading that set it was about the
session rather than the promotion: the gate refused a promoted session any new subagent from 150k,
one delegation cost the parent a median 12k, so what was left of a window past 130k bought too few
delegations to be worth splitting the work up for. Of the two rows ticked past it, one was ticked
at 149k and told *no new subagents* ninety seconds later, the other at 177k and never delegated
once — and **nothing on either row said the session was full**, because the pane read the
transcript for the last words and the steps and walked past the usage lines in the same bytes. The
brightening is what fixed that, and it is all `tooFull` does now. The 150k auto-handoff is separate
code and a separate number.

**⌘R reads a store that was already there, and what a row costs is what decided its
shape.**

> both, cmd+R should let us search both current task and all tasks, default all tasks
>
> — the user, 2026-09-02

2,719 rounds are on disk under `~/.relay`, back to 11 August — every document an agent
has put in front of him, what came back, and the diff of his edits — and there is no
index of any of it: relay writes a directory per round and never deletes one. So the
list is a survey of what each field on a row costs. `meta.json` is the obvious read and
the wrong one, at 879 ms for the store, because everything a row needs is cheaper
somewhere else:

- **The stamp in a round's own name dates it**, and opens no file. It is fixed width, so
  sorting the names is sorting the times.
- **Two `stat`s beat a `readdir`.** Asking each round directory what it holds costs
  15 ms over the store when `sent.md` and `accepted.md` are asked for by name, against
  174 ms for listing 2,719 directories — and those two files are the only entries any
  reader here cares about.
- **`accepted.md` being there is the answer state**, and it is not merely the cheaper
  signal but the truer one: six rounds have the file and no `accepted` field beside it,
  and five carry `abandoned` with an answer sitting in the directory.
- **relay's ledger names the task**, so 352 directories answer for all 2,719 rounds.
  `about.ts` already reads that ledger the other way round — one task's rounds, where
  this wants every round's task — so what the two readers know about a round's name is
  exported rather than copied. Two readers of one directory disagreeing about what a
  round is called is the one way this breaks while both halves look correct.
- **The title is the only read worth making.** 77 of these rounds are called `report` and
  76 `done`, so the name relay filed it under is no title at all; the document's own first
  markdown heading is. **4 KB of the front finds every heading on disk** — 2,545 of the
  2,566 are on line one and the deepest is 3,267 bytes in — where `history.ts`'s
  equivalent knee was 96 KB, because a relay document is written to be read and a
  transcript is not.
- **`shown` is read for 143 rounds and no more.** It is the difference between *nobody
  answered this* and *this never reached the screen*, and only nine rounds in the store
  have ever carried it, all of them abandoned and none with an answer. So `meta.json` for
  the unanswered rounds alone is ~40 ms and misses nothing.

End to end that is **943 ms for the first ⌘R and 46 ms for every one after**, which is
`history.ts`'s bargain struck for a better reason: an answered round is finished, and a
finished round is never written to again. It is also why `relays()` takes a `beat` and
the window hands `stillHere` in, exactly as `listPast()` did — a second of reading on
the thread passe's heartbeat is timed on, against the ten seconds of quiet after which
a relay in the queue concludes this window is gone and puts one of its own up.

**Per-row detail is lazy, and that is the whole reason the list is fast.** What came back
on a round is two whole files diffed and one look at its worktree: 1.2 ms for the round
the highlight is on, 3.2 s for all 2,728 of them. Folded into the list it would take the
first ⌘R from one second to three and a half, to answer a question about the single row
he is looking at. `history.ts` split its tail read out of its list on the same arithmetic
and a smaller number.

**A clip of `accepted.md`'s front is not his answer.** That file is the whole document
*as he left it*, so 2,137 of the 2,216 rounds he edited open on the line they were sent
with — a head read there would just reprint the row's own title. What a row shows instead
is the first line `accepted.md` has that `sent.md` does not: `yes`, `go`, `Wait for
Thielo's review`, found on 2,143 of the 2,584 answered rounds. Code fences are skipped
because 800 of the edited rounds open on one — a block he ran comes back with its output
fenced under it — and so is any line with no letter or digit in it at all. The two kinds
of answer that have no such line are said in words rather than left blank: the 356 that
came back byte-identical, which is *accepted as sent* and an answer in itself, and the 59
he answered by striking an option out, where the line that is gone is the option he
refused and putting it on the row would say the opposite of what he decided.

**The torn-down worktree is the common case, so the row says so before the key is
pressed.** 2,105 of the 2,728 rounds ran in a tree that no longer exists, 611 still
stand, and 12 never wrote a `cwd` down at all. relay decides the same thing in `read()`
and hands its page `runnable: !!round.cwd`, so the blocks in a past document refuse —
*after* it is on screen. One `lstat` on the highlighted row says it in advance, and none
of the 2,716 recorded `cwd`s ends in a symlink, so that `lstat` and relay's own `stat`
disagree nowhere.

**How well it renders was a choice of three, and the middle one was struck out.** The
default offered was the markdown as written, monospace — passe has one dependency and
no renderer. The other two, in order of work, were a small renderer in passe for
headings, tables, fences and bold, which would have stopped short on the 266 of these
documents that carry HTML and the 48 with an inline SVG; and relay serving a stored round
read-only for passe to draw. He deleted the middle bullet and left the last, which is
the only one of the three that changes relay as well as passe and the only one where a
round looks exactly as it did the day it arrived.

> full document, with comments but it is not editable, visual mode works though so that I
> can copy text
>
> — the user, 2026-09-02

**So relay gained one mode, and it is passe's.** `relay --read <round>` serves that
round on loopback, prints the URL on the first line of stdout and then waits until it is
killed: it joins no line, files no round of its own, counts nothing against the task and
answers nothing. `doc` is `sent.md` and `prefill` is `accepted.md`, which is the whole of
his own lines being lit against the agent's — the same diff he was looking at while he
typed them — and a round he never answered has the two the same and lights nothing. It
chdirs into the round's `cwd` before serving, because that is where the run blocks, the
terminal pane and `gf` all look. Passe spawns it, resolves on that first newline
rather than on the child exiting, and SIGTERMs it when the read goes.

**The round is drawn in a view of its own over the document column, and that is what the
plan's promise costs.**

> The line underneath is untouched. Nothing waiting is dismissed and nothing is answered —
> reading an old document does not cost you the new one.
>
> — the user's plan, accepted unchanged, 2026-09-02

Both halves of that would be gone if the round went into the document pane. `tick()`
re-`show()`s the first document in the queue whenever the pane is holding something else, so a past
round loaded there would be undone 120 ms later. And `showing` — which `refreshReport()`,
`sweep()` and `noteClosed()` all read as *the document in front of him* — would have
stopped naming the live document, so the card over it, the pane's own row and the note
written on the way out would each have been about a round from three weeks ago. Measured
headlessly across a read: `showing` holds at `127.0.0.1:50507` while `reading` goes to the
round's id and back, and the pane still has its own document and its keys afterwards.

**Its bounds are the document column's bounds.** The read view begins at the top of the middle
column, over the live document. The traffic lights sit over the separate usage column, so neither
view needs to reserve a header strip.

**The read view is built per read and destroyed on teardown**, unlike the reusable overlays,
which are built once on the press that first needs them. `:q` in relay's page destroys
the webContents, so a view kept for the next round would be a corpse. Teardown is one
function reached from three places — `esc`, `:q` and passe going — and it is guarded
against re-entry because `close()` fires the `destroyed` it is called from. The thing
that had to be measured rather than assumed: **a destroyed `WebContentsView`'s
`webContents` is `undefined`, not a destroyed object**, which a headless round caught as
an `uncaughtException` on the `:q` path — thrown before the keys were handed back, so a
`:q` left the document pane deaf where an `esc` did not.

**`esc` closing the read costs the read vim's own `esc`.** It is claimed in the frame,
for the reason the overlays claim it there — a page that failed to load answers no keys,
and what is left is a blank view over the live document with no way out — and inside
relay's page that means visual mode cannot be left with it. He asked for `esc`, so it is
`esc`, and nothing about copying a line is lost: `v` toggles the mode back off and a yank
needs no `esc` at all. It is the one key in a read that does not mean what it means in
relay.

**The scope toggle compares task *names*, not paths.** relay's ledger spells the older
rounds' worktrees the way they were spelled before `~/repos/worktrees` became a symlink
into `~/development`, so an old round's path and the live document's path for the same
tree do not compare equal — while `name()`, the last two segments, is identical across
both spellings. It is the same two-era problem `roots` solves in `worktree.ts` and
`physical()` in `about.ts`. With nothing in the pane there is nothing to narrow to, and
the footer says that as a state rather than leaving the key to do nothing quietly.

**`⇥` is the scope toggle because ⌘R was the key that got him there**, and it is `moveOf`
plus one answer rather than a table of its own. `roundOf` answers `"scope"` for a plain
`⇥` and delegates everything else, so the chords the two cards share cannot drift apart —
the tests assert that by asking both functions rather than restating one of them.
`⇥` has to be claimed at all because `moveOf` calls it *typing*, and typing a tab into a
search field is the browser taking the focus off the one place the card's typing has to
go.

**⌘R had to be taken off `View → Reload`, and only one of the three ways to do it is
honest.** `{ role: "reload" }` supplies `CmdOrCtrl+R` implicitly. Settled headlessly
against Electron 43's native menu model:

- **`accelerator: ""`** — `_getAcceleratorForCommandId` answers `""`, so the role's
  implicit key is never consulted, the native accelerator text matches a genuinely unset
  item, and `click()` still reaches `webContents.reload()`. This is the one used: what was
  wanted was the key, not the command, and the item stays in the menu and stays clickable.
- **`registerAccelerator: false`** leaves `CmdOrCtrl+R` in the model and is documented
  `@platform linux,win32`, so on darwin it promises nothing and elsewhere it draws a
  shortcut it will not honour.
- **Dropping the role for an explicit `click`** does not compile here at all: `click`'s
  window parameter is a `BaseWindow`, which has no `.webContents` — this window is a
  `BaseWindow` with views in it rather than a `BrowserWindow`.

**The relay a read spawns has `CLAUDE_CODE_SESSION_ID` deleted from its environment**,
and this matters more than it looks. relay's gate latch is keyed on that variable and
passe inherits it from the agent that started passe, so a `--read` exiting with it
set would lift the gate of a live agent that is still waiting for an answer, in a round it
has nothing to do with. relay guards it too — `if (args[0] !== "--read") unlatchOnExit();`
at its `cli.ts:84` — and it is guarded twice on purpose, because the failure is invisible
from either side and belongs to neither.

**A read writes its run log to a scratch directory of its own, not beside the round.**
Before that was fixed, a `⌃↵` inside a read opened `run-N.log` in the round's own
directory `"w"`, the numbering starting over in every process — and `run.ts` `unlinkSync`ed
it when the output turned out short enough to stay in the document. 61
rounds in the real store carry 62 `run-*.log` files between them, one of them 23,893
bytes and named by the document that points at it, and there is no backup route on this
machine: reading one of those rounds and pressing one key would have destroyed it. It
fired twice before it was found and forensics showed nothing of his was lost on either.
The fix is relay's `d9729fe` — an `mkdtemp` directory made on the first command a read
runs and taken away when the process ends, on passe's SIGTERM as well as on an ordinary
exit. What is on disk in a round is what he accepted that day, and a command run out of a
past document is not part of that record.

**Every session keeps one log, and passe is the way in and out of it.**

> Each session should get it's own notebook, where it writes everything about the task starting form
> the very beginning, what promted it, what is the goal, what is status of all subtasks. Same as
> relay, the document han code blocks, commands, tables, html diagrams etc. Fleet right click has a
> menu item to open this notebook. It opens in podium the same way a relay does. Any edits to this
> document get sent to the respective session one the document is closed, which is the same hotkey
> as for accepting a relay. All handoffs should point to this document instead of their own.
>
> — the user, 2026-09-08

Everything about the shape was already in that paragraph: a relay document, opened from the row
menu, edits going back to the session on the accept key, and the handoffs pointing at it. Two relay
rounds settled the four things it left open.

**It is a second document, and `--about` was retired rather than grown into it.** The offered
default was the about file grown up — everything above the first `##` stays the card's paragraph,
everything below is the log body, one file and one habit. He struck it and wrote the
alternative out in full:

> The --about feature is fully retired, cmd+N opens the notebook for the active relay. Also in the
> fleet pane the on screen relay is subtly highlighted and appears at the top of the panel.

Which is the right call for a reason the offer had backwards. The card's whole discipline was *one
question, one answer, nothing else* — the file was cut back to a single paragraph precisely because
a card built out of a longer document's leftovers carried progress into a place that was not for
progress. A log is that longer document. Keeping both means the same session maintaining two
files that say overlapping things, and the one that is cheap to skip is the one nobody reads. So the
card went, `~/.task/about/` went, and relay's own `--about` flag went with them.

**⌘P, and New Task keeps ⌘N.** He wrote `cmd+N` above, which was already the compose box. Asked
which of the two keys the log should take, he took ⌘P — the about card's key, freed by the
card's retirement, and free in the first place because pause had given it up as overkill a month
earlier. ⌘N moving to ⇧⌘N was the struck option: the key you press many times a day does not move so
that a key you press occasionally can have it.

**One log per ⌘N task, and it follows the session rather than the tree.**

> Essentially every task started with cmd+N gets 1 notebook. A session can move from one worktree to
> another, so the notebook should persist between the moves.

So the id is the ⌘N round id, not the worktree — a worktree-keyed file would be a *new* log
every time a session was re-rooted, which is exactly when the history in it is worth most.
`~/.task/logs/at/<slug(worktree)>` is a one-line pointer per tree saying which log that
tree is on, and `passe --log <path>` writes it: the log does not move, the new tree
claims it. Two trees pointing at one log is a legal state and needs no coordination, which is
what a session mid-move actually looks like.

A tree that has claimed nothing yet falls back to `roundFor`, which scans `~/.task/rounds/*/worktree`
newest first and compares on `realpath`. That comparison is load-bearing: `~/repos/worktrees` is a
symlink into `~/development/worktrees`, and the two spellings appear in files written weeks apart.
It is the third place in this codebase to hit that — `physical()` in `about.ts` and `roots` in
`worktree.ts` are the other two.

**The log is written before the session exists.** `startTask` writes `accepted.md`, then the
log, then runs the hook. So the session's first turn opens a document that already states what
was asked, in the human's words, instead of composing one out of a prompt it was handed. The
alternative — the session writes its own log on its first turn — makes the first turn's honesty
the thing the whole document rests on, and a first turn is exactly when a session knows least.

**What reaches the session is the diff.** The whole accepted text was the struck option. The session
has the file; what it does not have is which lines moved, and a full document pasted into a pane is
a wall the agent has to diff by eye. The path goes with it, so re-reading is one `cat`.

**A session that wrote the log while the window was open keeps its own version.** This is the
one race here and it is real: the window can be up for an hour while the session works and updates
the file. `logWrittenAt(path) > was` catches it, the file is left as the session wrote it, and
the edits are still sent as a diff — so his changes reach the session as instructions rather than as
a silent overwrite of work done since. Neither side loses anything; the agent is told which of the
two happened.

**It jumps the queue rather than joining it.** `jumpLog()` runs at the top of the same 2s tick
the line does and sets `asked` to the log's ticket the moment it appears. A log is asked
for by a key press a second ago — queueing it behind four documents waiting since this morning makes
⌘P look broken. Only one log is in the queue at a time. Choosing **Log** on another line
row puts the first one away with **⌃O** semantics and opens the selected row's log after its
relay exits, so two logs never need an order.

**The 150k auto-handoff carries both files, not one.** Two of the three offered options discarded
`handoff_doc.py`'s generated extract — the transcript chain, files written, commands run, the exchange
count. He kept it: the log is `--handoff-file`, and the extract rides along as a second file the
message names. The log is what a human wrote and curated; the extract is mechanical and complete.
Replacing the second with the first would have traded a lossless record for a readable one, when the
handoff message can simply name both.

**Every log on disk is reachable without a live session, and the key is ⌘⇧P** — *superseded on
2026-09-09: it is the* logs *command in the palette, and `⌘⇧P` is dead.*

> Make all notebooks searchable and openable from podium
>
> — the user, 2026-09-08

Both ways in were session-shaped: `⌘P` takes the log of the session whose document is on
screen, `Log` in a row's menu takes a row's. But a log is the document of a task, and
tasks end — 4 of the 15 on disk have no tree left to open in, so the majority case was the one
nothing reached.

The struck options were both about the key. **`⌘B`, its own letter in the ⌘O/⌘R family**, was the
near miss: it is free, and the card is ⌘R's to the pixel, so a third letter would have been
consistent with the family. `⌘⇧P` won because the shift is what the list *is* — the same noun, all
of them — where a new letter would say the two are unrelated. **`⌘P` with nothing on screen opening
the list** was struck for a harder reason: that combination writes to stderr today, and making it
open a card instead gives one key two behaviours chosen by what a pane happens to be holding. A key
you have to look at the screen to predict is not a shortcut. **That second ruling is superseded** —
the palette below takes `⌘P` and answers the objection instead of avoiding it, by making the two
behaviours two rows you pick between rather than one key that guesses.

The document went up with all three defaults marked and came back byte-identical — an empty
`diff.patch` in `20260908-144350-ask`, which is how a document whose defaults are already marked
gets answered.

**`↵` opens the log rather than drawing it.** The struck option was ⌘R's: `relay --read` over
the document column, nothing editable. That is right for a past round, which already happened and
cannot be answered twice. A log is not that — it is being kept, and the reason to open an old
one is usually that something in it is wrong. So `↵` is `⌘P`'s behaviour exactly: editable, jumping
ahead in the queue, and accepting writes the file back and sends the session the diff. Not a second
implementation of it, either — `raiseLog(path, owner, cwd)` is shared, and `⌘P` became one of
its two callers.

What that costs is one state ⌘P never had: a log with **no session on it**. It is still
opened, still written back on accept, and nothing is sent — said on stderr, because a drop nobody
is told about is the failure the ⌘P work was most careful to avoid.

**The search reads the body of every log.** The struck option was title, task and id only,
which is cheaper and thin: a log is a long document and its heading is usually the *task*, so
searching headings only finds what you already knew the name of. `webhook` over the real fifteen
finds five, and two of them never say webhook in a title or a task. Reading the bodies is affordable
because they are already in hand — every log's whole text rides in with the list, 225KB of it,
and the read costs 33 ms cold and 23 ms warm with no index to keep current. That number is also why the
card is not on the two-second tick: nothing here changes unless a session writes, and the keystroke
can pay for the read itself.

**An id that cannot be inverted says so rather than naming a guess.** `about.slug(task)` hashes the
whole path, so a log named after a worktree cannot be read back into one. The inversion runs
the hash *forward* over every path that is written down — the live sessions' own, 30 round records
in `~/.task/rounds/*/worktree`, and 65 worktree directories that still exist, each in both the
`~/repos/worktrees` and `~/development/worktrees` spellings, for 180 ids in hand. That resolved 14
of the 15. The miss is a tree torn down that never had a ⌘N round, and its row reads `no tree
written down`; the alternative — a best guess at which repo it came from — would have put a wrong
cwd in front of a document full of shell blocks.

**⌃O closes it without answering it.**

> ctrl+O should close the notebook
>
> — the user, 2026-09-08

There were two ways out and neither was one key. `⌘X` is relay's accept: it closes the log and
pastes the diff into the session's pane, which is right for edits you meant and wrong for a document
you opened to read. `:q` closes without replying and is the gesture that already means this
everywhere in relay — but it is three keystrokes, in vim normal mode, with the cursor out of a
terminal pane. `esc` was never available: the log is a vim editor and `esc` is vim's. So the
close key had to be a `⌃` chord, and `⌘O` was the old sessions when this was decided.

So `⌃O` sends nothing. A second key for `⌘X` would have been a synonym; what did not exist was a
one-key *put it away*. It is not a new path either — it closes the document pane's page exactly as
`:q`'s `window.close()` does, so `dismissed()` runs, the log's relay takes the same `SIGTERM`,
and the next document comes up. The relay then exits on a signal rather than 0, and the exit handler's
`code === 0` is what keeps the diff from being sent and `saveLog` from being called. Two gestures
on one path cannot drift apart, and the discard is a consequence of the existing contract rather than
a second rule beside it.

The cost is real and it is stated where it can be read: text typed into the window and then closed
with `⌃O` is in `~/.relay/<round>/draft.md` and nowhere else — not in the log, not in the pane.
The guard against paying it by accident is that the key only fires when a log is the document
on screen, with no compose box, palette, sessions list, relays list or read standing in front of it. A close key that
reaches a document you cannot see is a close key that eats work.

What counts as *the log* is the ticket's `source` being a `~/.task/logs/<id>.md` path, not
passe's own `logPath` — the two are the same set, because `openLog` only ever spawns a
relay on a path `openLogFile` returned, and the first can be staged in a private tree while the
second cannot. That is the difference between a wiring nobody has run and one with a round behind it:
`reference/shut.sh` stands a real relay on a log path, presses the key through a headless `shut`
verb, and asserts the pane is empty, the relay gone and its ticket with it — then runs the same round
on a plain document and asserts all three are untouched. The second arm is the one that means
anything. A key that closed whatever was on screen would pass the first.
**⌘P is a command palette, and the four cards are four commands in it.**

> cmd+p becomes the command pallete searching notebooks / relays / sessions are commands
> invocable from the command pallete as well as revealing curent relay's notebook.
>
> — the user, 2026-09-09

Four keys had accumulated for four cards — `⌘P` the log of the session on screen, `⌘⇧P` every
log on disk, `⌘R` every round, `⌘O` every conversation — and each new one had to argue for a
letter. `⌘B` had already been struck once for being *a new letter that says the two are unrelated*.
A palette ends the argument: the next thing worth reaching is a row, not a chord.

**The field searches the commands, and nothing else.** *"No it only seaches within commands"*,
written against a mock of one flat list mixing logs, rounds and conversations. That mock is
dead, and the correction is also what keeps the key instant. Measured before it was built, whole
process each, ~0.25s of Electron start included:

| list | rows | warm | cold |
| --- | ---: | ---: | ---: |
| logs | 20 | 0.30s | 0.30s |
| relays | 3763 | 1.53s | 17.5s |
| sessions | 1024 | 1.16s | 48.8s |

One flat list would have made every `⌘P` cost the slowest of the three. The commands are a literal
in `src/palette.ts`, so nothing is read until one is run.

**A command scopes the palette in place, and `esc` comes back.** His default left marked: the rows
become that kind's rows, and `esc` returns to the commands rather than closing everything. What
ships is the three existing cards, handed the keys by `runCommand()` with `handedOff` recording which
one, and `endExplore(back)` / `endList(back)` / `endBrowse(back)` reopening the palette only for the
page's own close and the view's own `Escape` guard — the cross-calls between overlays pass no flag,
so they never bounce back.

**The three list pages were kept, and that was mine rather than his.** The option text he marked said
`ui/history.html`, `ui/relays.html` and `ui/logs.html` "become one file". They did not. From the
outside the behaviour is what he marked; the file count was a gloss on the mechanism, and the fold
would have been a 1500-line rewrite of three proven pages to change nothing anybody can see.

**`⌘O`, `⌘R` and `⌘⇧P` go dead rather than landing on the palette.** *"nothing, just clear those"*,
written into the heading that asked what the three keys do afterwards; and when `⌘⇧P` was built to
open the palette anyway — one key with a spare shift is harmless — the answer was *"no, it goes
dead"*. Off a Mac the chord is `⌃⇧P` and the shift is already spent there, so it still opens the
palette. `src/chord.ts` holds both facts as a pure function over a keypress.

**`⌘P ↵` is what `⌘P` was.** *this session's log* is the first row and starts highlighted, so
the old gesture is two keys and reaches nothing on the way. Its one failure — nothing on screen, so
no session to take a log from — is on the row before you run it and under the field after, which
is the stderr line the palette exists to have stopped writing.

**The binding has its own proof, because a harness verb is not a keystroke.** `⌘⇧P` once shipped
unreachable: the card was green through the harness four times over, and `claimKeys` was eating the
chord before the menu accelerator could fire. So `reference/press.sh` sends the press itself through
`webContents.sendInputEvent`, which runs the frame's own `before-input-event` — `⌘⇧P` opens nothing,
`⌘P` opens the palette, and the same round walks `run logs` → `esc` → `run relays` → `Tab` →
`esc` to show the way back and `⌘R`'s scope key do not fight. Nine assertions, in the dark, on the
second screen. What it does not reach is the native menu item on the same accelerator; both routes
end at `openPalette()`, which is cheaper than settling which one wins.

## Workflow tasks

A workflow is selected from ⌘N and edited through Task ▸ Workflows. Its YAML lists phases;
every phase must explicitly name its agent, model, effort and instruction. No missing-config
fallback. The default sequence is Research (Claude Opus xhigh), Architect (Astra high),
Implement (Claude Opus xhigh), Review (Astra high), Deploy (Claude Opus xhigh).

Passe owns the handoff, using its existing lifecycle rather than TNTCS or the obsolete task
hook. Each phase is a fresh session reading the same log, with prior transcripts available
as references. A context handoff continues the same phase and configuration.

The phase goal and completion rule must be explicit in its prompt. Passe supplies a unique
completion-file path under the log directory. The agent writes the log, creates that
file only when the goal is met, and stops. Passe advances without an approval gate. No going
back or rerunning phases. Review fixes and retests its findings within Review; Deploy follows
the documented authorized procedure and verifies the result, preserving action-specific guards.

A task keeps the exact YAML accepted at its start. Durable progress and pending successor identity
survive a restart of passe, and a phase's own session is held by conversation, worktree and harness,
so restoring or reviving it does not cost the workflow its session. A run whose session has gone
blocks and starts nothing in its place, and picks up again if that conversation returns. The new session must be ready and recorded before the old pane goes;
an uncertain or failed launch blocks instead of starting duplicates. Final completion retains the
last session. See README's Workflow tasks section for the schema and failure behavior.

## What only exists once they are one application

overview's brief has a section called *Things that turned out not to be knowable*, and the first
entry is **which relay window is on screen** versus queued behind it. Two readings were taken, the
second refuted the first, and the label was removed.

Passe *is* the window. It knows the URL it is showing; the ticket at that URL carries the relay
process, whose ancestry reaches the asking session. So the row whose document is on the screen right
now goes to the top and is highlighted in blue. It needs no “on screen” words: the highlight is the
state. Both Claude and pi sessions enter the same process-owner index before the relay is joined; an
index built from Claude's session records alone made every pi document invisible to this feature.
This is not a feature that was added — it is a fact that could not be had while these were two
applications, and it is the strongest argument that this is a merge rather than two panes glued
together.

The same seam opens two more, both deliberately **not** built yet:

- **Reordering the queue from the line.** A needs-you row is a document queued behind the one on
  screen; clicking it could bring it forward. relay's queue is FIFO among agents on purpose, and
  *the queue is invisible* is a settled decision there, so this is a change to relay's design and
  not a feature of a window.
- **Starting a task on a session's behalf.** ⌘N opens the overlay, and the overlay knows nothing
  about the line beside it. Pressed on a row — or with a row selected — it could hand the hook a
  repo it did not have to resolve, or a session to continue rather than a worktree to make. That is a
  change to the hook's contract, not to a window.

## Taking the window over

Passe and relay's own shell lock each other out, which is the point, and it makes the handover the
awkward part rather than the running. `bin/takeover` is that handover, and every step in it is a
failure that happened on the human's screen first:

- `kill -9` on the window is not enough. Waiting relays notice a dead window within 250ms and one
  starts relay's own shell, which takes the lock before passe finishes booting — so takeover
  replants `window.json` in the same breath as the kill and keeps it warm while passe boots.
- The dead window's **helper processes survive the kill** and keep Chromium's singleton socket
  connectable — they inherit the listening descriptor — so the next Electron is told a window is up
  when nothing is running. Takeover reads the children *before* the kill and kills them too.
- A relay run block **cannot kill its own window**: the block runs in a pty owned by the relay CLI,
  in the process group of the window it is killing. Takeover starts passe `nohup` + `setsid` and
  does not exit until it has *seen* passe holding the window — or says why not and hands the slot
  back so relay puts its own window up.

It never writes `~/.relay/closed`, so nothing in the queue is dismissed by a takeover. Rebuilding `dist/`
does not touch the running instance; the window in front of the human is the build installed last.
A new build comes from GitHub: **Task ▸ Install Update** runs `bin/install-build`,
which swaps `~/Applications/Passe.app` for the newest release and ends in the new app's `bin/takeover`.

**A silence is a bug here.** Passe exiting 0 without a word when the lock was already taken was
indistinguishable from a failed handover, and cost an hour; the same silence in Electron's promise
handlers hid a broken boot until `unhandledRejection` was reported out loud. Both now say what
happened on stderr.

## The pane a record names is not the pane tmux has

> feature/proj-104-cart-ids is working but is shown in fleet as idle
>
> — the user, 2026-08-24

It was not shown as idle. It was shown **twice** — once in `idle`, once in `working`, same worktree
name — and `idle` reads first, so the idle one is the one found.

Two live `claude` processes were in that worktree. The second was three days old: its session had been
rebuilt on the Friday, the tmux session kept its name and got a new window, and the old one's `nvim`
was reparented to `init` and kept its agent alive under it. No terminal, no pane, nobody able to type
into it — and every test passe makes said *live session*, because they all were: the record is on
disk, the pid runs, and the command line carries its own session id, which `isItsProcess` treats as
decisive.

**So "the pid is its own" was necessary and not sufficient.** That rule was written for a pid handed
out twice by the ring; this is the other direction — the right process, in the wrong place. What
settles it is the fact passe had never read: `tmux list-panes -a`, once per scan beside the `ps`,
and a record naming a pane tmux does not have is a session with no way in.

**The consequences were not cosmetic, and both come from the same line of code.** `focus` and
`killSession` each split `<session>:@<window>.%<pane>` on the colon and act on the half in front —
and that half still resolved, because the *name* is what a rebuilt tmux session keeps. Clicking the idle row
switched to the tmux session and landed on the agent that was working; the window and pane selects
failed silently on the way. A teardown from that row would have run `kill-session` on the session
doing the work. Both now check the pane and refuse, and `Session.tmux` is dropped for a stray, so
every consumer downstream is right by construction rather than by remembering.

**A fifth group, and it outranks `paused`.** That is the one place this disagrees with the rule
above it, and the reason is what the reader would do next: a hold is a state you can undo and go back
to, and a stray is not. *Resume* on a session with nowhere to resume into is the same broken promise
as *idle* on one, one group further down.

**`end it` is not `tear down`, and the distinction is the whole point.** The worktree under a stray
belongs to whichever session still has a pane in it — that is how the pair gets noticed — so nothing
goes but the process and its record. And it does not stop at `SIGTERM`: this one ignored it, and so
did the nvim hosting it. A session with no terminal has nowhere to write the shutdown it is
attempting. Ask, wait, insist, then check — a delivered signal is not a stopped process, which is
exactly what `teardown.ts`'s `signal()` reports and all it can report.

**A tmux that cannot be asked strands nobody.** `panes()` answers `undefined` rather than an empty
set when the call fails, and an empty answer is read the same way: a tmux server that is not running
would otherwise say every session in the pane lost its window at once.

## The PR a tree has up

> I want a way to open a PR from the fleet panel. Idealy each tree will have just one, but it
> could be many. One way to do this is add every pr to the right click menu, suggest alternatives
>
> — the user, 2026-09-03

**The premise turned out to be impossible, and that decided the shape.** GitHub refuses a second
open pull request from the same head branch into the same base, so *it could be many* cannot happen
and a menu of every PR was answering a case that does not exist. Checked before anything was built,
across 65 open PRs in two of his repos: not one branch carried two. What a row wants is a link.

**So it is a number on the top line, after the repo, and clicking it opens the PR.** Four
alternatives lost to it, mocked against his real eleven rows at the pane's real 380px. It costs one
more clipped worktree name out of eleven — three already clip today — which he saw and accepted.

**A merged PR still shows.** The row carries the newest PR whose head is the checked-out branch,
whatever state it is in, because that number is still how you reach what the branch turned into. The
alternative, showing nothing once it merges, was struck out. Merged PRs behind the newest one appear
nowhere: `sync-covering-index` has two, and neither is in any pane or menu.

**The read is the first thing in passe that is not a local file, so it is the first thing with a
cache in front of it.** `gh pr list` is three quarters of a second and a GitHub API call. Twelve
trees on the two-second scan would be 360 calls a minute against a limit of 5000 an hour, which is
why the rule is not *ask less often* but *ask once*: a branch's PR number never changes, so a found
number is never asked for again, and a repo with no remote is never asked at all. What is left is
trees still waiting for their first PR, asked once a minute. A cold twelve-tree line costs nine
parallel calls and about a second; steady state is two calls a minute.

**The shape is `reread()`'s, one file over.** `src/prs.ts` fills a cache the synchronous `scan()`
serves from, and the sweep hangs off `beat()` without being awaited — a first sweep that took a
second would otherwise be a second the pane did not redraw. The number appears one tick after the
window opens. `bin/passe --print` is the exception: a one-shot has no second tick, so it waits.

**The branch is read out of files, not asked of git.** `<worktree>/.git` is a file for a linked
worktree naming its gitdir; `<gitdir>/HEAD` names the branch. One open per tree per sweep instead of
twelve `git symbolic-ref` subprocesses, and it is the same idiom as everything else the pane knows.
It matters that this is by branch and not by tree: in six of ten live trees the worktree's name and
its branch's name are different.

**Then he asked for it twice more, and both asks were about being seen.** *"Can we make the PR number
some other color, so it is more noticable? Also I want it also in the right click menu"*. The menu
was his original suggestion arriving by the front door: a list of every PR was answering a case that
cannot happen, but one item that opens the one PR is the same gesture the row already has, and the
menu is where a row's gestures live. `Open #3445` groups with `Show This Document` above the first
separator — the two items that leave the pane — and routes to the same `openPr` the number does.

**The colour was a design mistake found by use.** Dim was chosen so the number would read as the
machine's reading rather than anybody's instruction, which is true and was the wrong thing to say
with a colour: it put the one pressable word on the top line in the same tier as the two inert ones
around it. Blue is the one accent the pane had left — every other is a session state, so a colour no
state wears cannot be misread as one. (The card that had spent a blue of its own at the time is
gone; the pane has since spent a second one on the highlight of the on-screen row, `--screen`, and
the two are deliberately different blues doing different jobs — one is a link, one is a location.)
Mocked at the
pane's real 380px against his live thirteen rows in three arms: the foreground made the number
compete with the worktree name, dim disappeared, blue read and held its distance from the purple of
a paused row.

## Usage moved left, and Codex joined it

> One addition, let's put all this info to the left of the relay window since there is simply not enough place on top
>
> — the user, 2026-09-08

The 38px strip had spent every horizontal pixel before a second provider arrived. Hiding facts at a
breakpoint would make quota disappear exactly when the document needs room, so the window became
three fixed columns: 240px of usage on the left, relay in the middle, and the existing 380px line on
the right. The traffic lights belong to the usage column. Relay begins at the top and remains
untouched. The minimum width is 1,000px.

**Codex subscription allowance is provider data, not pi's local arithmetic.** Pi records tokens and
estimated conversation prices, but neither says how much of a ChatGPT plan remains. Passe reads
`GET https://chatgpt.com/backend-api/wham/usage`, the endpoint used by OpenAI's official open-source
Codex client. It returns consumed percentages, window lengths and resets, purchased credits, banked
resets, workspace spend control, and optional model-specific limits.

**Pi owns the credential.** Passe asks
`pi auth print-bearer-token --provider openai-codex --min-expiry 10m`, decodes only the ChatGPT
account id needed by the request, and keeps both values in memory for that call. Passe does not
open or write pi's credential store, rotate its refresh token, put a bearer in argv, or write one to
a log or cache. A missing Codex login is an absent section rather than a permanent error.

**Two providers mean two clocks.** Claude and Codex poll independently. Each normally waits five
minutes, asks every minute at 90–99% of its primary window, and returns to five minutes at 100. Each
has its own miss count and backoff. The shared file is keyed by provider, with an independent
timestamp for each; the older Claude-only shape remains readable. A fresh Claude value therefore
does not prevent a missing Codex value from being fetched, and either failure leaves the other
section standing.

Claude keeps settled values for thirty minutes and removes its local full-time estimate when they
become stale. Codex marks values stale after fifteen minutes and removes each stale quota window
after the provider's reset. Credits without a reset remain under the stale warning rather than being
given a lifetime the provider did not report.

**Primary is an identity, not a duration.** The live Codex response can make a weekly window primary.
Passe labels ordinary rows from their returned duration and separately remembers which row is
primary. The pane therefore says `week` for a weekly primary while polling and automatic holds still
follow the provider's primary window.

**The walls are independent and scoped.** Claude at 100 holds only Claude sessions; Codex primary at
100 holds only pi sessions. Each has its own crossing latch, and both can select the whole line at
once. A manual resume at 100 sticks until that provider rolls below the wall and crosses again.
Manual pause-all remains all-agent, and ⌘N disarms both automatic intentions before starting a task.

## Finished worktrees

**Finished is clean, no session, and landed in main.** `src/worktrees.ts` reads every tree and asks
git whether its commit is an ancestor of the repo's main, resolved the way a new worktree picks its
base; the clean trees history cannot vouch for are asked of GitHub, all at once, for a merged pull
request into that main whose head is exactly the tree's commit, which is how a squash merge shows
up. The row says `finished`, with the PR number when GitHub answered, and `⌃⇧D` on the Worktrees
card tears down the finished rows the list is showing, one at a time, each re-read just before it
goes. The branch goes with it by `branch -D`, since the landing is proven first. A directory whose
`.git/worktrees` record is gone says `forgotten` and is never in the lot. Nothing is fetched first:
a stale `origin/main` can hide a landing but cannot invent one.

## The router became the expo

> rename router to orchestrator and make it work through claude -p
>
> — the user, 2026-10-29

Nothing was broken. The agent that picks a repository and a worktree name ran as an interactive
session in its own tmux pane, `task-<id>`, and closed through `passe handoff`. That made it a session
like any other: passe watched its pane, waited ninety idle seconds to call it stuck, and every path
that handled sessions carried a branch for it. The work ahead wants an expo that does more,
and a one-shot process is the simpler thing to grow.

It is now a detached `claude -p` in `~/development/repos`, with `PASSE_TASK_ROUND` set and its output in
`round/expo.log`. It ends by calling `passe start --repo … --create-work-tree …`, a new
command that starts the working session; `passe start` accepts the round only when the expo
pid from `round/expo.json` is one of its ancestors. The idle watchdog is gone: an
expo that exits without a worktree, or runs past five minutes, gets `failed.md` with the
end of its log. The rename went everywhere with no fallback, including the `models.json` key.
`"agent": "pi"` still parses, and is reported as not implemented yet.

## The expo is interactive again

> claude -p draws limits faster, lets make expo interactive again
>
> — the user, 2026-11-04

`claude -p` used up the usage limits faster than an interactive session doing the same work. The
expo is an interactive `claude` again, in its own tmux session `expo-<round id>`, with the same
prompt, tool limits and `--permission-mode auto`. It stays out of the fleet: the line has a folded
**expos** group at its foot instead, where a row focuses the expo's pane and **Close** kills it.
The idle watchdog came back for it: ninety seconds idle or waiting without `passe start` writes
`failed.md` with the expo's last words and leaves the pane open, so the user can answer it. passe
closes the pane itself only once the round has a worktree. The `claude -p` expo stays behind
`"interactive": false` in `models.json`.

## Session pausing removed

> unpause all my claude sessions and remove the pause funktionality from podium

The user confirmed this covers manual controls and automatic provider-limit holds for every agent.
This supersedes the pause decisions above: no Pause/Resume actions, paused group, boundary hold,
or provider crossing latch remains. Usage stays visible without stopping sessions. Parking,
scheduling, handoffs, and relay waits keep their existing behavior. Shutdown and retirement still
send `SIGCONT` before closing a pane so an externally stopped process can exit.

## Idle sessions ask whether they are done

> the orchestrator gets triggered by idle sessions, when an idle sessions appears, it checks if the
> task is done, then asks me through a podium prompt if I want to set it to done/close them. For
> tasks that need my input, it asks the session to use relay.

Five rounds changed the shape. Expo is not involved: the session knows best whether
its task is done, so passe nudges a row that has been idle for 20 seconds and the session answers
with `passe done <file.md>`. That shows the session's reasons as an ordinary relay document with
a bar of endings under it — Done and Close with a ticket, Archive and Close without. Not done means
editing the document and accepting it, so the session gets the diff. Close is `⌘C`, which the user
chose over keeping copy in that one document. A deny rule and a pi extension to keep sessions from closing themselves were designed and
dropped: `passe done` only asks, and the buttons are the user's. Workflow rows are nudged too —
a session should not be idle in the middle of a workflow — but a running phase is told to finish
its phase and create its completion file, not to end the task.

## Not built, deliberately

- **A `.app` bundle.** Passe runs out of the checkout as `bin/passe`, so in the Dock it is
  still Electron's icon and Electron's name — which is what relay's window has always been. "One
  application" is arguably not finished until there is a bundle with passe's own name in it, the
  way overview's `Makefile` builds one.
- **Resizable dividers.** Usage is fixed at 240px and the line at 380px.
- **Collapsing the pane.** Nothing hides the line yet.
- **The tray icon.** The menu-bar item carries the needs-you count as text, which is the
  information; overview's `square.stack.3d.up` is an SF Symbol with no Electron equivalent worth
  the detour.
- **Tearing down anything without a live session.** Passe shows sessions, not worktrees, so a
  worktree whose session already exited has no row and no button — and neither do the *was open* rows,
  where a teardown would be cheaper still (there is nothing to kill). It is the obvious next one and
  it is a second row kind, not a second mechanism.
- **A way back from a close.** `Close session` leaves the worktree and the conversation, so a row
  offering `bring it back` was the obvious shape — and it was turned down. *was open* means *this
  never got to exit*, and a deliberate close is the opposite of that; putting one in there would cost
  the group the only thing it says. A close leaves the pane, and `passe open --resume` is the way
  back for anyone who wants one.
- **Everything overview left out** stays out: worktrees with no session, queue depth. Git state per
  row is the one that came back, and only in the narrowest form — the PR number, which is a link, and
  not the branch, the dirty count or the ahead/behind that a row would have to keep re-reading.
