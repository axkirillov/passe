import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-tickets-")));
process.env.RELAY_QUEUE_DIR = join(home, "queue");

const { forgetTickets, reticket, ticketIn, ticketOf, useIssueSources } = await import("./tickets.ts");
const { ticketOfRequest } = await import("../plugins/jira-inbox/tickets.ts");
const { jiraSource } = await import("../plugins/jira-inbox/index.ts");
const { settingsFor } = await import("../plugins/jira-inbox/settings.ts");
const jira = jiraSource(undefined, root => settingsFor(root, join(root, "plugins", "jira-inbox", "plugin.json")));
useIssueSources([{ name: "jira", issueLink: jira.issueLink }]);

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const tasks = join(home, "task", "tasks");

function task(id: string, request: string, logPages: Record<string, string> = {}, tree?: string): void {
  const dir = join(tasks, id);
  mkdirSync(join(dir, "round"), { recursive: true });
  mkdirSync(join(dir, "log"), { recursive: true });
  writeFileSync(join(dir, "request.md"), request);
  if (tree) writeFileSync(join(dir, "round", "worktree"), tree + "\n");
  const names = Object.keys(logPages);
  writeFileSync(join(dir, "log", "SUMMARY.md"), `# ${id}\n\n${names.map((n) => `- [${n}](${n}.md)`).join("\n")}\n`);
  for (const [name, text] of Object.entries(logPages)) writeFileSync(join(dir, "log", `${name}.md`), text);
}

function worktree(name: string): string {
  const dir = join(home, "worktrees", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".git"), "gitdir: /nowhere\n");
  return dir;
}

check(
  "a browse link names its key and opens on its own site, without the query",
  ticketOfRequest("https://example.atlassian.net/browse/PROJ-6376?focusedCommentId=1\n"),
  { key: "PROJ-6376", url: "https://example.atlassian.net/browse/PROJ-6376" },
);
check("any project, not only PROJ", ticketOfRequest("https://example.atlassian.net/browse/OPS-1780")?.key, "OPS-1780");
check("a key alone without a site is not resolved", ticketOfRequest("  proj-6600\n"), undefined);
check("a key alone, any case", ticketOfRequest("  proj-6600\n", "example.atlassian.net")?.url, "https://example.atlassian.net/browse/PROJ-6600");
check(
  "a ticket synced from Jira: its key and summary, then its link",
  ticketOfRequest("PROJ-6908 Find and bound the slow proxy requests\nhttps://example.atlassian.net/browse/PROJ-6908\n")?.key,
  "PROJ-6908",
);
check("a synced ticket with front matter", ticketOfRequest("---\ntype: Bug\n---\nPROJ-6908 Find\nhttps://example.atlassian.net/browse/PROJ-6908")?.key, "PROJ-6908");
check("a synced ticket without a summary", ticketOfRequest("PROJ-6908\nhttps://example.atlassian.net/browse/PROJ-6908")?.key, "PROJ-6908");
check(
  "a key followed by another ticket's link is not a ticket",
  ticketOfRequest("PROJ-6908 Find\nhttps://example.atlassian.net/browse/PROJ-6911"),
  undefined,
);
check(
  "a key inside a task id the request quotes is not the task's",
  ticketOfRequest("Fix passe: a workflow can get stuck. Task 20261111-135343-proj-6908-find-and-bound-the-slow-proxy-requ: session 30 ran"),
  undefined,
);
check("a key among other words is not a ticket", [ticketOfRequest("start proj-6600", "example.atlassian.net"), ticketOfRequest("handoff task refers to PROJ-6908 by mistake", "example.atlassian.net")], [undefined, undefined]);
check("a link with a question is not a ticket", ticketOfRequest("https://example.atlassian.net/browse/PROJ-6761 is this done?"), undefined);
check("gpt-6 and utf-8 are not tickets", [ticketOfRequest("gpt-6", "example.atlassian.net"), ticketOfRequest("utf-8", "example.atlassian.net")], [undefined, undefined]);

