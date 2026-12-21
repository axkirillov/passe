---
name: log
description: Maintain the session's task log as an mdbook-style directory of markdown pages indexed by SUMMARY.md. Read once on the first turn of a task or after a handoff. Update the log before every relay window and handoff.
---

# Session log

Each task keeps one log directory. Always read its path with `passe --log`; never reuse a remembered path.

## Structure

The log uses mdbook's layout: `SUMMARY.md` is the table of contents, with a top-level `# Title` followed by a markdown list (one page per line, up to one level of nesting). Every page sits beside `SUMMARY.md`, and only pages listed in `SUMMARY.md` appear in the log.

```markdown
# Logs in pages

- [What prompted this](prompted.md)
- [The goal](goal.md)
  - [Constraints](limits.md)
- [Where it stands](where-it-stands.md)
```

- Record what prompted the task in the user's own words, the goal, settled decisions and why, and where every subtask stands.
- Log pages render like relay documents (code blocks, runnable fences, tables, diagrams).
- Store files referenced by the log in the task's `artifacts/` folder named in the handoff prompt.

## Keeping it current

- Write the log on the first turn and update it before every relay window, before handing off, parking or scheduling, and as work progresses. The user can open it via `⌘P` or the row menu and edit pages directly (edits come back as a diff).
- When moving to a new worktree for the same task, run `passe --log <path>` there once to attach that worktree to the log.
- When handing off, point to the log directory rather than writing a separate handoff summary.
- Always launch `relay` from the task's worktree directory, since both task ownership and the log key off the working directory.
