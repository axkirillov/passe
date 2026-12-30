---
name: wait
description: Wait for external events in Passe (CI, deploys, PR reviews, Slack replies, or a target time), either in place within the prompt-cache lifetime or via passe schedule for longer waits. Use before polling, sleeping, waiting for CI or review, or scheduling sessions.
---

# Waiting

These commands describe the bundled `waiting` plugin. If waiting is disabled, use `passe park` for a manual return. An installed replacement may offer different commands.

Estimate the wait duration before starting:

- **Within your prompt-cache lifetime** (under an hour on 1-hour Claude or Codex; under 5–10 minutes on Pi/Gemini or 5-minute Claude): wait in place with a background command that exits as soon as the event completes.
- **Longer than your cache lifetime, or unknown duration:** schedule the session with `passe schedule` and stop. Passe blocks in-session sleeps and wakeups past the cache limit. If an in-place wait passes that limit, stop it and schedule instead.

## Open cards

A merge card, and any other card whose plugin wakes on an answer, stays open when you park or schedule on another condition. Its answer wakes you as well. Never ask again to keep a card alive: run `passe card status` to see whether it is queued, on screen or closed.

## Scheduling this session

1. Write a markdown handoff note starting with `Why wake: ` followed by one sentence explaining what happens if the work waits and what to check on resume (shown on the wake card), then the wait condition, next steps, and loose ends.
2. Run `passe schedule` as your final action and do nothing afterward:

```sh
passe schedule '<command>' --waiting-on '<plain words>' [--every <span>] --message <file.md>
```

Passe closes the session and runs `<command>` via `zsh -c` in this worktree. The plugin settings `everySeconds` and `timeoutSeconds` default to 60 and 30. A timeout counts as not ready. When `<command>` exits 0, Passe shows a wake card with the `--waiting-on` label (write it for the user, for example `CI on the reconcile fix to finish`).

### Check cadence (`--every`)

Omit `--every` to use the configured interval. Set `--every <N><m|h|d>` (minimum `1m`) for rate-limited services or multi-hour waits. The first check runs immediately.

| Waiting for | Cadence |
| --- | --- |
| CI, deploy, or merge | omit `--every` |
| PR review | `--every 30m` |
| Jira comment or reply from another team | `--every 4h` or `--every 1d` |

### Wake command patterns

The command must exit 0 once the work can proceed (including on actionable failure) and non-zero otherwise. Always test the command from the scheduler's worktree and machine before scheduling; verify it does not prompt or exit 0 on empty or error output. If the condition is already met, act now instead of parking. Because wake commands run via `zsh -c` outside an agent session, using `gh` here is expected (inside a session, continue using `passe pr` per `pr-ledger`).

| Waiting for | Command |
| --- | --- |
| PR CI to finish, or its first failed check | `[ "$(gh pr checks 123 --json bucket -q 'any(.bucket == "fail") or (length > 0 and all(.bucket != "pending"))' 2>/dev/null)" = true ]` |
| PR to be merged | `[ "$(gh pr view 123 --json state -q .state)" = MERGED ]` |
| Human PR review | New GitHub PR feedback **or** new Slack reply in the review thread (see below) |
| Slack thread reply | `slack` skill's `replied-since CHANNEL THREAD_TS TS` |
| Specific local time | `[ $(date +%s) -ge $(date -j -f '%Y-%m-%d %H:%M' '2026-11-12 09:00' +%s) ]` |

## Waiting for a human PR review

Before parking, use the `pr` and `slack` skills to locate the **actual sent review request** for the current PR and revision. Read the DM or channel thread and its replies; if feedback is already actionable, handle it now. A draft, a GitHub reviewer assignment, or a request for an older revision is not proof of outreach. If you cannot verify the thread, report that and ask for its link rather than guessing, resending, or claiming Slack is monitored.

With a verified thread, combine both sources with **OR** in one wake command (alongside any CI, head, or PR-state triggers):

- **GitHub:** query the explicit repo and PR for formal reviews, top-level comments, and inline review thread replies newer than the last handled baseline (do not rely on `reviewDecision` alone).
- **Slack:** run the `slack` skill's authenticated `replied-since CHANNEL THREAD_TS LAST_HANDLED_TS`, using the original request's parent timestamp (starting from the parent if no replies have been handled yet). Do not poll only top-level DM history or reset the baseline on re-park.
- Ensure a lookup error on one source neither triggers a false wake nor blocks checking the other source; report persistent access errors separately.
- Record the PR/head SHA, reviewer, Slack parent, baselines, and remaining triggers in the handoff note.

## Scheduling other sessions

Name each session as printed by `passe sessions` and pass one wake condition:

```sh
passe schedule <worktree>… --at 'thu 09:00'
passe schedule <worktree>… --until '<command>' --waiting-on '<plain words>' [--every <span>]
passe schedule <worktree>… --when '<plain words>'
```

Running sessions write their handoff and stop; parked or scheduled sessions replace their previous wake condition. `--when` applies only to running sessions.
