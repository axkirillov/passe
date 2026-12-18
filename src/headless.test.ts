import { commandOf, headless, pressOf, speak, type Command, type Reading } from "./headless.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function gate(name: string, env: { headless?: string; queue?: string }, want: string) {
  const before = [process.env.PASSE_HEADLESS, process.env.RELAY_QUEUE_DIR];
  if (env.headless === undefined) delete process.env.PASSE_HEADLESS;
  else process.env.PASSE_HEADLESS = env.headless;
  if (env.queue === undefined) delete process.env.RELAY_QUEUE_DIR;
  else process.env.RELAY_QUEUE_DIR = env.queue;
  check(name, headless(), want);
  for (const [k, v] of [["PASSE_HEADLESS", before[0]], ["RELAY_QUEUE_DIR", before[1]]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

gate("nothing asked, nothing happens", {}, "off");
gate("the human's own window is never headless", { queue: "/tmp/round/queue" }, "off");
gate("asked for with no private tree is refused", { headless: "1" }, "refused");
gate("asked for under a private tree is on", { headless: "1", queue: "/tmp/round/queue" }, "on");

const says = (name: string, line: string, want: Command | null) => check(name, commandOf(line), want);

says("a verb on its own", "compose", { do: "compose" });
says("the tasks overlay", "logs", { do: "logs" });
says("the key that takes two", "esc", { do: "esc" });
says("and the one that shuts the log", "shut", { do: "shut" });
says("asking for a reading", "state", { do: "state" });
says("the end of a round", "quit", { do: "quit" });

says("a chord goes through the router", "press cmd+p", { do: "press", keyCode: "p", modifiers: ["meta"] });
says("two held keys", "press cmd+shift+p", { do: "press", keyCode: "p", modifiers: ["meta", "shift"] });
says("the log's close key", "press ctrl+o", { do: "press", keyCode: "o", modifiers: ["control"] });
says("a key with a name", "press tab", { do: "press", keyCode: "Tab", modifiers: [] });
says("esc spelled either way", "press escape", { do: "press", keyCode: "Escape", modifiers: [] });
says("a chord with nothing to press", "press cmd+", { do: "unknown", said: "press cmd+" });
says("a word that is not a key", "press cmd+palette", { do: "unknown", said: "press cmd+palette" });
says("a modifier that is not one", "press hyper+p", { do: "unknown", said: "press hyper+p" });
check("and the same held key twice is nothing", pressOf("cmd+cmd+p"), null);

says("focus names its view", "focus doc", { do: "focus", view: "doc" });
says("focus with no view is nothing", "focus", { do: "unknown", said: "focus" });

says("a blank line is nothing", "   ", null);
says("a comment is nothing", "# the overlay is up by now", null);

says("indented, still a verb", "   compose  ", { do: "compose" });

says("a sentence keeps its spaces", "type the feed drops custom_label_0", {
  do: "type",
  text: "the feed drops custom_label_0",
});
says("and its own hashes and quotes", 'type why does #4 say "no"?', { do: "type", text: 'why does #4 say "no"?' });
says("typing nothing is still typing", "type", { do: "type", text: "" });

says("the caret goes mid-word", "caret 9", { do: "caret", at: 9 });
says("the start of the line is a position", "caret 0", { do: "caret", at: 0 });
says("nowhere is not a position", "caret", { do: "unknown", said: "caret" });
says("nor is a word", "caret nine", { do: "unknown", said: "caret nine" });
says("nor is half a character", "caret 2.5", { do: "unknown", said: "caret 2.5" });
says("nor is behind the start", "caret -1", { do: "unknown", said: "caret -1" });

says("the workflow list has a verb of its own", "workflows", { do: "workflows" });
says("and so does the theme list", "themes", { do: "themes" });
says("and so does the plugin settings list", "plugins", { do: "plugins" });
says("and so does the models page", "models", { do: "models" });
says("one plugin's settings open by name", "plugin pi", { do: "plugin", name: "pi" });
says("the worktrees card has one too", "worktrees", { do: "worktrees" });

says("an unknown verb comes back", "composse", { do: "unknown", said: "composse" });
says("with its arguments, to read the typo by", "typ hello", { do: "unknown", said: "typ hello" });

const report: Reading = {
  showing: "arrived.md",
  composing: true,
  armed: false,
  browsing: false,
  pruning: false,
  paletting: false,
  acting: false,
  settling: false,
  editing: false,
  reading: null,
  up: true,
  surfaced: 1,
  views: { compose: { keys: true, at: "text", caret: 9 }, doc: { keys: false, at: "cm-content", caret: null } },
};

const first = speak(report, null);
check("the first reading always speaks", first !== null, true);
check("and it is the report itself", first && JSON.parse(first.line).views.compose.caret, 9);
check("the same reading again is silence", speak(report, first!.kept), null);

const moved: Reading = { ...report, views: { ...report.views, compose: { keys: false, at: "text", caret: 9 } } };
check("the keys leaving the overlay speaks", speak(moved, first!.kept) !== null, true);
const drifted: Reading = { ...report, views: { ...report.views, doc: { keys: false, at: "BODY", caret: null } } };
check("so does a change two levels down", speak(drifted, first!.kept) !== null, true);

console.log(fails ? `\n${fails} failed` : "\nall ok");
process.exit(fails ? 1 : 0);
