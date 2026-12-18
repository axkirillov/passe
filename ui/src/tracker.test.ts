import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { buildSync } from "esbuild";
import type { UsageSection } from "../../src/usage.ts";

const { sectionsOf } = await import(new URL("../../fixtures/passe-plugins/usage/sections.ts", import.meta.url).href);

class Element {
  tag: string;
  className = "";
  text = "";
  title = "";
  hidden = false;
  children: Element[] = [];
  style: Record<string, string> = {};
  constructor(tag: string) { this.tag = tag; }
  get textContent(): string { return this.text + this.children.map(child => child.textContent).join(""); }
  set textContent(text: string) { this.text = text; this.children = []; }
  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.text = ""; this.children = children; }
  all(className: string): Element[] {
    return [this, ...this.children.flatMap(child => child.all(className))].filter(node => node.className.split(" ").includes(className));
  }
  one(className: string): Element {
    const found = this.all(className)[0];
    assert.ok(found, `element exists: ${className}`);
    return found;
  }
  html(): string {
    const style = Object.entries(this.style).map(([key, value]) => `${key}:${value}`).join(";");
    const title = this.title ? ` title="${escape(this.title)}"` : "";
    return `<${this.tag} class="${escape(this.className)}"${title} style="${escape(style)}">${escape(this.text)}${this.children.map(child => child.html()).join("")}</${this.tag}>`;
  }
}

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

const panel = new Element("div");
const limits = new Element("section");
let display!: (sections: UsageSection[]) => void;
const render = (values: unknown) => display(sectionsOf(values));
const code = buildSync({
  entryPoints: [fileURLToPath(new URL("./tracker.ts", import.meta.url))],
  bundle: true, write: false, format: "iife", platform: "browser",
}).outputFiles[0].text;
runInContext(code, createContext({
  document: { getElementById: (id: string) => id === "limits" ? limits : panel, createElement: (tag: string) => new Element(tag) },
  passe: { onSpend: (callback: typeof display) => { display = callback; } },
}));

const reset = Date.parse("2026-09-09T21:00:00+02:00");
const clock = (at: number) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(at));
const day = (at: number) => new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(at));
const fixture = {
  claude: {
    session: { pct: 68, resetsAt: reset }, sessionEta: reset - 1_800_000,
    week: { pct: 41, resetsAt: reset + 5 * 86_400_000 },
    credits: { pct: 12.5, spent: 12.5, limit: 100, currency: "EUR" },
  },
  codex: {
    session: { pct: 91, minutes: 300, resetsAt: reset },
    week: { pct: 31, minutes: 10_080, resetsAt: reset + 5 * 86_400_000 },
    credits: { balance: "12.50", unlimited: false },
    monthly: { pct: 12.3, spent: "123,456", limit: "1,000,000", resetsAt: reset + 21 * 86_400_000 },
    resetCredits: 2,
    additional: [{ name: "Additional model allowance", primary: { pct: 88, minutes: 300, resetsAt: reset } }],
    why: "Codex numbers are 30 minutes old",
  },
  gemini: {
    today: 1.64,
    week: 4.2,
    month: 12.5,
    total: 42,
  },
};

display([]);
assert.equal(limits.hidden, true);
assert.equal(panel.children.length, 0);
render({ claude: {}, codex: { allowed: true } });
assert.equal(limits.hidden, true);
render(fixture);
assert.equal(limits.hidden, false);
const [claude, codex, gemini] = panel.children;
assert.deepEqual(panel.all("provider-name").map(node => node.textContent), ["CLAUDE", "CODEX", "GEMINI"]);
assert.equal(panel.all("token-rate").length, 0);
assert.deepEqual(claude.children.map(node => node.className), ["provider-head", "quota", "quota", "funding"]);
const first = claude.children[1];
assert.deepEqual(first.children.map(node => node.className), ["quota-head", "track", "note", "estimate"]);
assert.equal(first.one("name").textContent, "5 hours");
assert.equal(first.one("pct").textContent, "68% used");
assert.equal(first.one("note").textContent, `Resets ${clock(reset)}`);
assert.equal(first.one("estimate").textContent, `Estimated full ${clock(reset - 1_800_000)}`);
assert.equal(claude.children[2].one("name").textContent, "Week");
assert.equal(claude.one("funding").one("name").textContent, "Extra usage");
assert.equal(claude.one("funding").one("value").textContent, "€12.50 of €100.00");
assert.equal(claude.one("funding").one("pct").textContent, "13% used");
assert.equal(claude.all("status").length, 0);
console.log("ok   quotas own their bar, reset and forecast; Claude funding stays separate");

