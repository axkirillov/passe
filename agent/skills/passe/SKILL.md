---
name: passe
description: Install a newly built Passe release or restart the running Passe window. Use when a merged change to passe needs to appear on screen, or when the user asks to restart, reload, or update Passe.
---

# Updating and restarting Passe

New builds of Passe come from GitHub Actions and are installed by the user.

- Every push to `main` whose tests pass publishes a `build-<short sha>` release on `axkirillov/passe` containing an unsigned `Passe.app` archive.
- The running window checks for newer releases every 5 minutes and shows an update card (*A new passe build has N new commits*). Clicking **Install** or **Task ▸ Install Update** downloads the release with the user's `gh` login, replaces `~/Applications/Passe.app`, and restarts the window.
- `~/.local/bin/passe` symlinks to `~/Applications/Passe.app/Contents/Resources/passe/bin/passe`. Worktree builds cannot be put on screen; a change reaches the running window only after merging to `main` and CI publishing the build.

## Installing from a shell

Because installing restarts the user's live window, sessions are blocked from running it. Point the user to the update card or menu item, or offer this command in a runnable relay shell fence:

```sh
~/Applications/Passe.app/Contents/Resources/passe/bin/install-build [build-<short sha>]
```
