import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { workflows } from "../plugins/workflows/index.ts";
import type { Plugin } from "./plugins.ts";
import { useWorkflows } from "./workflows-use.ts";

export const feature = `requires:
  match: '^\\s*(?:https?://[a-z0-9-]+\\.atlassian\\.net/browse/)?([A-Z][A-Z0-9]*-\\d+)\\b'
suggestWhen:
  match: '^\\s*(?:https?://[a-z0-9-]+\\.atlassian\\.net/browse/)?([A-Z][A-Z0-9]*-\\d+)\\b'
keepsHistory: true
phases:
  - name: research
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      First run jira-move <key> in-progress for the task's Jira ticket.
      Investigate the task, relevant code and constraints. Record findings,
      evidence and unresolved questions in the log. Do not design or
      implement yet. Finish when the required research is complete; if blocked,
      ask through relay rather than marking the phase complete.

  - name: architect
    agent: astra
    model: openai-codex/gpt-6.2-astra
    effort: high
    instruction: >-
      Turn the research into a concrete design. Record affected files,
      interfaces, trade-offs and a test plan in the log. Do not implement
      yet. Resolve design blockers before marking the phase complete.

  - name: refactor
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      Prepare the code so the designed change becomes easy to make. Change
      structure only, never behaviour. Keep the tests green and commit the
      refactoring on its own. If no refactoring is needed, say why in the
      log.

  - name: implement
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      Implement the agreed task and design with tests. Run the relevant checks
      and record results and limitations in the log. Do not mark the phase
      complete while required implementation or verification remains blocked.
      Do not deploy; the later phases own review, the pull request and
      deployment.

  - name: review
    agent: astra
    model: openai-codex/gpt-6.2-astra
    effort: high
    instruction: >-
      Review the implementation against the task and design. Read the diff; do
      not run tests and do not fix anything, implement owns both. Record every
      finding in the log. Mark the phase complete when the review is
      written down.

  - name: pr
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      Look at the review phase's findings and integrate them; skip one only by
      saying why in the log. Push the branch and open the pull request for
      this work, describing it from the log. Then carry the review to its
      end. Read both sources of feedback on every pass: the inline review
      threads, and the pull-request level comments, where pi review posts
      findings that are not threads. Judge each one rather than applying it; fix
      what is right, reply on what is not, push, and resolve every thread you
      have addressed. Repeat until no thread is open and the review approves.
      Record the pull request and its state in the log. If a finding is
      outside the task's scope, ask through relay rather than widening it.
      When the review approves, merge. Mark the phase complete once the user
      merges; if they send it back, act on their reply.

  - name: deploy
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      Follow the repository's documented delivery procedure within the task's
      authorized scope. Respect required human-run actions. Verify the result
      and record it in the log before marking the phase complete. If the
      target or procedure is unclear, ask through relay instead of guessing or
      treating an opened pull request as a deployment.

  - name: cleanup
    agent: astra
    model: openai-codex/gpt-6.2-astra
    effort: high
    instruction: >-
      Clean up temporary resources and artifacts created during the workflow.
      Do not remove your own worktree.

  - name: finalize
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      Run jira-move <key> done for the task's Jira ticket. Record the
      final status in the log.
`;

export const bug = `requires:
  match: '^\\s*(?:https?://[a-z0-9-]+\\.atlassian\\.net/browse/)?([A-Z][A-Z0-9]*-\\d+)\\b'
keepsHistory: true
phases:
  - name: research
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      First run jira-move <key> in-progress for the task's Jira ticket.
      Reproduce the bug and find where it comes from. Record the steps, the
      evidence and unresolved questions in the log. Do not design or fix
      yet. Finish when the bug is reproduced or its cause is proven; if
      blocked, ask through relay rather than marking the phase complete.

  - name: architect
    agent: astra
    model: openai-codex/gpt-6.2-astra
    effort: high
    instruction: >-
      Find the root cause. Read the repository's docs/failure_patterns.md and say
      which pattern this bug belongs to; create the file if it is missing,
      and add a new pattern when the bug fits none. Then step back: design the
      architecture that makes this kind of failure impossible, not only this
      one bug. Record the pattern, the design, affected files and a test plan
      in the log. Do not implement yet.

  - name: implement
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      Fix the bug by building the agreed architecture, changing the existing
      architecture wherever the design needs it. Add tests, run the relevant
      checks and record results and limitations in the log. Do not mark
      the phase complete while required implementation or verification
      remains blocked. Do not deploy; the later phases own review, the pull
      request and deployment.

  - name: review
    agent: astra
    model: openai-codex/gpt-6.2-astra
    effort: high
    instruction: >-
      Review the implementation against the task and design. Read the diff; do
      not run tests and do not fix anything, implement owns both. Record every
      finding in the log. Mark the phase complete when the review is
      written down.

  - name: pr
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      Look at the review phase's findings and integrate them; skip one only by
      saying why in the log. Push the branch and open the pull request for
      this work, describing it from the log. Then carry the review to its
      end. Read both sources of feedback on every pass: the inline review
      threads, and the pull-request level comments, where pi review posts
      findings that are not threads. Judge each one rather than applying it; fix
      what is right, reply on what is not, push, and resolve every thread you
      have addressed. Repeat until no thread is open and the review approves.
      Record the pull request and its state in the log. If a finding is
      outside the task's scope, ask through relay rather than widening it.
      When the review approves, merge. Mark the phase complete once the user
      merges; if they send it back, act on their reply.

  - name: deploy
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      Follow the repository's documented delivery procedure within the task's
      authorized scope. Respect required human-run actions. Verify the result
      and record it in the log before marking the phase complete. If the
      target or procedure is unclear, ask through relay instead of guessing or
      treating an opened pull request as a deployment.

  - name: cleanup
    agent: astra
    model: openai-codex/gpt-6.2-astra
    effort: high
    instruction: >-
      Clean up temporary resources and artifacts created during the workflow.
      Do not remove your own worktree.

  - name: finalize
    agent: claude
    model: opus
    effort: medium
    instruction: >-
      Run jira-move <key> done for the task's Jira ticket. Record the
      final status in the log.
`;

export function useWorkflowsPlugin(): void {
  useWorkflows({ plugin: { name: "workflows", dir: join(import.meta.dirname, "..", "plugins", "workflows") } as Plugin, workflows });
}

export function plantWorkflows(dir: string): void {
  writeFileSync(join(dir, "feature.yaml"), feature);
  writeFileSync(join(dir, "bug.yaml"), bug);
  useWorkflowsPlugin();
}