assert.deepEqual(codex.children.map(node => node.className), ["provider-head", "status-note", "quota", "quota", "funding", "additional"]);
assert.equal(codex.one("status").textContent, "STALE");
assert.equal(codex.children[1].textContent, fixture.codex!.why);
const funding = codex.one("funding");
assert.deepEqual(funding.children.map(node => node.className), ["funding-name label", "fact", "quota", "fact"]);
assert.equal(funding.children[1].one("name").textContent, "Credit balance");
assert.equal(funding.children[1].one("value").textContent, "12.50");
assert.equal(funding.one("quota").one("name").textContent, "Monthly credits");
assert.deepEqual(funding.one("quota").all("note").map(node => node.textContent), ["123,456 of 1,000,000 credits", `Resets ${day(reset + 21 * 86_400_000)}`]);
assert.equal(funding.children[3].one("name").textContent, "Banked resets");
assert.equal(funding.children[3].one("value").textContent, "2");
assert.equal(codex.one("additional").one("limit-name").textContent, "Additional model allowance");
assert.equal(codex.one("additional").one("pct").textContent, "88% used");
assert.deepEqual(gemini.children.map(node => node.className), ["provider-head"]);
assert.equal(gemini.one("provider-summary").textContent, "$1.64 today · $12.50 mo");
assert.equal(gemini.one("provider-summary").title, "Today $1.64 · Week $4.20 · Month $12.50 · Total $42.00");
console.log("ok   stale status comes first; credit balances, monthly usage, resets, model limits and compact Gemini spend survive");

for (const provider of ["claude", "codex"] as const) {
  render({ [provider]: { why: "the usage call was refused" } });
  assert.equal(panel.one("status").textContent, "UNAVAILABLE");
  assert.equal(panel.one("status-note").textContent, "the usage call was refused");
  assert.equal(panel.all("quota").length, 0);
  assert.equal(panel.all("funding").length, 0);
  render({ [provider]: { session: { pct: 0 } } });
  assert.equal(panel.all("status").length, 0);
  assert.equal(panel.all("status-note").length, 0);
  assert.equal(panel.one("pct").textContent, "0% used");
  assert.equal(panel.all("note").length, 0);
}
render({ claude: { sessionEta: reset } });
assert.equal(limits.hidden, true);
render({ codex: { credits: { unlimited: true } } });
assert.equal(panel.one("value").textContent, "unlimited");
render({ codex: { credits: { unlimited: false, balance: "0" } } });
assert.equal(panel.one("value").textContent, "0");
render({ codex: { credits: { unlimited: false } } });
assert.equal(panel.one("value").textContent, "available");
render({ codex: { resetCredits: 1 } });
assert.equal(panel.one("name").textContent, "Banked resets");
assert.equal(panel.one("value").textContent, "1");
console.log("ok   unavailable, recovered, zero, unlimited and partial states do not invent values");

for (const [minutes, label] of [[1, "1 minute"], [30, "30 minutes"], [60, "1 hour"], [300, "5 hours"], [1440, "1 day"], [2880, "2 days"], [10080, "Week"], [20160, "2 weeks"]] as const) {
  render({ codex: { session: { pct: 1, minutes } } });
  assert.equal(panel.one("name").textContent, label);
}
render({ codex: { primary: "week", week: { pct: 96, minutes: 10080 }, additional: [{ name: "<model & name>", primary: { pct: 2 }, secondary: { pct: 3, minutes: 30 } }] } });
assert.equal(panel.one("name").textContent, "Week");
assert.deepEqual(panel.one("additional").all("name").map(node => node.textContent), ["Primary", "30 minutes"]);
assert.equal(panel.one("limit-name").textContent, "<model & name>");
for (const [pct, tier, width] of [[-1, "under", "0%"], [0, "under", "0%"], [79, "under", "79%"], [80, "near", "80%"], [95, "spent", "95%"], [110, "spent", "100%"]] as const) {
  render({ claude: { session: { pct } } });
  assert.equal(panel.one("fill").className, `fill ${tier}`);
  assert.equal(panel.one("fill").style.width, width);
  assert.equal(panel.one("pct").textContent, `${pct}% used`);
}
console.log("ok   provider durations, weekly primary, thresholds and fill clamping remain accurate");

const page = readFileSync(new URL("../tracker.html", import.meta.url), "utf8");
assert.match(page, /\.quota \+ \.quota\s*\{\s*margin-top:/);
assert.doesNotMatch(page, /\.window \+ \.window/);
assert.match(page, /grid-template-columns:\s*auto minmax\(0, 1fr\)/);
assert.match(page, /overflow-y:\s*auto/);
assert.match(page, /margin-top: auto/);
assert.match(page, /max-height: 50%/);
assert.match(page, /id="limits" aria-label="Limits"/);
assert.match(page, /assets\/tabs\.js/);
assert.match(page, /class="left-tabs" role="tablist"/);
const snapshot = process.argv.indexOf("--snapshot");
if (snapshot >= 0) {
  render(fixture);
  writeFileSync(process.argv[snapshot + 1], page.replace(/<body>[\s\S]*<\/body>/, `<body style="width:340px"><div id="activity" data-hidden></div><section id="limits" aria-label="Limits"><h2 class="label">limits</h2><div id="usage">${panel.children.map(node => node.html()).join("")}</div></section></body>`));
}
console.log("\nall ok");
