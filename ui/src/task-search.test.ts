import assert from "node:assert/strict";
import type { LogMatches } from "../../src/task-index.ts";
import type { LogText } from "../../src/log-browser.ts";
import { taskSearch } from "./task-search.ts";

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
const book = { id: "b3", task: "tree/3", title: "Title 3" };

function harness() {
  const calls: { terms: string[]; result: ReturnType<typeof pending<LogMatches>> }[] = [];
  const previews: { ids: string[]; result: ReturnType<typeof pending<LogText[]>> }[] = [];
  const requests = pending<Record<string, string>>();
  let requestCalls = 0;
  let changes = 0;
  let cancellations = 0;
  const search = taskSearch({
    texts(ids) {
      const result = pending<LogText[]>();
      previews.push({ ids, result });
      return result.promise;
    },
    cancelSearch() { cancellations++; },
    matches(terms) {
      const result = pending<LogMatches>();
      calls.push({ terms, result });
      return result.promise;
    },
    requests: () => { requestCalls++; return requests.promise; },
  }, () => { changes++; });
  return { calls, previews, search, requests, cancellations: () => cancellations, requestCalls: () => requestCalls, changes: () => changes };
}

{
  const h = harness();
  h.search.search([]);
  assert.equal(h.calls.length, 0);
  assert.equal(h.search.status(), "");
  void h.search.preview("b3");
  void h.search.preview("b3");
  assert.equal(h.previews.length, 1);
  assert.deepEqual(h.previews[0].ids, ["b3"]);
  h.previews[0].result.resolve([{ id: "b3", text: "Preview" }]);
  await settle();
  assert.equal(h.search.text("b3")?.text, "Preview");
  assert.equal(h.requestCalls(), 0);

  const terms = ["tit", "/3", "needle", "reply"];
  h.search.search(terms);
  h.search.search([...terms]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.search.status(), "Searching log text…");
  assert.equal(h.search.matches(book), false);
  h.calls[0].result.resolve({ hits: [[], [], ["b3"], []], unreadable: 0 });
  await settle();
  assert.equal(h.search.status(), "Searching saved Request titles and replies…");
  assert.equal(h.search.matches(book), false);
  h.requests.resolve({ b3: "A human Reply" });
  await settle();
  assert.equal(h.search.request("b3"), "A human Reply");
  assert.equal(h.search.matches(book), true);
  assert.equal(h.search.complete(), true);
  assert.equal(h.search.status(), "Searched log text and saved Request titles and replies.");
  assert.equal(h.previews.length, 1);
  h.search.search(["needle"]);
  assert.equal(h.search.matches(book), true);
  assert.equal(h.calls.length, 1);
  h.search.search(["needle", "extra"]);
  assert.deepEqual(h.calls[1].terms, ["extra"]);
  h.calls[1].result.resolve({ hits: [["b3"]], unreadable: 0 });
  await settle();
  assert.equal(h.search.matches(book), true);
  console.log("ok   task search: only the preview loads text, terms can match across all sources");
}

{
  const h = harness();
  h.search.search(["a"]);
  h.search.search(["ab"]);
  h.search.search(["abc"]);
  assert.equal(h.calls.length, 1);
  h.calls[0].result.resolve({ hits: [["b3"]], unreadable: 0 });
  await settle();
  assert.equal(h.search.matches(book), false);
  assert.deepEqual(h.calls.map(call => call.terms), [["a"], ["abc"]]);
  h.search.search([]);
  assert.equal(h.cancellations(), 1);
  h.calls[1].result.reject(new Error("superseded"));
  h.requests.resolve({});
  await settle();
  assert.equal(h.search.status(), "");
  h.search.search(["b3"]);
  assert.equal(h.search.matches(book), true);
  assert.equal(h.requestCalls(), 1);
  h.calls[2].result.resolve({ hits: [[]], unreadable: 7 });
  await settle();
  assert.equal(h.search.status(), "Search incomplete: 7 logs unreadable. Refresh to retry.");
  assert.equal(h.search.complete(), false);
  console.log("ok   task search: typing coalesces queries, late replies cannot replace the latest results");
}

{
  const h = harness();
  h.search.search(["log"]);
  h.calls[0].result.resolve({ hits: [["b3"]], unreadable: 0 });
  h.requests.reject(new Error("store unreadable"));
  await settle();
  assert.equal(h.search.matches(book), true);
  assert.equal(h.search.status(), "Search incomplete: Request search failed. Refresh to retry.");
  assert.equal(h.search.complete(), false);
  h.search.search(["b3"]);
  h.calls[1].result.reject(new Error("unavailable"));
  await settle();
  assert.match(h.search.status(), /Log search failed/);
  assert.equal(h.search.matches(book), true);
  void h.search.preview("b3");
  h.previews[0].result.resolve([]);
  await settle();
  assert.equal(h.search.text("b3")?.why, "No text was returned.");
  console.log("ok   task search: missing text and failures stay visible without hiding other matches");
}

{
  const h = harness();
  h.search.search(["first"]);
  h.search.search(["next"]);
  void h.search.preview("b3");
  h.search.dispose();
  assert.equal(h.cancellations(), 1);
  h.calls[0].result.resolve({ hits: [["b3"]], unreadable: 0 });
  h.requests.resolve({});
  h.previews[0].result.resolve([{ id: "b3", text: "late" }]);
  await settle();
  assert.equal(h.search.text("b3"), undefined);
  assert.equal(h.changes(), 0);
  assert.equal(h.calls.length, 1);
  void h.search.preview("b5");
  assert.equal(h.previews.length, 1);
  console.log("ok   task search: closing drops late replies and queued searches");
}

console.log("\nall ok");
