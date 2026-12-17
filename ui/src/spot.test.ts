import { beside, spot } from "./spot.ts";

const pane = { width: 380, height: 800 };
const menu = { width: 200, height: 160 };

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

check("the corner goes under the pointer", spot({ x: 40, y: 100 }, menu, pane), { x: 40, y: 100 });
check("and still does at the last x that fits", spot({ x: 174, y: 100 }, menu, pane), { x: 174, y: 100 });

check("with no room right it opens leftward from the pointer", spot({ x: 300, y: 100 }, menu, pane), {
  x: 100,
  y: 100,
});
check("a right-click at the very edge keeps the menu a gap off it", spot({ x: 379, y: 100 }, menu, pane), {
  x: 174,
  y: 100,
});

check("with no room below it is lifted just enough to fit", spot({ x: 40, y: 700 }, menu, pane), { x: 40, y: 634 });
check("and a click on the very last pixel opens the same menu", spot({ x: 40, y: 800 }, menu, pane), { x: 40, y: 634 });

check("a menu wider than the pane starts at the left gap", spot({ x: 300, y: 100 }, { width: 500, height: 160 }, pane), {
  x: 6,
  y: 100,
});
check("a menu taller than the pane starts at the top gap", spot({ x: 40, y: 700 }, { width: 200, height: 900 }, pane), {
  x: 40,
  y: 6,
});

const sub = { width: 150, height: 60 };

check("a submenu abuts the panel it came out of", beside({ left: 20, right: 170, top: 100 }, sub, pane), {
  x: 170,
  y: 100,
});
check("with no room right it goes to the panel's other side", beside({ left: 218, right: 368, top: 100 }, sub, pane), {
  x: 68,
  y: 100,
});
check("the last x with room on the right", beside({ left: 74, right: 224, top: 100 }, sub, pane), { x: 224, y: 100 });
check("one pixel further and it flips", beside({ left: 75, right: 225, top: 100 }, sub, pane), { x: 6, y: 100 });
check("no room either side and it starts at the left gap", beside({ left: 40, right: 300, top: 100 }, sub, pane), {
  x: 6,
  y: 100,
});
check("it starts level with the row that opened it", beside({ left: 20, right: 170, top: 34 }, sub, pane), {
  x: 170,
  y: 34,
});
check("a row near the bottom lifts the submenu just enough to fit", beside({ left: 20, right: 170, top: 780 }, sub, pane), {
  x: 170,
  y: 734,
});

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
