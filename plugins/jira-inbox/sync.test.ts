import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { add, edit, list, remove, type InboxItem } from "../../src/inbox.ts";
import { inboxContext } from "../../src/inbox-sources.ts";
import { assigned, itemText, plan, readKeys as readFirst, readLedger, readKeys as readSprint, startedKeys, syncInbox, withdraw, type Assigned } from "./sync.ts";
import type { RunTwg } from "./twg.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

async function rejects(name: string, act: () => Promise<unknown>, want: RegExp) {
  try {
    await act();
    check(name, "no error", String(want));
  } catch (e) {
    check(name, want.test((e as Error).message), true);
  }
}

const site = "example.atlassian.net";
const url = (key: string) => `https://${site}/browse/${key}`;
const ticket = (key: string, summary: string): Assigned => ({ key, summary, url: url(key) });
const issue = (key: string, summary: string): { id: string; key: string; summary: string; url: string; issuetype?: { name: string } } => ({ id: "1", key, summary, url: url(key) });

function pagedJira(pages: { key: string; summary: string }[][]) {
  const calls: string[][] = [];
  const run: RunTwg = async (args) => {
    calls.push(args);
    const at = args.indexOf("--after");
    const page = at < 0 ? 0 : Number(args[at + 1]!.slice("cursor-".length));
    const more = page < pages.length - 1 ? { pageInfo: { hasNextPage: true, nextCursor: `cursor-${page + 1}` } } : {};
    return JSON.stringify({ data: { issues: pages[page]!.map((one) => issue(one.key, one.summary)) }, ...more });
  };
  return { run, calls };
}

{
  const { run, calls } = pagedJira([[{ key: "PROJ-13", summary: " newest " }, { key: "proj-12", summary: "middle" }], [{ key: "PROJ-11", summary: "oldest" }]]);
  const got = await assigned("assignee = currentUser()", run, site);
  check("every page is read, in the order Jira gives", got.map((one) => one.key), ["PROJ-13", "PROJ-12", "PROJ-11"]);
  check("the query carries the jql, the fields and the page size", calls[0], ["jira", "workitem", "query", "--jql", "assignee = currentUser()", "--fields", "summary,issuetype", "--limit", "100"]);
  check("the next page follows the cursor", calls[1]!.slice(-2), ["--after", "cursor-1"]);
  check("a ticket has its key, its trimmed summary and its link", got[0], ticket("PROJ-13", "newest"));
}

await rejects("a reply that is not JSON is refused", () => assigned("x", async () => "not json", site), /twg did not reply with JSON/);
await rejects("a reply without issues is refused", () => assigned("x", async () => "{}", site), /without data\.issues/);
await rejects("an issue without a link or configured site is refused", () => assigned("x", async () => JSON.stringify({ data: { issues: [{ key: "PROJ-1", summary: "a" }] } }), ""), /Jira site is not configured/);
{
  const { run } = pagedJira(Array.from({ length: 60 }, () => []));
  await rejects("a list that never ends is refused", () => assigned("x", run, site), /more than 5000 tickets/);
}
{
  let asked = 0;
  const stuck: RunTwg = async () => { asked++; return JSON.stringify({ data: { issues: [issue("PROJ-11", "one")] }, pageInfo: { hasNextPage: true, nextCursor: "same" } }); };
  await rejects("repeated cursors fail the query", () => assigned("x", stuck, site), /repeated a page cursor/);
  check("after two pages", asked, 2);
}


check("the item is the key, the summary and the link", itemText(ticket("PROJ-13", "newest")), `PROJ-13 newest\n${url("PROJ-13")}`);
check("a ticket without a summary is just the key", itemText(ticket("PROJ-13", "")), `PROJ-13\n${url("PROJ-13")}`);
check("a ticket with a type puts it in front matter", itemText({ ...ticket("PROJ-13", "broke"), type: "Bug" }), `---\ntype: Bug\n---\nPROJ-13 broke\n${url("PROJ-13")}`);
check("a type that is not a plain word is quoted", itemText({ ...ticket("PROJ-13", "broke"), type: "Bug: urgent" }), `---\ntype: \"Bug: urgent\"\n---\nPROJ-13 broke\n${url("PROJ-13")}`);
{
  const typedReply = JSON.stringify({ data: { issues: [{ key: "PROJ-1", summary: "a", issuetype: { name: "Bug" } }, { key: "PROJ-2", fields: { summary: "b", issuetype: { name: " Story " } } }, { key: "PROJ-3", summary: "c" }] } });
  check("the issue type is read from the issue or its fields", (await assigned("x", async () => typedReply, site)).map((one) => one.type), ["Bug", "Story", undefined]);
}

