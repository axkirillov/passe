import assert from "node:assert/strict";

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { conditionProblem, fit, instantSuggestion, markedType, markedWorkflow, runCommand, suggestion, type Candidate, type RunCommand } from "./condition.ts";

const ticket = String.raw`^\s*(?:https?://[a-z0-9-]+\.atlassian\.net/browse/)?([A-Z][A-Z0-9]*-\d+)\b`;
const slack = String.raw`https://[a-z0-9-]+\.slack\.com/archives/[A-Z0-9]+/p\d+`;
const slackLink = "https://example.slack.com/archives/C0123ABCD/p1762851234567890";
const typed = (type: string): RunCommand => async () => `{"issuetype": {"id": "1", "name": "${type}"}}`;
const flows: Candidate[] = [
  { name: "bug", suggestWhen: { match: ticket, command: "twg jira workitem get {match}", output: String.raw`"issuetype":\s*\{[^{}]*"name":\s*"Bug"` } },
  { name: "feature", suggestWhen: { match: ticket } },
  { name: "triage", suggestWhen: { match: slack } },
  { name: "plain" },
];

assert.equal(conditionProblem({ match: ticket }), undefined);
assert.equal(conditionProblem({ match: ticket, command: "x", output: "y" }), undefined);
assert.match(conditionProblem("PROJ")!.why, /must be a mapping/);
assert.match(conditionProblem({})!.why, /match must be a nonempty string/);
assert.equal(conditionProblem({ match: "x", type: "Bug" })!.key, "type");
assert.equal(conditionProblem({ match: "x", output: "y" })!.key, "output");
assert.equal(conditionProblem({ match: "(" })!.key, "match");
console.log("ok   a condition is match, with an optional command and output");

const ran: string[] = [];
const recording: RunCommand = async (command) => { ran.push(command); return "ok"; };
assert.deepEqual(await fit({ match: ticket, command: "twg get {match}" }, "https://example.atlassian.net/browse/PROJ-6001", recording), { at: 0, checks: 2 });
assert.deepEqual(ran, ["twg get 'PROJ-6001'"]);
await fit({ match: "it's" , command: "echo {match}" }, "it's", recording);
assert.equal(ran.at(-1), `echo 'it'\\''s'`);
assert.equal(await fit({ match: ticket, command: "x" }, "PROJ-6001", async () => undefined), undefined);
assert.equal(await fit({ match: ticket, command: "x", output: "Bug" }, "PROJ-6001", typed("Story")), undefined);
assert.equal(await fit({ match: ticket, command: "x" }, "no ticket", async () => assert.fail("the command ran")), undefined);
console.log("ok   a command gets the quoted capture, and a failing command or unmatched output does not fit");

assert.equal(await suggestion(flows, "PROJ-6001", typed("Bug")), "bug");
assert.equal(await suggestion(flows, "PROJ-6001", typed("Story")), "feature");
assert.equal(await suggestion(flows, "PROJ-6001", async () => undefined), "feature");
console.log("ok   more checks win: a Bug ticket beats any ticket");

assert.equal(await suggestion(flows, `PROJ-6006 broke, see ${slackLink}`, typed("Story")), "feature");
assert.equal(await suggestion(flows, `look at ${slackLink}, maybe PROJ-6006`, typed("Story")), "triage");
assert.equal(await suggestion(flows, "nothing to see", typed("Bug")), undefined);
assert.equal(await suggestion([{ name: "b", suggestWhen: { match: "x" } }, { name: "a", suggestWhen: { match: "x" } }], "x"), "a");
console.log("ok   on equal checks the earlier match wins, then the name");

assert.equal(await instantSuggestion(flows, "PROJ-6001"), "feature");
assert.equal(await instantSuggestion(flows, slackLink), "triage");
assert.equal(await instantSuggestion([flows[0]!], "PROJ-6001"), undefined);
console.log("ok   the instant suggestion skips every workflow that needs a command");

const markedBug = "---\ntype: Bug\n---\nPROJ-6001 broke\nhttps://example.atlassian.net/browse/PROJ-6001";
assert.equal(markedType(markedBug), "Bug");
assert.equal(markedType("---\ntype:   Story  \n---\nPROJ-6001\n"), "Story");
assert.equal(markedType("---\ntype: \"Bug\"\n---\nPROJ-6001"), "Bug");
assert.equal(markedType("PROJ-6001\ntype: Bug"), undefined);
assert.equal(markedType("PROJ-6001\nType: Bug"), undefined);
assert.equal(markedType("---\ntype:\n---\nPROJ-6001"), undefined);
assert.equal(markedType("---\ntype: [Bug\n---\nPROJ-6001"), undefined);
assert.equal(markedWorkflow(flows, markedBug), "bug");
assert.equal(markedWorkflow(flows, "---\ntype: Story\n---\nPROJ-6001"), undefined);
console.log("ok   a type in front matter names the workflow of that name, in any case");

let asked = 0;
const counting: RunCommand = async () => { asked++; return `{"issuetype": {"name": "Story"}}`; };
assert.equal(await instantSuggestion(flows, markedBug), "bug");
assert.equal(await suggestion(flows, markedBug, counting), "bug");
assert.equal(asked, 0);
assert.equal(await suggestion(flows, "---\ntype: Story\n---\nPROJ-6001", typed("Bug")), "bug");
assert.equal(await instantSuggestion(flows, `---\ntype: Feature\n---\n${slackLink}`), "feature");
assert.equal(await suggestion([{ name: "x", suggestWhen: { match: "^type" } }], "---\ntype: Bug\n---\nPROJ-6001"), undefined);
console.log("ok   suggestWhen does not see the front matter");
console.log("ok   a marked type wins over every suggestWhen without a command; an unknown type leaves them to decide");

const flag = join(mkdtempSync(join(tmpdir(), "condition-")), "ready");
const waitForFlag = `cat '${flag}'`;
assert.equal(await runCommand(waitForFlag), undefined);
writeFileSync(flag, "ready");
assert.equal(await runCommand(waitForFlag), "ready");
assert.equal(await runCommand(waitForFlag), "ready");
console.log("ok   a failed command is asked again, and an answer is kept");
