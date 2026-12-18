import { archiveOf, editOf, moveOf, pruneOf, readingOf, taskKeyOf, type Archive, type Chord, type Edit, type Move, type Prune, type Reading, type TaskKey } from "./keys.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function chord(key: string, mods: Partial<Chord> = {}): Chord {
  const code = key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : mods.code;
  return {
    key,
    code: code ?? "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  };
}

const moves = (name: string, e: Chord, want: Move) => check(name, moveOf(e), want);

moves("↵ takes the row you are on", chord("Enter"), "pick");
moves("⇧↵ takes it too — there is no line to add", chord("Enter", { shiftKey: true }), "pick");
moves("esc closes the overlay", chord("Escape"), "cancel");

moves("↓ moves down", chord("ArrowDown"), "down");
moves("↑ moves up", chord("ArrowUp"), "up");
moves("⌃N moves down", chord("n", { ctrlKey: true }), "down");
moves("⌃P moves up", chord("p", { ctrlKey: true }), "up");
moves("⌃⇧N still moves down", chord("N", { ctrlKey: true, shiftKey: true }), "down");
moves("⌃N off the physical key alone", chord("dead", { code: "KeyN", ctrlKey: true }), "down");

moves("⌃J takes the row, as it accepts in the compose box", chord("j", { ctrlKey: true }), "pick");
moves("⌃J off the physical key alone", chord("dead", { code: "KeyJ", ctrlKey: true }), "pick");
moves("⌃J reported as a line feed", { key: "\n", code: "", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, "pick");
moves("⌘J is not it", chord("j", { metaKey: true }), "typing");
moves("⌃⌥J is not it either", chord("j", { ctrlKey: true, altKey: true }), "typing");
moves("⌘N is the window's, not the field's", chord("n", { metaKey: true }), "typing");
moves("⌘O likewise", chord("o", { metaKey: true }), "typing");
moves("⌃A is the field's own", chord("a", { ctrlKey: true }), "typing");
moves("and typing is typing", chord("a"), "typing");
moves("a space is typing — it separates the words of a search", chord(" ", { code: "Space" }), "typing");


const reads = (name: string, e: Chord, want: Reading) => check(name, readingOf(e), want);

reads("esc goes back to the list, not out of the overlay", chord("Escape"), "back");
reads("↵ does the act — revive, or open the standing one", chord("Enter"), "act");
reads("⇧↵ is the same act", chord("Enter", { shiftKey: true }), "act");

reads("↓ scrolls", chord("ArrowDown"), "down");
reads("↑ scrolls", chord("ArrowUp"), "up");
reads("⌃N scrolls down", chord("n", { ctrlKey: true }), "down");
reads("⌃P scrolls up", chord("p", { ctrlKey: true }), "up");
reads("⌃N off the physical key alone", chord("dead", { code: "KeyN", ctrlKey: true }), "down");

reads("space is the scroller's", chord(" ", { code: "Space" }), "none");
reads("⇟ is the scroller's", chord("PageDown"), "none");
reads("home is the scroller's", chord("Home"), "none");
reads("⌘↓ is the machine's — the bottom of a page", chord("ArrowDown", { metaKey: true }), "none");

reads("a letter is nobody's here", chord("j"), "none");
reads("⌃J acts here too", chord("j", { ctrlKey: true }), "act");
reads("⌘J still does not", chord("j", { metaKey: true }), "none");


const both = (e: Chord) =>
  `${e.metaKey ? "⌘" : ""}${e.altKey ? "⌥" : ""}${e.ctrlKey ? "⌃" : ""}${e.shiftKey ? "⇧" : ""}${e.key}`;

const archives = (name: string, e: Chord, want: Archive) => check(name, archiveOf(e), want);

archives("↵ restores the archived session you are on", chord("Enter"), "restore");
archives("⇧↵ restores it too", chord("Enter", { shiftKey: true }), "restore");
archives("⌃J restores it as well", chord("j", { ctrlKey: true }), "restore");
archives("⌃J off the physical key alone", chord("dead", { code: "KeyJ", ctrlKey: true }), "restore");

archives("⌃D asks to forget it", chord("d", { ctrlKey: true }), "forget");
archives("⌃⇧D is the same ask", chord("D", { ctrlKey: true, shiftKey: true }), "forget");
archives("⌃D off the physical key alone", chord("dead", { code: "KeyD", ctrlKey: true }), "forget");
archives("⌘D is the browser's, not the card's", chord("d", { metaKey: true }), "typing");
archives("⌃⌥D is not it either", chord("d", { ctrlKey: true, altKey: true }), "typing");

const tasks = (name: string, e: Chord, want: TaskKey) => check(name, taskKeyOf(e), want);

tasks("⌃O opens the task's log", chord("o", { ctrlKey: true }), "log");
tasks("⌃⇧O is the same", chord("O", { ctrlKey: true, shiftKey: true }), "log");
tasks("⌃O off the physical key alone", chord("dead", { code: "KeyO", ctrlKey: true }), "log");
tasks("⌘O is not the page's", chord("o", { metaKey: true }), "typing");
tasks("⌃⌥O is not it either", chord("o", { ctrlKey: true, altKey: true }), "typing");
tasks("a plain o is typing", chord("o"), "typing");
tasks("↵ still restores on the task page", chord("Enter"), "restore");
tasks("⌃D still forgets on the task page", chord("d", { ctrlKey: true }), "forget");

archives("esc closes the card", chord("Escape"), "cancel");
archives("↓ moves down", chord("ArrowDown"), "down");
archives("↑ moves up", chord("ArrowUp"), "up");
archives("⌃N moves down", chord("n", { ctrlKey: true }), "down");
archives("⌃P moves up", chord("p", { ctrlKey: true }), "up");
archives("a letter goes to the filter", chord("a"), "typing");
archives("a space separates the words of a search", chord(" ", { code: "Space" }), "typing");

check(
  "the prune card would have swallowed the ↵ this card restores on",
  [pruneOf(chord("Enter")), archiveOf(chord("Enter"))],
  ["typing", "restore"],
);

const prunes = (name: string, e: Chord, want: Prune) => check(name, pruneOf(e), want);

prunes("⌃D asks to tear the row down", chord("d", { ctrlKey: true }), "tearDown");
prunes("⌃⇧D asks for the finished lot", chord("D", { ctrlKey: true, shiftKey: true }), "finish");
prunes("⌃D off the physical key alone", chord("dead", { code: "KeyD", ctrlKey: true }), "tearDown");
prunes("⌃⇧D off the physical key alone", chord("dead", { code: "KeyD", ctrlKey: true, shiftKey: true }), "finish");
prunes("⌘D is the browser's, not the card's", chord("d", { metaKey: true }), "typing");
prunes("⌃⌥D is not it either", chord("d", { ctrlKey: true, altKey: true }), "typing");
prunes("⇧D alone is a letter in the filter", chord("D", { shiftKey: true }), "typing");
check(
  "the shift is read on the worktrees card only; the archive card keeps ⌃⇧D as forget",
  [pruneOf(chord("D", { ctrlKey: true, shiftKey: true })), archiveOf(chord("D", { ctrlKey: true, shiftKey: true }))],
  ["finish", "forget"],
);

for (const e of [
  chord("Escape"),
  chord("ArrowDown"),
  chord("ArrowUp"),
  chord("n", { ctrlKey: true }),
  chord("p", { ctrlKey: true }),
  chord("a"),
  chord(" ", { code: "Space" }),
])
  check(`the task page answers ${both(e)} as the list does`, archiveOf(e), moveOf(e));

const edits = (name: string, e: Chord, want: Edit) => check(name, editOf(e), want);

edits("⌃J saves the workflow", chord("j", { ctrlKey: true }), "save");
edits("esc leaves it", chord("Escape"), "cancel");
edits("↵ is a line in a file", chord("Enter"), "typing");
edits("tab indents rather than moving on", chord("Tab"), "indent");
edits("⇧tab is left alone", chord("Tab", { shiftKey: true }), "typing");
edits("⌘S is not the key here", chord("s", { metaKey: true }), "typing");

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
