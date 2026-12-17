# Zellij

Passe includes the Zellij adapter. To install it separately, run `passe plugin install axkirillov/passe/plugins/zellij` on the machine running Passe.

Install **Zellij on the Passe machine**. On macOS with Homebrew, run `brew install zellij`. On Linux with Cargo installed, run `cargo install --locked zellij --version 0.46.1` and set `PASSE_ZELLIJ` to the absolute path of the resulting binary (normally `$HOME/.cargo/bin/zellij`). You can also use a [Zellij release binary](https://github.com/zellij-org/zellij/releases). Verify with `zellij --version`. The adapter uses JSON pane listings and targeted pane actions.

Set `PASSE_MULTIPLEXER=zellij` for one launch, or set `"multiplexer": "zellij"` in `~/.task/config.json`. Passe retains `zellij/<session>/<pane>` for each row. This adapter runs local agents only; it does not start agents in a configured guest. Use tmux or `session-host` for that. Changing the setting does not move or stop existing sessions.
