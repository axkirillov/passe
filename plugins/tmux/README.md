# tmux

Add `passe.use("./plugins/tmux")` to `init.ts` and restart Passe to install the adapter.

Install **tmux on the Passe machine**. On macOS with Homebrew, run `brew install tmux`. On Debian or Ubuntu, run `sudo apt-get install tmux`. Verify with `tmux -V`. If tmux is outside `/opt/homebrew/bin`, `/usr/local/bin` and `/usr/bin`, set `PASSE_TMUX` to its absolute executable path in Passe’s environment.

Set `PASSE_MULTIPLEXER=tmux` for one launch, or leave `multiplexer` unset in `~/.passe/config.json`. A guest agent still runs through the configured machine runner in a local tmux pane; the guest does not need its own tmux server. Saved pane addresses keep working if you choose another backend for new sessions. Bringing a terminal forward from the Mac app uses Ghostty on macOS.

The plugin adds **Restart tmux Server…** to the Task menu and command palette. The confirmation shows how many Passe sessions will reopen. Restarting interrupts running turns and ends every session on that tmux server, including sessions outside Passe. Passe reopens only its own tmux conversations and tells each agent about the interruption. Sessions on other backends keep running.
