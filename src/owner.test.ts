import { ownerOf, sessionOwners } from "./line.ts";


let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

const parents = new Map<number, number>([
  [900, 1],
  [901, 900],
  [902, 901],
  [910, 1],
  [911, 910],
  [920, 1],
  [921, 920],
  [700, 1],
  [701, 700],
]);

const owners = sessionOwners(
  [
    { pid: 901, sessionId: "aaaa" },
    { pid: 910, sessionId: "bbbb" },
  ],
  [{ pid: 920, sessionId: "pi-session" }],
);

const owner = (pid: number) => ownerOf(parents, owners, pid) ?? null;

check("a relay under a session belongs to it", owner(902), "aaaa");
check("and a session's own pid answers for itself", owner(901), "aaaa");
check("a second session's relay is not the first's", owner(911), "bbbb");
check("a relay under a pi session belongs to it", owner(921), "pi-session");
check("a relay under no session belongs to nobody", owner(701), null);
check("a pid the table never saw belongs to nobody", owner(4_242), null);

const orphaned = new Map<number, number>([[10, 11], [11, 10]]);
check("a cycle in the table stops rather than spinning", ownerOf(orphaned, owners, 10) ?? null, null);

const deep = new Map<number, number>();
for (let pid = 2; pid <= 100; pid++) deep.set(pid, pid - 1);
check("a chain longer than the walk gives up", ownerOf(deep, new Map([[1, "far"]]), 100) ?? null, null);
check("and one inside it is found", ownerOf(deep, new Map([[60, "near"]]), 80) ?? null, "near");

process.exit(fails === 0 ? 0 : 1);
