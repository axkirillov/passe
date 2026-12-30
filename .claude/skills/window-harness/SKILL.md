---
name: window-harness
description: Verify passe window focus, compositing, menus, and on-screen behavior end to end using headless and staged rehearsal runs. Use when a change in passe affects pane focus, overlays, document arrival, menus, or window ordering and unit tests cannot verify it.
---

# Verifying passe window behavior

Use the lowest-cost check that answers the question. Prefer the headless stdin channel (`ask <view> <js>`) over temporary probes in `main.ts`.

## Choosing a check

| Question | How to check | Mode |
| --- | --- | --- |
| Fleet data (buckets, order, counts) | `bin/passe --print` | CLI (~1s, no window) |
| Rendered fleet text | `ask fleet document.body.innerText` | Dark round |
| Queue ordering and burial | Write `{pid, since, rank, url}` into a private `RELAY_QUEUE_DIR`; call `line()` | Plain Node |
| Which view holds keyboard focus | `document.hasFocus()` inside each view | Dark round |
| Arrival surfacing behavior | `up` and `surfaced` fields plus view focus | Dark round |
| Row context menu items and actions | `reference/menu.sh` | Rehearsal on second display |
| Application menu bar items and chords | `reference/menubar.sh` | Dark round |
| On-screen window order, layer, alpha | `reference/alllayers.swift` | Rehearsal on second display |

`screencapture` is unavailable on this machine (no Screen Recording permission). Use the Accessibility API scripts (`ax.swift`, `axbar.swift`) instead.

Avoid synthetic mouse clicks (`reference/click.swift`) unless testing real-click window ordering: HID events need approval and cannot be delegated to subagents, whereas no-mouse rounds can.

## Reference scripts (`reference/`)

- `headless.sh` — overlay open, real relay arrival, asserts focus and caret.
- `keys.sh` — same arrival check with no overlay open.
- `dry.sh` — verifies surfacing both when the queue is empty and when behind another document.
- `shut.sh` — verifies `⌃O` closes a log document and leaves a normal document alone.
- `notebook-switch.sh` — opens one row's log via its menu, then switches to another row's log.
- `menu.sh` / `menubar.sh` — reads and activates row context menus and application menu bar items.
- `stage.sh` — populates a private `sessions` directory with live marker processes.
- `alllayers.swift` / `layers.swift` / `ax.swift` / `axbar.swift` / `axpress.swift` / `click.swift` — macOS window and accessibility tools.

## Isolation (`RELAY_QUEUE_DIR`)

Always set a private `RELAY_QUEUE_DIR` before launching a test instance:

```sh
export RELAY_QUEUE_DIR="$somewhere/queue"
```

`src/paths.ts` redirects the queue, `window.json`, `closed`, `taskHome()` (blocking the task hook), Electron's `userData` (avoiding single-instance lock contention), and staging display selection (`src/stage.ts`, which picks the largest non-primary display).

- If only one display is connected, the window opens on the primary display (logged on stderr).
- Rehearsal runs show with `showInactive()` instead of `app.focus({steal: true})`. Set `PASSE_STEAL=1` only when a test genuinely requires OS keyboard ownership.
- Identify frontmost processes by PID, not app name — both the rehearsal and the user's live Passe appear as `Electron`.

## Dark rounds (`PASSE_HEADLESS=1`)

`PASSE_HEADLESS=1` builds the real window without showing it (no window, tray, or dock icon). It exits 2 if `RELAY_QUEUE_DIR` is unset and cannot be combined with `--capture`.

- State changes print to stdout as JSON lines only when a value changes; send `state` on stdin to force a reading.
- Stdin commands: `composer`, `old`, `esc`, `shut`, `type <text>`, `caret <n>`, `state`, `ask <view> <js>`, `menu <row>`, `quit` (see `src/headless.ts`).
- `ask <view> <js>` runs one line of JavaScript in `doc`, `composer`, `archived`, or `fleet` and prints `ASK <view> <json>`.
- Measure view focus with `document.hasFocus()` inside each view. Do not use `webContents.isFocused()` or `win.isFocused()`; both read `false` whenever the window is not OS-key.
- Check `surfaced` (count of decisions to surface) rather than `up` alone or `takeFront()` (unreachable in rehearsals). Because `windowUp()` tracks Passe's internal record in headless mode, a dark round tests branch choice rather than OS `show()` behavior.

