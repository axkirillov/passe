import { useFixturePlugins } from "./fixture-plugins-by-path.ts";
import "./fixture-harness-host.ts";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-transcript-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
useFixturePlugins(process.env.RELAY_QUEUE_DIR, "claude", "pi");

const { read, tail, transcriptFile } = await import("../plugins/claude/transcript.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const cwd = "/Users/nobody/repos/worktrees/fixture/w-1";
const id = "0f0f0f0f-0000-4000-8000-000000000001";

function called(at: string, id: string, name: string, input: Record<string, unknown>): string {
  return JSON.stringify({
    type: "assistant",
    timestamp: at,
    message: { content: [{ type: "tool_use", id, name, input }] },
  });
}
function answered(at: string, id: string): string {
  return JSON.stringify({
    type: "user",
    timestamp: at,
    message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
  });
}
function said(at: string, text: string, model?: string, effort?: string): string {
  return JSON.stringify({
    type: "assistant",
    timestamp: at,
    effort,
    message: { content: [{ type: "text", text }], model },
  });
}

function typedIn(at: string, content: unknown): string {
  return JSON.stringify({ type: "user", timestamp: at, message: { content } });
}

function used(at: string, input: number, creation: number, read: number): string {
  return JSON.stringify({
    type: "assistant",
    timestamp: at,
    message: {
      content: [{ type: "text", text: "…" }],
      usage: {
        input_tokens: input,
        cache_creation_input_tokens: creation,
        cache_read_input_tokens: read,
        output_tokens: 700,
      },
    },
  });
}

function compacted(at: string): string {
  return JSON.stringify({
    type: "user",
    timestamp: at,
    isCompactSummary: true,
    message: { content: [{ type: "text", text: "summary of the conversation so far" }] },
  });
}

function write(sessionId: string, lines: string[]) {
  const file = transcriptFile(sessionId, cwd);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, lines.join("\n") + "\n");
}

const t = (minutes: number) => new Date(Date.UTC(2026, 7, 18, 10, minutes, 0)).toISOString();

