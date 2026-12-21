import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { decide, secondsUntilOneShot } from "./passe-commands.mjs";

const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });
const decision = (command) => decide(bash(command))?.hookSpecificOutput.permissionDecision;

test("a plain handoff runs without asking", () => {
  for (const command of [
    "passe handoff",
    "  passe handoff  ",
    "passe handoff --repo /Users/me/repos/scratch --create-work-tree allow-passe-handoff",
    "~/.local/bin/passe handoff ../other-tree",
  ]) assert.equal(decision(command), "allow", command);
});

test("a compounded or look-alike handoff is left to the permission check", () => {
  for (const command of [
    "passe handoffx",
    "podium handoff",
    "thepass handoff",
    "passe handoff && rm -rf /tmp/x",
    "passe handoff $(cat /tmp/args)",
    "passe handoff | tee /tmp/out",
    "passe handoff --repo '/tmp/a b'",
    "echo passe handoff",
  ]) assert.equal(decision(command), undefined, command);
  assert.equal(decide({ tool_name: "Write", tool_input: { command: "passe handoff" } }), undefined);
});

test("a plain archive, park or task done runs without asking", () => {
  for (const command of [
    "passe archive --message /Users/me/.passe/tasks/20261127-095728-task/artifacts/archive.md",
    "passe archive --message=note.md",
    "~/.local/bin/passe park --message ~/notes/park.md",
    "passe task done --message /tmp/done.md",
    "passe task done --message=done.md",
    "~/.local/bin/passe task done --message ~/notes/done.md",
    "  passe task done done.md  ",
  ]) assert.equal(decision(command), "allow", command);
});

test("a compounded or look-alike archive, park or task done is left to the permission check", () => {
  for (const command of [
    "passe archive",
    "passe archive --message",
    "passe archive --message a.md b.md",
    "passe archive --message --other",
    "passe archive --message a.md && rm -rf /tmp/x",
    "passe archive --message a.md; ls",
    "passe archive --message $(cat /tmp/args)",
    "passe archive --message '/tmp/a b.md'",
    "passe park other-tree",
    "passe park --message a.md | tee /tmp/out",
    "passe done /tmp/done.md",
    "passe task done",
    "passe task done --message",
    "passe task done --message a.md b.md",
    "passe task done --help",
    "passe task done --message a.md > /tmp/out",
    "passe task done a.md\nrm -rf /tmp/x",
    "echo passe task done a.md",
    "podium archive --message a.md",
  ]) assert.equal(decision(command), undefined, command);
});

test("a takeover is refused however it is written", () => {
  for (const command of ["passe takeover", "~/.local/bin/passe takeover", "cd x && ~/development/repos/axkirillov/passe/bin/takeover"]) {
    assert.equal(decision(command), "deny", command);
  }
});

test("installing a build is refused, while naming the script is not", () => {
  for (const command of ["bin/install-build", "~/Applications/Passe.app/Contents/Resources/passe/bin/install-build build-abc1234", "cd x && bin/install-build", "sh bin/install-build"]) {
    assert.equal(decision(command), "deny", command);
  }
  for (const command of ["git add bin/install-build", "cat bin/install-build", "sh -n bin/install-build"]) {
    assert.equal(decision(command), undefined, command);
  }
});

test("the hook prints nothing for other commands", () => {
  const hook = join(dirname(fileURLToPath(import.meta.url)), "passe-commands.mjs");
  assert.equal(execFileSync("node", [hook], { input: JSON.stringify(bash("ls")), encoding: "utf8" }), "");
  assert.match(execFileSync("node", [hook], { input: JSON.stringify(bash("passe handoff")), encoding: "utf8" }), /"allow"/);
});

const denied = (input) => decide(input)?.hookSpecificOutput;

test("a wait of an hour or more is sent to passe schedule", () => {
  for (const input of [
    { tool_name: "ScheduleWakeup", tool_input: { delaySeconds: 3600, prompt: "check CI", reason: "CI" } },
    bash("sleep 3600 && gh pr checks 12"),
    bash("sleep 2h; gh run view"),
    bash("sleep 90m"),
    bash("until gh pr checks 12; do sleep 30; done; sleep 1d"),
  ]) {
    const out = denied(input);
    assert.equal(out?.permissionDecision, "deny", JSON.stringify(input));
    assert.match(out.permissionDecisionReason, /passe schedule/);
  }
});

test("a wait under an hour is left alone", () => {
  for (const input of [
    { tool_name: "ScheduleWakeup", tool_input: { delaySeconds: 1800, prompt: "p", reason: "r" } },
    { tool_name: "ScheduleWakeup", tool_input: { stop: true } },
    bash("sleep 59m"),
    bash("until gh pr checks 12; do sleep 30; done"),
    bash("sleep 0.5"),
    bash("echo sleep-3600"),
    bash("passe schedule 'sleep 7200' --waiting-on 'two hours' --message note.md"),
    { tool_name: "CronCreate", tool_input: { cron: "*/5 * * * *", prompt: "p" } },
    { tool_name: "CronCreate", tool_input: { cron: "7 * * * *", prompt: "p", recurring: true } },
  ]) assert.equal(decide(input), undefined, JSON.stringify(input));
});

test("a one-shot cron is measured from now", () => {
  const now = new Date(2026, 10, 11, 15, 0);
  assert.equal(secondsUntilOneShot("30 15 11 11 *", now), 1800);
  assert.equal(secondsUntilOneShot("0 17 11 11 *", now), 7200);
  assert.equal(secondsUntilOneShot("0 14 11 11 *", now) > 300 * 86400, true);
  assert.equal(secondsUntilOneShot("*/5 * * * *", now), undefined);
  const inTwoHours = new Date(Date.now() + 2 * 3600 * 1000);
  const cron = `${inTwoHours.getMinutes()} ${inTwoHours.getHours()} ${inTwoHours.getDate()} ${inTwoHours.getMonth() + 1} *`;
  assert.equal(denied({ tool_name: "CronCreate", tool_input: { cron, prompt: "p", recurring: false } })?.permissionDecision, "deny");
});