{
  const items: InboxItem[] = [
    { id: "a", text: itemText(ticket("PROJ-12", "middle")), addedAt: 1 },
    { id: "b", text: "PROJ-19", addedAt: 2 },
    { id: "d", text: "look at PROJ-11 again", addedAt: 4 },
    { id: "c", text: itemText(ticket("PROJ-15", "finished")), addedAt: 3 },
  ];
  const planned = plan([ticket("PROJ-13", "newest"), ticket("PROJ-12", "middle"), ticket("PROJ-19", "typed"), ticket("PROJ-11", "oldest")], items, { "PROJ-12": "a", "PROJ-15": "c", "PROJ-16": "gone" });
  check("new tickets are added oldest first; ledgered ones and keys the user typed are not", planned.add.map((one) => one.key), ["PROJ-11", "PROJ-13"]);
  check("ledger keys that left the list are dropped, with their item when it is still there", planned.drop, [{ key: "PROJ-15", item: "c" }, { key: "PROJ-16" }]);
  const underway = plan([ticket("PROJ-13", "newest"), ticket("PROJ-12", "middle")], items, { "PROJ-12": "a" }, ["PROJ-12", "PROJ-13"]);
  check("a ticket a session works on is not added", underway.add, []);
  check("a ticket a session works on is dropped with its item", underway.drop, [{ key: "PROJ-12", item: "a" }]);
  check("an untyped ticket marks nothing", planned.mark, []);
  const bug = { ...ticket("PROJ-12", "middle"), type: "Bug" };
  const marking = plan([bug, { ...ticket("PROJ-15", "finished"), type: "Bug" }], [...items, { id: "d", text: "PROJ-15 finished, my words", addedAt: 4 }], { "PROJ-12": "a", "PROJ-15": "d" });
  check("an item the sync made without a type gets its Type line; an item the user changed does not", marking.mark, [{ item: "a", text: itemText(bug) }]);
  check("an item that already has its Type line is left alone", plan([bug], [{ id: "a", text: itemText(bug), addedAt: 1 }], { "PROJ-12": "a" }).mark, []);
}

check(
  "a request names its ticket only by its key, its link, or both as an item",
  startedKeys(["PROJ-7001", url("PROJ-8"), itemText(ticket("PROJ-9", "synced")), "no ticket", "PROJ-7001", "PROJ-10 do it", `${url("PROJ-11")} is this done?`]),
  ["PROJ-7001", "PROJ-8", "PROJ-9"],
);

