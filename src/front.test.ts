import { front } from "./front.ts";
import type { Waiting } from "@axkirillov/relay-contract/queue";


let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${label}`);
  fails++;
  console.log(`FAIL ${label}\n     got  ${g}\n     want ${w}`);
}

function ticket(id: string, at: number): Waiting {
  return { name: `${at}-1234.json`, at, pid: 1_234, rank: "normal", id, url: `http://x/${id}` };
}

const first = ticket("first", 1_000);
const second = ticket("second", 2_000);
const third = ticket("third", 3_000);
const waiting = [first, second, third];

function shown(after: number, asked: string | null, queue = waiting) {
  const f = front(queue, after, asked);
  return [f.head?.id ?? null, f.asked === null ? null : f.asked.split("-")[0]];
}

check("with nothing named the queue's first document is on screen", shown(0, null), ["first", null]);
check("and an empty queue shows nothing", shown(0, null, []), [null, null]);

check("a named document is on screen ahead of the head", shown(0, third.name), ["third", "3000"]);
check("and the name is kept while its document is in the queue", front(waiting, 0, third.name).asked, third.name);

check("a name whose document has been answered is spent, and the head is back", shown(0, third.name, [first, second]), [
  "first",
  null,
]);
check("a name nothing in the queue ever matched is spent too", shown(0, "9999-1.json"), ["first", null]);

check("a document named before the window was put away does not come back", shown(2_500, third.name, [first, second]), [
  null,
  null,
]);
check("and one that arrived after the close is the head as usual", shown(2_500, null), ["third", null]);
check("a document older than the close is on screen once it is asked for", shown(2_500, first.name), ["first", "1000"]);
check("a name still in the queue after a close is honoured", shown(1_500, third.name), ["third", "3000"]);

check("naming the head changes nothing about which document it is", shown(0, first.name), ["first", "1000"]);

const coming: Waiting = { name: "4000-1234.json", at: 4_000, pid: 1_234, rank: "normal", id: "coming" };
check("a named document that is not serving yet is still the answer", front([first, coming], 0, coming.name).head?.id, "coming");
check("and its url is what the caller has to wait for", front([first, coming], 0, coming.name).head?.url, undefined);

console.log(fails === 0 ? "\nall ok" : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