task("20261001-100000-link", "https://example.atlassian.net/browse/PROJ-6377\n", { prompted: "https://example.atlassian.net/browse/PROJ-1" });
check("the request's link is the ticket, not the log's", ticketIn("20261001-100000-link")?.key, "PROJ-6377");

task("20261001-100001-bare", "proj-6600\n", { goal: "filed https://example.atlassian.net/browse/PROJ-6621" });
check("a bare key without a configured Jira site has no ticket", ticketIn("20261001-100001-bare"), undefined);
mkdirSync(join(home, "task", "plugins", "jira-inbox"), { recursive: true });
writeFileSync(join(home, "task", "plugins", "jira-inbox", "plugin.json"), JSON.stringify({ site: "example.atlassian.net" }));
check("a key the request names is the ticket, not a link the log found later", ticketIn("20261001-100001-bare"), { key: "PROJ-6600", url: "https://example.atlassian.net/browse/PROJ-6600" });

task("20261001-100002-pasted", "PROJ-6071 rewrite this\n\n```\n// PROJ-6071: a workaround\n```\n");
check("a key with more than its summary and link is not the task's", ticketIn("20261001-100002-pasted"), undefined);

task("20261001-100003-filed", "write a ticket for this slack thread\n", { prompted: "the thread", where: "filed https://example.atlassian.net/browse/PROJ-6545" });
check("a link only the log has is not the task's", ticketIn("20261001-100003-filed"), undefined);

const tree = worktree("proj-6377");
task("20261001-100004-tree", "https://example.atlassian.net/browse/PROJ-6377\n", {}, tree);
reticket([tree], 0);
check("a live worktree carries the ticket of the task that made it", ticketOf(tree)?.key, "PROJ-6377");

writeFileSync(join(tasks, "20261001-100004-tree", "request.md"), "https://example.atlassian.net/browse/PROJ-9999\n");
reticket([tree], 30_000);
check("a minute has not passed, so the folder is not read again", ticketOf(tree)?.key, "PROJ-6377");
reticket([tree], 60_000);
check("after a minute the folder is read again", ticketOf(tree)?.key, "PROJ-9999");

const binding = join(tasks, "20261001-100004-tree", "round", "worktree");
chmodSync(binding, 0o000);
reticket([tree], 120_000);
check("an unchanged worktree record is not opened again", ticketOf(tree)?.key, "PROJ-9999");
chmodSync(binding, 0o644);
const moved = worktree("proj-9999-moved");
writeFileSync(binding, moved + "\n");
reticket([tree, moved], 180_000);
check("a task that moved to another worktree takes its ticket along", [ticketOf(tree), ticketOf(moved)?.key], [undefined, "PROJ-9999"]);
writeFileSync(binding, tree + "\n");

reticket([], 180_000);
check("a tree that left the line is forgotten", ticketOf(tree), undefined);

forgetTickets();
const lonely = worktree("no-task");
reticket([lonely], 0);
check("a tree no task names has no ticket", ticketOf(lonely), undefined);

useIssueSources([]);
check("no provider leaves the request unlinked", ticketIn("20261001-100000-link"), undefined);
const tracker = { name: "tracker", issueLink: () => ({ label: "Bug 7", url: "https://issues.example/7" }) };
useIssueSources([tracker]);
reticket([tree], 0);
check("a replacement source owns Line links", ticketOf(tree), { key: "Bug 7", url: "https://issues.example/7" });
const { orderedInbox, inboxContext } = await import("./inbox-sources.ts");
const [item] = orderedInbox([{ text: "Bug 7 fix", id: "1", addedAt: 0 }], [tracker], inboxContext());
check("Inbox uses the same provider", item.issue, tracker.issueLink());
useIssueSources([{ name: "bad", issueLink: () => ({ label: "local", url: "file:///tmp/7" }) }]);
check("providers cannot open local files", ticketIn("20261001-100000-link"), undefined);

if (fails > 0) process.exit(1);