const home = mkdtempSync(join(tmpdir(), "passe-jira-inbox-"));
const dir = join(home, "inbox");
const { inbox } = inboxContext(dir);
const file = join(home, "jira-inbox.json");
const blockedFile = join(home, "jira-blocked.json");
const sprintFile = join(home, "jira-sprint.json");
const firstFile = join(home, "jira-first.json");
const now = new Date(2026, 9, 29, 12, 0, 0).getTime();
let listed: (ReturnType<typeof issue> & { issuelinks?: unknown[]; fields?: unknown })[] = [issue("PROJ-13", "newest"), issue("PROJ-12", "middle"), issue("PROJ-11", "oldest")];
let sprinted: ReturnType<typeof issue>[] = [];
let firsts: ReturnType<typeof issue>[] = [];
let flags: typeof listed = [];
const run: RunTwg = async (args) => JSON.stringify({ data: { issues: args.includes("flags") ? flags : args.includes("sprint") ? sprinted : args.includes("first") ? firsts : listed } });
let started: string[] = [];
const syncing = (query = run, keepEdited = true) => syncInbox({ keepEdited, jql: "x", flaggedJql: "flags", blockedFile, sprintJql: "sprint", firstJql: "first", started, run: query, site, inbox, file, sprintFile, firstFile, now });
const sync = async () => { const { added, removed, underway } = await syncing(); return { added, removed, underway }; };
const titles = () => list(dir).map((item) => item.text.split("\n")[0]);
try {
  check("no ledger yet means an empty one", readLedger(file), {});

  const first = await sync();
  check("the first round adds every ticket, oldest first", first, { added: ["PROJ-11", "PROJ-12", "PROJ-13"], removed: [], underway: [] });
  check("the most recently updated ticket is on top", titles(), ["PROJ-13 newest", "PROJ-12 middle", "PROJ-11 oldest"]);
  check("an item is the key, the summary and the link", list(dir)[0]!.text, `PROJ-13 newest\n${url("PROJ-13")}`);
  const ledger = JSON.parse(readFileSync(file, "utf8"));
  const itemsBeforePartialSync = list(dir);
  for (const nextCursor of ["same", undefined]) {
    const partial = async () => JSON.stringify({ data: { issues: listed.slice(0, 1) }, pageInfo: { hasNextPage: true, nextCursor } });
    await rejects("incomplete sync fails", () => syncing(partial), /page cursor/);
    check("later pages survive", [list(dir), readLedger(file)], [itemsBeforePartialSync, ledger]);
  }
  check("the ledger maps each key to the item made for it", Object.keys(ledger).sort(), ["PROJ-11", "PROJ-12", "PROJ-13"]);
  check("the ledger points at real items", list(dir).map((item) => item.id).sort(), Object.values(ledger).sort());

  const original = listed;
  const blocker = (key: string) => ({ fields: { status: { statusCategory: { key } } } });
  const type = { name: "Blocks" };
  flags = [listed[0]!];
  listed = [
    listed[0]!,
    { ...listed[1]!, issuelinks: [{ type, inwardIssue: blocker("indeterminate") }] },
    { ...listed[2]!, fields: { issuelinks: [
      { type, inwardIssue: blocker("done") },
      { type, outwardIssue: blocker("new") },
      { type: { name: "Relates" }, inwardIssue: blocker("new") },
    ] } },
  ];
  check("blocking alone updates the panel", (await syncing()).blockedChanged, true);
  check("flags and unresolved incoming Blocks links count", readSprint(blockedFile), ["PROJ-12", "PROJ-13"]);
  check("unchanged blockers are quiet", (await syncing()).blockedChanged, false);
  flags = [];
  listed = original;
  check("clearing blockers updates the panel", (await syncing()).blockedChanged, true);
  check("unblocked items retain their IDs", readLedger(file), ledger);
  check("the same list again changes nothing", await sync(), { added: [], removed: [], underway: [] });
  check("nothing was added twice", list(dir).length, 3);

  remove(ledger["PROJ-12"], dir);
  check("an item the user removed does not come back", await sync(), { added: [], removed: [], underway: [] });
  check("the inbox stays as the user left it", titles(), ["PROJ-13 newest", "PROJ-11 oldest"]);

  add("PROJ-14", dir, new Date(now + 60_000));
  listed = [issue("PROJ-14", "typed"), ...listed];
  check("a ticket the user typed is not added again", await sync(), { added: [], removed: [], underway: [] });
  check("and is not in the ledger", "PROJ-14" in readLedger(file), false);

  listed = [issue("PROJ-14", "typed"), issue("PROJ-11", "oldest")];
  check("tickets that left the list take their items away", await sync(), { added: [], removed: ["PROJ-13"], underway: [] });
  check("the ledger forgets them", Object.keys(readLedger(file)), ["PROJ-11"]);
  check("the user's own item and the rest stay", titles(), ["PROJ-14", "PROJ-11 oldest"]);

  listed = [issue("PROJ-11", "oldest")];
  check("a typed item stays when its ticket leaves the list", await sync(), { added: [], removed: [], underway: [] });
  check("the inbox still has it", titles(), ["PROJ-14", "PROJ-11 oldest"]);

  listed = [issue("PROJ-13", "newest again"), issue("PROJ-11", "oldest")];
  check("a ticket that comes back is offered again", await sync(), { added: ["PROJ-13"], removed: [], underway: [] });

  started = ["PROJ-13"];
  check("a ticket a session works on leaves the inbox", await sync(), { added: [], removed: [], underway: ["PROJ-13"] });
  check("and the ledger", "PROJ-13" in readLedger(file), false);
  check("it stays out while the session is open", await sync(), { added: [], removed: [], underway: [] });
  started = [];
  check("once no session works on it, a ticket Jira still lists comes back", await sync(), { added: ["PROJ-13"], removed: [], underway: [] });

  check("starting a session takes its ticket's item", withdraw("PROJ-13", inbox, file), true);
  check("the item is gone", titles().includes("PROJ-13 newest again"), false);
  check("and is not added back before the session shows", await sync(), { added: [], removed: [], underway: [] });

  check("starting a ticket Jira does not list yet takes nothing", withdraw("PROJ-20", inbox, file), false);
  listed = [issue("PROJ-20", "late"), ...listed];
  check("when Jira lists it soon after, it is not added", await sync(), { added: [], removed: [], underway: [] });

  const before = titles().length;
  await rejects("a failing query leaves the inbox alone", () => syncInbox({ jql: "x", flaggedJql: "flags", blockedFile, sprintJql: "sprint", firstJql: "first", run: async () => { throw new Error("twg: no network"); }, site, inbox, file, sprintFile, firstFile, now }), /no network/);
  check("nothing changed on failure", titles().length, before);

  check("no sprint file yet means no sprint", readSprint(sprintFile), []);
  check("an empty sprint is not news", (await syncing()).orderMoved, false);
  sprinted = [issue("proj-11", "oldest"), issue("PROJ-13", "newest again")];
  check("a new sprint is news", (await syncing()).orderMoved, true);
  check("the sprint is saved in its own order", readSprint(sprintFile), ["PROJ-11", "PROJ-13"]);
  check("the same sprint again is not news", (await syncing()).orderMoved, false);
  sprinted = [issue("PROJ-13", "newest again"), issue("PROJ-11", "oldest")];
  check("a reordered sprint is news", (await syncing()).orderMoved, true);
  check("and saved in the new order", readSprint(sprintFile), ["PROJ-13", "PROJ-11"]);
  writeFileSync(sprintFile, "{ not json");
  check("a broken sprint file reads as no sprint", readSprint(sprintFile), []);

  check("no first file yet means no ticket goes first", readFirst(firstFile), []);
  firsts = [issue("PROJ-21", "fresh")];
  check("a new ticket to put first is news", (await syncing()).orderMoved, true);
  check("the tickets to put first are saved", readFirst(firstFile), ["PROJ-21"]);
  check("the same tickets again are not news", (await syncing()).orderMoved, false);
  firsts = [];
  check("a ticket that stops going first is news", (await syncing()).orderMoved, true);

  const oldest = readLedger(file)["PROJ-11"]!;
  listed = listed.map((one) => (one.key === "PROJ-11" ? { ...one, issuetype: { name: "Bug" } } : one));
  check("an item the sync made before types gets its type", (await syncing()).marked, [oldest]);
  check("it now starts with the type in front matter", list(dir).find((item) => item.id === oldest)!.text, `---\ntype: Bug\n---\nPROJ-11 oldest\n${url("PROJ-11")}`);
  check("it keeps its place and is not marked as edited", [list(dir).find((item) => item.id === oldest)!.editedAt, list(dir).find((item) => item.id === oldest)!.addedAt < now + 100], [undefined, true]);
  check("it is marked once", (await syncing()).marked, []);

  edit(oldest, "my notes", dir);
  listed = [];
  await syncing();
  check("reassignment detaches edited items", [list(dir).find(item => item.id === oldest)?.text, readLedger(file)["PROJ-11"]], ["my notes", undefined]);
  listed = [issue("PROJ-30", "fresh")];
  await syncing();
  const fresh = readLedger(file)["PROJ-30"]!;
  edit(fresh, "personal notes", dir);
  check("starting elsewhere detaches edited items", withdraw("PROJ-30", inbox, file), false);
  check("withdrawal preserves notes and suppresses remirroring", [readLedger(file)["PROJ-30"], list(dir).some(item => item.id === fresh)], ["", true]);
  listed = [issue("PROJ-31", "another")];
  await syncing();
  const disposable = readLedger(file)["PROJ-31"]!;
  edit(disposable, "discard", dir);
  listed = [];
  await syncing(run, false);
  check("retention can be disabled", list(dir).some(item => item.id === disposable), false);

  writeFileSync(file, "[]");
  await rejects("a broken ledger is named", sync, /jira-inbox\.json: expected an object/);
} finally {
  rmSync(home, { recursive: true, force: true });
}

if (fails) {
  console.log(`${fails} failed`);
  process.exit(1);
}
