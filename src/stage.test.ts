import { stage, type Screen } from "./stage.ts";

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

function screen(id: number, label: string, width: number, height: number, x = 0): Screen {
  return { id, label, workArea: { x, y: 0, width, height } };
}

const external = screen(1, "DELL U2412M", 1920, 1055);
const builtIn = screen(2, "Built-in Retina Display", 1728, 1085, 1920);

check("the built-in takes the run, not the screen he works on", stage([external, builtIn], external.id)?.id, 2);
check("and the other way round if he ever moves the menu bar", stage([external, builtIn], builtIn.id)?.id, 1);

check("a laptop on its own has no second screen", stage([builtIn], builtIn.id), undefined);
check("a lid closed is a screen that is simply not there", stage([external], external.id), undefined);
check("and an empty desk answers rather than throwing", stage([], 1), undefined);

const small = screen(3, "Sidecar", 1180, 780, 3648);
check("the roomiest of the others wins", stage([external, builtIn, small], external.id)?.id, 2);
check("a small screen is not chosen just for being last", stage([external, small, builtIn], external.id)?.id, 2);
check("and the primary is never it, however big", stage([screen(9, "Studio", 5120, 2800), builtIn], 9)?.id, 2);

const twinA = screen(4, "U2412M", 1920, 1055, 1920);
const twinB = screen(5, "U2412M", 1920, 1055, 3840);
check("identical screens go to the lower id", stage([external, twinA, twinB], external.id)?.id, 4);
check("and to the same one whichever order they are reported in", stage([twinB, twinA, external], external.id)?.id, 4);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
