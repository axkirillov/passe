---
name: capabilities
description: Restart this Passe session with a tool or feature that is normally off, such as artifacts, while keeping the conversation. Use when a task needs a capability this session does not have.
---

# Turning on a capability

1. Run `passe restart` to list the configured capabilities. If none fits, tell the user.
2. Save your work and update the task log. The restart stops every command you have running,
   including background ones.
3. Run `passe restart --with <name>`, then end your turn. Passe restarts the session with the same
   conversation and sends a message when it is back.

The capability stays on until the task ends, so ask for it only once.
