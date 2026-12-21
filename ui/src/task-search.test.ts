import assert from "node:assert/strict";
import { taskSearch } from "./task-search.ts";

type Text = { id: string; text: string; why?: string };

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

function harness(count: number) {
  const books = Array.from({ length: count }, (_, i) => ({ id: `b${i}`, title: `Title ${i}`, task: `tree/${i}`, text: "" }));
  const calls: { ids: string[]; resolve(texts: Text[]): void; reject(error: Error): void }[] = [];
  const requests = pending<Record<string, string>>();
  let requestCalls = 0;
  let changes = 0;
  const search = taskSearch(books, {
    texts: ids => new Promise<Text[]>((resolve, reject) => { calls.push({ ids, resolve, reject }); }),
    requests: () => { requestCalls++; return requests.promise; },
  }, () => { changes++; });
  const answer = (index: number) => calls[index].resolve(calls[index].ids.map(id => ({ id, text: `words of ${id}` })));
  return { books, calls, search, answer, requests, requestCalls: () => requestCalls, changes: () => changes };
}

{
  const h = harness(40);
  h.search.search(false);
  await settle();
  assert.equal(h.calls.length, 0, "no query reads no text");
  assert.equal(h.search.status(), "");
  assert.equal(h.search.complete(), false);

  h.search.preview("b3");
  assert.equal(h.search.text("b3"), undefined);
  assert.deepEqual(h.calls[0].ids, ["b3"], "a preview reads just its row");
  h.search.preview("b3");
  assert.equal(h.calls.length, 1, "a pending preview is not read twice");
  h.answer(0);
  await settle();
  assert.deepEqual(h.search.text("b3"), { id: "b3", text: "words of b3" });
  assert.equal(h.changes(), 1, "the arrival is announced once");
  assert.equal(h.search.haystack(h.books[3]), "title 3 b3 tree/3 words of b3 ");
  assert.equal(h.requestCalls(), 0, "requests are not read without a query");

  h.search.search(true);
  await settle();
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].ids.length, 16, "indexing reads sixteen logs at a time");
  assert.ok(!h.calls[1].ids.includes("b3"), "and skips what it already has");
  assert.equal(h.search.status(), "Searching log text: 1 of 40 tasks…");
  h.answer(1);
  await settle();
  assert.equal(h.search.status(), "Searching log text: 17 of 40 tasks…");
  assert.equal(h.calls.length, 3, "the next batch follows at once");

  h.search.search(false);
  h.answer(2);
  await settle();
  assert.equal(h.calls.length, 3, "clearing the query stops further batches");
  assert.equal(h.search.status(), "");
  assert.equal(h.requestCalls(), 0);

  h.search.search(true);
  await settle();
  assert.equal(h.calls.length, 4, "typing again resumes where indexing stopped");
  assert.equal(h.calls[3].ids.length, 7);
  const before = h.search.haystack(h.books[0]);
  h.calls[3].reject(new Error("disk gone"));
  await settle();
  assert.equal(h.search.text("b39")?.why, "Error: disk gone", "a failed batch marks each of its logs unreadable");
  assert.equal(h.requestCalls(), 1, "requests are read once every log has been tried");
  assert.equal(h.search.status(), "Searching saved Request titles and replies… 7 logs unreadable.");
  h.requests.resolve({ b0: "Request reply" });
  await settle();
  assert.equal(h.search.request("b0"), "Request reply");
  assert.equal(before, "title 0 b0 tree/0 words of b0 ");
  assert.equal(h.search.haystack(h.books[0]), "title 0 b0 tree/0 words of b0 request reply", "request text joins the haystack when it lands");
  assert.equal(h.search.status(), "Search incomplete: 7 logs unreadable. Refresh to retry.");
  assert.equal(h.search.complete(), false, "unreadable logs keep the search incomplete");
  console.log("ok   task search: previews, batches of sixteen, pausing with the query, failed batches and request text");
}

{
  const h = harness(2);
  h.search.search(true);
  await settle();
  h.answer(0);
  await settle();
  assert.equal(h.search.status(), "Searching saved Request titles and replies…");
  h.requests.reject(new Error("store unreadable"));
  await settle();
  assert.equal(h.search.status(), "Search incomplete: Request search failed. Refresh to retry.");
  assert.equal(h.search.complete(), false, "a failed Request read keeps the search incomplete");
  console.log("ok   task search: a failed Request read is said, not hidden");
}

{
  const h = harness(2);
  h.search.search(true);
  await settle();
  h.calls[0].resolve([{ id: "b0", text: "only one" }]);
  await settle();
  assert.equal(h.search.text("b1")?.why, "No text was returned.", "a log missing from the reply is unreadable, not empty");
  h.requests.resolve({});
  await settle();
  assert.equal(h.search.status(), "Search incomplete: 1 logs unreadable. Refresh to retry.");
  console.log("ok   task search: a log the reader left out is reported");
}

{
  const h = harness(3);
  h.search.search(true);
  await settle();
  h.answer(0);
  await settle();
  h.requests.resolve({});
  await settle();
  assert.equal(h.search.complete(), true);
  assert.equal(h.search.status(), "Searched log text and saved Request titles and replies.");
  console.log("ok   task search: complete only when every log and the Request store were read");
}

{
  const h = harness(20);
  h.search.search(true);
  await settle();
  const before = h.changes();
  h.search.dispose();
  h.answer(0);
  await settle();
  assert.equal(h.search.text("b0"), undefined, "a disposed search keeps no late text");
  assert.equal(h.changes(), before, "and announces nothing");
  assert.equal(h.calls.length, 1, "and schedules no further batch");
  assert.equal(h.requestCalls(), 0);
  h.search.preview("b5");
  assert.equal(h.calls.length, 1, "a disposed search reads no preview");
  console.log("ok   task search: closing drops late replies and stops indexing");
}

console.log("\nall ok");