## Menus without a mouse

### Row context menus (`PASSE_ROUND=1`)

Row context menus require a shown rehearsal window (`PASSE_ROUND=1`, second display). Calling `Menu.popup({window})` on a never-shown window displays a layer-101 menu on screen with no `AXWindow` entry, so accessibility readers report no menu.

- Open via `menu <row>` on stdin (dispatches a real `contextmenu` event through IPC to `rowMenu`).
- Read immediately (~0.3s, before macOS dismisses it) with `reference/ax.swift` (enables `AXManualAccessibility` on the app element). An already-dismissed menu reads identically to one that never opened.
- Activate items with `AXPress` (`reference/axpress.swift`), which fires Electron's `click:` handler without HID events or app activation.
- In `alllayers`, the frame is at layer 0 and the menu is at layer 101.
- When staging fake rows (`reference/stage.sh`), keep the trailing `; :` in `sh -c 'sleep 90; :' "<id>"` so the shell does not `exec` away its argv (matched by `isItsProcess`).

### Application menu bar (`PASSE_HEADLESS=1`)

`AXMenuBar` hangs off the app element and is populated before any window shows, so menu bar checks run dark:

```sh
reference/menubar.sh
reference/axbar read <pid> -
reference/axbar press <pid> Task "Command Palette…"
```

- `axbar read <pid> -` inspects the full bar (including Apple and system menus) and prints accelerators in harness chord format (`cmd+shift+p`).
- `axbar press` runs native menu accelerators (`sendInputEvent` cannot fire them). Wait briefly (~3s) and assert on the final state reading.

## Measuring on-screen window order

Compile and run `reference/alllayers.swift` (no name filter, all layers, optional PID filter). Avoid `layers.swift` for pass/fail decisions because it filters to layer 0 and four app names, hiding third-party windows and layer-101 menus. Neither tool reads `kCGWindowName`, so no Screen Recording permission is needed.

- Each line lists windows front-to-back only when order changes. Check both position and alpha (`a0.0` vs `a1.0`).
- Keep other apps in the output and start Passe behind another app so raises are observable. Always run a control arm without the gesture.
- To isolate which call raises a window, send the window back with `win.blur()` (`orderBack:`), then run suspect calls 1 second apart with log markers.
- Showing a `BrowserWindow` created with `parent: win` raises its parent even with `showInactive()`. A transient helper can raise its parent and disappear before a 10 Hz poll sees it; check app `show`/`hide` marks or poll at 30 Hz.
- For real-click ordering tests (`reference/click.swift`), target the live window on the primary display via `bin/takeover` rather than a second-display rehearsal.

## Focus invariants and input delivery

- **Two focus levels:** When a relay document arrives under an open overlay, `docView` focuses `.cm-content` internally (after async `boot()` fetches) while view focus stays on `composerView`. Verify both levels, assert caret offset (`caret=text@9`, not just element id), and test that `docView` receives keys *after* the overlay closes.
- Re-assert focus on the pane's `focus` event, not `did-finish-load`.
- Do not seed text inputs with `sendInputEvent({type: "char"})`; set `value` and `setSelectionRange` via `executeJavaScript`.
- Send `sendInputEvent({type: "keyDown", keyCode: "Escape"})` to `composerView` to test the real `before-input-event` dismissal path.
- Do not use blur counters on fields (OS focus shifts make them noisy).
- If adding a temporary `PASSE_PROBE` in `main.ts`, pair it with `PASSE_NOFIX=1` for before/after runs, wrap `executeJavaScript` in `try`, and remember the 2s refresher overwrites faked state.

## Real relay arrivals and cleanup

Trigger a real arrival against the private queue using the built checkout (never the installed `relay` shim, which runs main's `dist`):

```sh
( sleep 4; RELAY_QUEUE_DIR="$home/queue" node ~/development/repos/axkirillov/relay/dist/relay.js "$doc" ) &
```

Never run `pkill -f relay.js` — it kills the user's live relays and reports them as dismissed. Enable job control (`set -m`), kill process groups (`kill -- -$pid`), and clean up in `trap … EXIT INT TERM`.
