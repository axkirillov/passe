import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { colourNames, cssOf, macchiato } from "./colours.ts";
import { loadTheme, parseTheme, sowThemes, themeEntries, themeProblems, themeText } from "./themes.ts";

const dir = mkdtempSync(join(tmpdir(), "passe-themes-"));

assert.equal(colourNames.length, 26);
assert.equal(new Set(colourNames).size, 26);
assert.deepEqual(Object.keys(macchiato).sort(), [...colourNames].sort());
console.log("ok   a theme has the 26 Catppuccin colours, each once");

assert.deepEqual(parseTheme(themeText()), { colours: macchiato, title: "Macchiato" });
console.log("ok   the seed reads back as Macchiato");

sowThemes(dir);
assert.equal(readFileSync(join(dir, "macchiato.yaml"), "utf8"), themeText());
writeFileSync(join(dir, "macchiato.yaml"), 'crust: "#000000"\n');
sowThemes(dir);
assert.equal(readFileSync(join(dir, "macchiato.yaml"), "utf8"), 'crust: "#000000"\n');
console.log("ok   macchiato.yaml is written once and never over the user's edits");

writeFileSync(join(dir, "latte.yaml"), 'name: Latte\nbase: "#EFF1F5"\ncrust: "#dce0e8"\n');
const latte = loadTheme("latte", dir);
assert.equal(latte.trouble, undefined);
assert.equal(latte.colours.base, "#eff1f5");
assert.equal(latte.colours.text, macchiato.text);
console.log("ok   a colour left out is Macchiato's, and a hex is kept lower case");

assert.match(latte.css, /^:root:root\{--rosewater:#f4dbd6;/);
assert.match(latte.css, /--crust:#dce0e8;/);
assert.match(latte.css, /color-scheme:light\}$/);
assert.match(cssOf(macchiato), /color-scheme:dark\}$/);
console.log("ok   the CSS overrides the palette on :root and says whether it is light");

const missing = loadTheme("nope", dir);
assert.equal(missing.colours, macchiato);
assert.match(missing.trouble!, /There is no .*nope\.yaml\./);
console.log("ok   a missing theme is Macchiato, with the reason");

for (const [text, why] of [
  ["crust: [", /./],
  ["- a\n- b\n", /list of colours/],
  ["crust: #181926\n", /crust must be a colour like "#181926", in quotes/],
  ['crust: "red"\n', /crust must be a colour/],
  ['crust: "#181926"\ncrust: "#000000"\n', /./],
  ['cream: "#ffffff"\n', /cream is not a Catppuccin colour/],
  ["name: 3\n", /name must be text/],
] as const) {
  const parsed = parseTheme(text);
  assert.ok("why" in parsed && why.test(parsed.why), `${text} → ${JSON.stringify(parsed)}`);
}
writeFileSync(join(dir, "odd.yaml"), 'cream: "#ffffff"\n');
const odd = loadTheme("odd", dir);
assert.equal(odd.colours, macchiato);
assert.match(odd.trouble!, /odd\.yaml: cream is not a Catppuccin colour\./);
console.log("ok   a broken theme says which colour and how, and is Macchiato meanwhile");

assert.deepEqual(themeProblems('crust: "#000000"\n'), []);
assert.deepEqual(themeProblems("cream: 1\n"), [{ text: "The file is not a valid theme: cream is not a Catppuccin colour." }]);
console.log("ok   saving checks the theme before it is kept");

writeFileSync(join(dir, "bad name.yaml"), "");
assert.deepEqual(themeEntries(dir).map((e) => [e.name, e.title, Boolean(e.why)]), [
  ["bad name", undefined, true],
  ["latte", "Latte", false],
  ["macchiato", undefined, false],
  ["odd", undefined, true],
]);
console.log("ok   the list names each file, its title, and whether it reads");

rmSync(dir, { recursive: true, force: true });