try {
  const folder = join(home, "named");
  mkdirSync(folder);
  symlinkSync(folder, join(home, "linked"));
  check("a folder reached through a link is named after its real path",
    transcriptFile(id, join(home, "linked")), join(home, "projects", realpathSync(folder).replace(/[^A-Za-z0-9-]/g, "-"), `${id}.jsonl`));

  write(id, [
    said(t(0), "Starting on the four gates."),
    called(t(1), "a1", "Bash", { command: "rg -n gate src", description: "Find the gates" }),
    answered(t(2), "a1"),
    called(t(3), "a2", "Bash", { command: "pnpm test", description: "Run the suite" }),
    called(t(4), "a3", "Read", { file_path: `${cwd}/src/gates.ts` }),
    answered(t(5), "a3"),
    called(t(6), "a4", "Bash", { command: "pnpm build", description: "Build it" }),
  ]);

  const one = tail(transcriptFile(id, cwd), cwd);
  check(
    "newest first, in the words the call gave",
    one.steps.map((s) => s.label),
    ["Build it", "Read src/gates.ts", "Run the suite", "Find the gates"],
  );
  check(
    "only the newest unanswered call is in flight",
    one.steps.map((s) => s.running),
    [true, false, false, false],
  );
  check("and each carries when it was made", one.steps[0].at, Date.parse(t(6)));
  check("the last words are still the last words", one.lastWords, "Starting on the four gates.");
  check("it last spoke with its newest call", one.spokeAt, Date.parse(t(6)));


  write(id, [
    called(t(1), "b1", "Bash", { command: "git push", description: "Push the branch" }),
    answered(t(2), "b1"),
  ]);
  check("answered, so nothing is running", tail(transcriptFile(id, cwd), cwd).steps.map((s) => s.running), [false]);
  check("and no words is no words", tail(transcriptFile(id, cwd), cwd).lastWords, undefined);


  write(id, [
    called(t(1), "c1", "Bash", {
      command: "cd /Users/nobody/repos/worktrees/fixture/w-1 && pnpm install 2>&1 | tail -5",
      description: "Bootstrap the worktree",
    }),
    called(t(2), "c2", "Edit", { file_path: `${cwd}/ui/src/line.ts` }),
    called(t(3), "c3", "Write", {
      file_path: "/private/tmp/claude-2049044150/-Users-nobody-repos/0f0f/scratchpad/report.md",
      content: "# a report\nwith a body nobody wants on a row",
    }),
    called(t(4), "c4", "Grep", { pattern: "waitingFor" }),
    called(t(5), "c5", "mcp__tools__catalog_get_item", { productId: 4 }),
  ]);
  check(
    "each call named",
    tail(transcriptFile(id, cwd), cwd).steps.map((s) => s.label),
    [
      "catalog_get_item",
      "Grep waitingFor",
      "Write …/scratchpad/report.md",
      "Edit ui/src/line.ts",
      "Bootstrap the worktree",
    ],
  );


  write(id, [
    ...Array.from({ length: 9 }, (_, i) => called(t(i + 1), `d${i}`, "Bash", { command: "x", description: `step ${i}` })),
  ]);
  check("five deep, newest first", tail(transcriptFile(id, cwd), cwd).steps.map((s) => s.label), [
    "step 8",
    "step 7",
    "step 6",
    "step 5",
    "step 4",
  ]);


  write(id, [
    JSON.stringify({ type: "attachment", timestamp: t(1), content: "x".repeat(2_000) }),
    "{not json",
    called(t(2), "e1", "Bash", { command: "ls", description: "Look around" }),
  ]);
  check("the rubbish is stepped over", tail(transcriptFile(id, cwd), cwd).steps.map((s) => s.label), ["Look around"]);

  check("no transcript, no claim", tail(transcriptFile("0f0f0f0f-0000-4000-8000-0000000000ff", cwd), cwd), { steps: [] });


  write(id, [
    typedIn(t(0), "<system-reminder>\nthe memory file, hundreds of lines\n</system-reminder>\nfix the focus bug"),
    JSON.stringify({
      type: "assistant",
      timestamp: t(1),
      message: {
        content: [
          { type: "text", text: "Looking at both panes." },
          { type: "tool_use", id: "f1", name: "Read", input: { file_path: `${cwd}/src/main.ts` } },
          { type: "thinking", thinking: "four times the words, and not what this screen is for" },
          { type: "tool_use", id: "f2", name: "Bash", input: { command: "pnpm test", description: "Run the suite" } },
        ],
      },
    }),
    JSON.stringify({ type: "assistant", timestamp: t(2), isSidechain: true, message: { content: [{ type: "text", text: "the subagent's own words" }] } }),
    JSON.stringify({ type: "user", timestamp: t(2), isSidechain: true, message: { content: "what the subagent was told" } }),
    answered(t(3), "f2"),
    typedIn(t(4), "<system-reminder>after</system-reminder>ship it<system-reminder>and before</system-reminder>"),
    said(t(5), "Done."),
  ]);

  const whole = read(transcriptFile(id, cwd), cwd);
  check(
    "his words, its words and its calls, in the order they happened",
    whole.turns,
    [
      { who: "you", text: "fix the focus bug", at: Date.parse(t(0)) },
      { who: "it", text: "Looking at both panes.", at: Date.parse(t(1)) },
      { who: "did", text: "Read src/main.ts", at: Date.parse(t(1)) },
      { who: "did", text: "Run the suite", at: Date.parse(t(1)) },
      { who: "you", text: "ship it", at: Date.parse(t(4)) },
      { who: "it", text: "Done.", at: Date.parse(t(5)) },
    ],
  );
  check("and nothing was dropped for a cap", whole.more, 0);

  write(id, [typedIn(t(1), "<command-name>/doctor</command-name><command-args></command-args>")]);
  check("a command is the command", read(transcriptFile(id, cwd), cwd).turns, [
    { who: "you", text: "/doctor", at: Date.parse(t(1)) },
  ]);

  write(id, Array.from({ length: 2_003 }, (_, i) => said(t(1), `turn ${i}`)));
  const capped = read(transcriptFile(id, cwd), cwd);
  check("the cap keeps the end", [capped.turns.length, capped.turns[0].text, capped.more], [2_000, "turn 3", 3]);

  write(id, [
    JSON.stringify({ type: "attachment", timestamp: t(1), content: "x".repeat(2_000) }),
    "{not json",
    JSON.stringify({ type: "system", timestamp: t(1), content: "a hook fired" }),
    said(t(2), "Still here."),
  ]);
  check("nothing but turns", read(transcriptFile(id, cwd), cwd).turns.map((t) => t.text), ["Still here."]);

  check("no transcript, nothing to read", read(transcriptFile("0f0f0f0f-0000-4000-8000-0000000000fe", cwd), cwd), {
    turns: [],
    more: 0,
  });

  write(id, [used(t(1), 4, 1_000, 90_000), said(t(2), "Done."), used(t(3), 2, 500, 120_000)]);
  check("fullness is the newest request, cache and all", tail(transcriptFile(id, cwd), cwd).context, 120_502);

  write(id, [used(t(1), 2, 500, 120_000), compacted(t(2)), said(t(3), "Carrying on.")]);
  check("a compaction newer than the usage says nothing", tail(transcriptFile(id, cwd), cwd).context, undefined);

  write(id, [used(t(1), 2, 500, 120_000), compacted(t(2)), used(t(3), 1, 100, 9_000)]);
  check("a compaction older than the usage is history", tail(transcriptFile(id, cwd), cwd).context, 9_101);

  write(id, [typedIn(t(1), "hello")]);
  check("a session that has sent nothing has no fullness", tail(transcriptFile(id, cwd), cwd).context, undefined);

  write(id, [said(t(1), "Starting.", "claude-sonnet-5"), said(t(2), "Switched.", "claude-opus-5-5")]);
  check("the model is the newest assistant turn's", tail(transcriptFile(id, cwd), cwd).model, "claude-opus-5-5");

  write(id, [said(t(1), "No model on this line.")]);
  check("no model on the line, no model reported", tail(transcriptFile(id, cwd), cwd).model, undefined);

  write(id, [
    said(t(1), "Starting.", "claude-opus-5-5", "max"),
    said(t(2), "Dialled down.", "claude-opus-5-5", "medium"),
  ]);
  check("the effort is the newest assistant turn's", tail(transcriptFile(id, cwd), cwd).effort, "medium");

  write(id, [said(t(1), "No effort on this line.")]);
  check("no effort on the line, no effort reported", tail(transcriptFile(id, cwd), cwd).effort, undefined);

  const cached = (at: string, fiveMinutes: number, oneHour: number) => JSON.stringify({
    type: "assistant",
    timestamp: at,
    message: {
      content: [{ type: "text", text: "…" }],
      usage: { input_tokens: 3, cache_read_input_tokens: 9000, cache_creation: { ephemeral_5m_input_tokens: fiveMinutes, ephemeral_1h_input_tokens: oneHour } },
    },
  });
  write(id, [cached(t(1), 0, 400)]);
  check("a one-hour cache write gives an hour", tail(transcriptFile(id, cwd), cwd).cacheLifeMs, 3_600_000);
  write(id, [cached(t(1), 0, 400), cached(t(2), 120, 0), cached(t(3), 0, 0)]);
  check("the newest write decides, and a turn that only read is skipped", tail(transcriptFile(id, cwd), cwd).cacheLifeMs, 300_000);
  write(id, [said(t(1), "No usage on this line.")]);
  check("no cache write, no lifetime claimed", tail(transcriptFile(id, cwd), cwd).cacheLifeMs, undefined);

  const deep = "0f0f0f0f-0000-4000-8000-000000000002";
  const filler = Array.from({ length: 400 }, (_, i) =>
    JSON.stringify({ type: "attachment", timestamp: t(1), pad: "p".repeat(400), i }),
  );
  write(deep, [
    called(t(1), "z1", "Bash", { command: "echo far back", description: "Long ago" }),
    ...filler,
    compacted(t(2)),
    said(t(3), "Carrying on after the compaction."),
  ]);
  const stopped = tail(transcriptFile(deep, cwd), cwd);
  check("the newest words are still read", stopped.lastWords, "Carrying on after the compaction.");
  check("the compaction still says nothing about fullness", stopped.context, undefined);
  check("and the window does not grow for a number that is not there", stopped.steps.length, 0);

  console.log(fails === 0 ? "all ok" : `${fails} failed`);
} finally {
  rmSync(home, { recursive: true, force: true });
}

process.exit(fails === 0 ? 0 : 1);
