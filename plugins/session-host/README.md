# Passe session host

The host keeps one agent’s terminal alive while its viewer is closed. Install the executable on the machine that runs the agent. The Mac app is the viewer; Linux does not need a graphical desktop or the Ghostty app.

Passe includes the `session-host` adapter. To install it separately on the Passe machine, use `passe plugin install axkirillov/passe/plugins/session-host`. That installs the adapter, not a working `passe-session-host` executable. Follow the steps below on each execution machine.

## macOS prerequisites

Install the Xcode Command Line Tools (`xcode-select --install`) for the C/C++ compiler and make. Install Node.js 22 or later, npm and Python 3; for example, with Homebrew, `brew install node python`. Use a native Node executable for your Mac’s architecture.

## Linux prerequisites

Install Node.js 22 or later with npm, Python 3, make and a C/C++ compiler. On Debian or Ubuntu, `sudo apt-get install build-essential python3` supplies the build tools; check your Node version separately. Build in the guest, not on the Mac: the native bindings are not interchangeable.

## Install on either platform

Use a persistent checkout of the Passe release you intend to run. From the checkout root:

```sh
cd plugins/session-host/host
node --version
npm ci
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/bin/session-host.js" "$HOME/.local/bin/passe-session-host"
```

Keep `~/.local/bin` on PATH. The link command does not overwrite an existing installation. Once per Passe build, Passe asks each guest that runs session-host sessions whether its host records launch traces. If it does not, Activity shows **Update passe-session-host on** the guest. **Update** sends the host sources shipped with this Passe into the guest, installs them under `~/.local/share/passe/session-host/<build>` beside the old copy, reuses its `node_modules` when the native inputs match and otherwise runs `npm ci`, then points `~/.local/bin/passe-session-host` at the new copy. Running sessions keep the old copy. Passe does not replace a `passe-session-host` that is not a symbolic link. If you already have the standalone host from `axkirillov/passe-session-host`, it can continue serving existing runs. Do not remove its checkout or state while those runs are live.

## Connecting to a session

Click the session row to open its terminal. If the machine is slow, Passe waits up to a minute for the first screen, then up to 20 seconds for control. Detaching cancels the connection without stopping the session. If the connection fails, click the same row again to reconnect in that window. Passe does not replay keystrokes or expired messages.

To inspect one of Passe’s local runs on the Mac, use `SESSION_HOST_STATE="$HOME/.task/host-runs" passe-session-host status <run-uuid>`. For a guest run, use `passe-session-host status <run-uuid>` inside the named guest. Passe uses that guest’s private `~/.local/state/passe-session-host`, not the Mac’s state directory. Set `PASSE_MULTIPLEXER=session-host` on the Passe launcher for one trial. A terminal whose child has started is not necessarily ready. Detaching a viewer is not a request to stop the child. To close a worktree session, choose **Close** on its Line row. Passe sends the normal handoff instruction to the saved run and waits for the agent’s note. The terminal must support bracketed paste, and another program must not hold control. The host can report a write, not whether the agent processed it. See the [host protocol](host/README.md) for what the host can report.
