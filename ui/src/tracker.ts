import type { UsageFact, UsageSection } from "../../src/usage.ts";

const panel = document.getElementById("usage")!;
const limits = document.getElementById("limits")!;

passe.onSpend(sections => {
  panel.replaceChildren(...sections.map(section));
  limits.hidden = sections.length === 0;
});

function section({ name, why, rows, summary }: UsageSection): HTMLElement {
  const node = el("section", summary ? "provider provider-inline" : "provider");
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
  if (why) {
    const meta = el("div", "provider-meta");
    meta.append(el("span", "status label", rows.length || summary ? "STALE" : "UNAVAILABLE"));
    head.append(meta);
  }
  node.append(head);
  if (why) node.append(el("div", "status-note", why));
  node.append(...rows.map(row));
  return node;
}

function row(item: UsageSection["rows"][number]): HTMLElement {
  if ("rows" in item) {
    const node = el("div", item.style);
    node.append(el("h3", item.style === "funding" ? "funding-name label" : "limit-name", item.label), ...item.rows.map(row));
    return node;
  }
  if ("value" in item) return detail(item);
  const { pct } = item;
  const node = el("div", "quota");
  const head = el("div", "quota-head");
  const tier = pct >= 95 ? "spent" : pct >= 80 ? "near" : "under";
  head.append(el("span", "name", item.label), el("span", `pct ${tier}`, `${Math.round(pct)}% used`));
  const track = el("div", "track");
  const fill = el("div", `fill ${tier}`);
  fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  track.append(fill);
  node.append(head, track);
  for (const note of item.notes ?? []) node.append(el("div", "note", note));
  if (item.estimate) node.append(el("div", "estimate", item.estimate));
  if (item.detail) node.append(detail(item.detail));
  return node;
}

function detail(item: UsageFact): HTMLElement {
  const node = el("div", "fact");
  node.append(el("span", "name", item.label), el("span", "value", item.value));
  return node;
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
