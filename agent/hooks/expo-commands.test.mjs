import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedFromEnv, runsOnly } from "./expo-commands.mjs";

const allowed = ["passe sessions", "passe start", "passe expo done", "twg", "hush run -e SLACK_CLI_TOKEN=SLACK_CLI_TOKEN -- /Users/me/.claude/skills/slack/slack"];

test("an expo runs the commands on its list", () => {
  for (const command of [
    "passe sessions",
    "  passe sessions running ",
    "passe start --repo /Users/me/development/repos/axkirillov/passe --create-work-tree expo-on-pi",
    'passe expo done --reason "It is a note; nothing to do & no ticket (yet)."',
    "passe expo done --reason 'Costs $5 | a `stray` paste'",
    "twg issue view PROJ-1234",
    "hush run -e SLACK_CLI_TOKEN=SLACK_CLI_TOKEN -- /Users/me/.claude/skills/slack/slack replies C1 1731141000.123456",
  ]) assert.equal(runsOnly(command, allowed), true, command);
});

test("an expo cannot run anything else", () => {
  for (const command of [
    "rm -rf ~",
    "passe sessionsx",
    "passe park /tmp/x",
    "FOO=1 passe start --repo /a --create-work-tree b",
    "passe sessions; rm -rf ~",
    "passe sessions && touch x",
    "passe sessions | sh",
    "passe sessions > ~/.zshrc",
    "passe sessions $(touch x)",
    "passe sessions `touch x`",
    'passe expo done --reason "$(touch x)"',
    'passe expo done --reason "`touch x`"',
    "passe sessions\ntouch x",
    "passe start --repo 'unterminated",
    "twg \\; touch x",
    "hush list",
    "hush rm SLACK_CLI_TOKEN",
    "hush run -e SLACK_CLI_TOKEN=SLACK_CLI_TOKEN -- rm -rf ~",
    "hush run -e SLACK_CLI_TOKEN=SLACK_CLI_TOKEN -e DB=DB_PASSWORD -- /Users/me/.claude/skills/slack/slack channels",
    "hush run -e SLACK_CLI_TOKEN=SLACK_CLI_TOKEN -- /Users/me/.claude/skills/slack/slackx",
  ]) assert.equal(runsOnly(command, allowed), false, command);
});

test("the list comes from the environment as a JSON array of commands", () => {
  assert.deepEqual(allowedFromEnv('["passe sessions","twg"]'), ["passe sessions", "twg"]);
  for (const value of [undefined, "", "not json", '"twg"', "[1]", '[" "]']) assert.deepEqual(allowedFromEnv(value), [], String(value));
});
