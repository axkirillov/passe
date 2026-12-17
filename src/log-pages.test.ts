import { bookTitle, href, parse, summary } from "./log-pages.ts";

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const book = `# Logs in pages

- [What prompted this](prompted.md)
* [The goal](goal.md)
  - [Constraints](limits.md)
- [Where it stands](where-it-stands.md)
`;

check("the title is the first heading, not the word Summary", bookTitle(book), "Logs in pages");
check("every list style is a page", parse(book).map((c) => c.href), [
  "prompted.md",
  "goal.md",
  "limits.md",
  "where-it-stands.md",
]);
check("indentation is one level of nesting", parse(book).map((c) => c.depth), [0, 0, 1, 0]);
check("and no deeper", parse("- [a](a.md)\n      - [b](b.md)\n").map((c) => c.depth), [0, 1]);
check("an indented first entry has nothing to nest under", parse("    - [a](a.md)\n").map((c) => c.depth), [0]);

check("prose around the list is not a page", parse("Some words [link](http://x).\n").length, 0);
check("a link out of the log is refused", parse("- [up](../elsewhere.md)\n").length, 0);
check("so is an absolute one", parse("- [root](/etc/passwd.md)\n").length, 0);
check("and anything that is not markdown", parse("- [css](style.css)\n").length, 0);
check("a page listed twice is one page", parse("- [a](a.md)\n- [again](a.md)\n").length, 1);

check(
  "what is written round-trips",
  parse(summary("A book", parse(book))).map((c) => c.title),
  ["What prompted this", "The goal", "Constraints", "Where it stands"],
);
check("with its title kept", bookTitle(summary("A book", parse(book))), "A book");

check("a filename comes off the title", href("Where it stands"), "where-it-stands.md");
check("punctuation and case go", href("⚠️ The `channel` gap, measured!"), "the-channel-gap-measured.md");
check("a name already taken is numbered", href("The goal", ["the-goal.md"]), "the-goal-2.md");
check("a title with nothing usable in it still names a file", href("⚠️ ✅"), "page.md");

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
