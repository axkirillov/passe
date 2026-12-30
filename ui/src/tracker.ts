import type { UsageFact, UsageGroup, UsageQuota, UsageSection } from "../../src/usage.ts";

type UsageRow = UsageSection["rows"][number];

const panel = document.getElementById("usage")!;
const limits = document.getElementById("limits")!;

passe.onSpend(sections => {
  panel.replaceChildren(...sections.map(section));
  limits.hidden = sections.length === 0;
});

function section({ name, why, rows, summary }: UsageSection): HTMLElement {
  const node = el("section", "provider");
  const head = el("div", "provider-head");
  head.append(el("h2", "provider-name label", name));
  if (summary) {
    const inline = el("div", "provider-summary");
    inline.title = summary.title;
    for (const [i, part] of summary.parts.entries()) {
      if (i) inline.append(el("span", "sep", " · "));
      inline.append(el("span", "value", part.value), el("span", "period", ` ${part.label}`));
    }
    head.append(inline);
  }
  if (why) head.append(el("div", "why", why));
  node.append(head, ...blocks(rows.filter(item => !isFunding(item))), ...rows.filter(isFunding).map(extras));
  return node;
}

function blocks(rows: UsageRow[]): HTMLElement[] {
  const runs: UsageRow[][] = [];
  for (const item of rows) {
    const run = runs.at(-1);
    if (run && isQuota(run[0]) && isQuota(item)) run.push(item);
    else runs.push([item]);
  }
  return runs.flatMap(run => {
    const quotas = run.filter(isQuota);
    return quotas.length === 2 ? [pair(quotas[1], quotas[0])] : run.map(block);
  });
}

function block(item: UsageRow): HTMLElement {
  if ("rows" in item) return additional(item);
  return isQuota(item) ? single(item) : fact(item);
}

function additional({ label, rows }: UsageGroup): HTMLElement {
  const node = el("div", "additional");
  const [only, ...others] = rows;
  if (only && !others.length && isQuota(only)) node.append(single(only, label));
  else node.append(el("h3", "limit-name", label), ...blocks(rows));
  return node;
}

function pair(lead: UsageQuota, other: UsageQuota): HTMLElement {
  const node = el("div", "pair");
  const names = el("div", "ends");
  const start = titled(el("div", "end"), lead);
  start.append(el("span", "name", lead.label), percentage(lead));
  const end = titled(el("div", "end"), other);
  end.append(percentage(other), el("span", "name", other.label));
  names.append(start, end);
  node.append(names, track(lead, "track"), track(other, "track second"));
  if (noteOf(lead) || noteOf(other)) {
    const notes = el("div", "ends");
    notes.append(el("div", "note", noteOf(lead)), el("div", "note", noteOf(other)));
    node.append(notes);
  }
  return node;
}

function single(item: UsageQuota, label = item.label): HTMLElement {
  const node = titled(el("div", "quota"), item);
  const head = el("div", "quota-head");
  head.append(el("span", "name", label));
  const note = noteOf(item);
  if (note) head.append(el("span", "note", note));
  head.append(percentage(item));
  node.append(head, track(item, "track"));
  return node;
}

function extras({ rows }: UsageGroup): HTMLElement {
  const node = el("div", "extras");
  node.append(...rows.map(item => {
    if (!isQuota(item)) return el("span", "extra", `${item.label} ${item.value}`);
    return titled(el("span", `extra ${tierOf(item)}`, `${item.label} ${item.detail?.value ?? percent(item)}`), item);
  }));
  return node;
}

function fact(item: UsageFact): HTMLElement {
  const node = el("div", "fact");
  node.append(el("span", "name", item.label), el("span", "value", item.value));
  return node;
}

function track(item: UsageQuota, className: string): HTMLElement {
  const node = el("div", className);
  const fill = el("div", `fill ${tierOf(item)}`);
  fill.style.width = `${Math.max(0, Math.min(100, item.pct))}%`;
  node.append(fill);
  return node;
}

function percentage(item: UsageQuota): HTMLElement {
  return el("span", `pct ${tierOf(item)}`, percent(item));
}

function percent({ pct }: UsageQuota): string {
  return `${Math.round(pct)}%`;
}

function tierOf({ pct }: UsageQuota): string {
  return pct >= 95 ? "spent" : pct >= 80 ? "near" : "under";
}

function noteOf({ notes, estimate, detail }: UsageQuota): string | undefined {
  return estimate ?? detail?.value ?? notes?.at(-1);
}

function titled(node: HTMLElement, item: UsageQuota): HTMLElement {
  const { label, notes = [], estimate, detail } = item;
  node.title = [`${label} ${percent(item)} used`, ...notes, estimate, detail && `${detail.label} ${detail.value}`].filter(Boolean).join(" · ");
  return node;
}

function isFunding(item: UsageRow): item is UsageGroup {
  return "rows" in item && item.style === "funding";
}

function isQuota(item: UsageRow): item is UsageQuota {
  return "pct" in item;
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
