import type { UsageSection } from "../../src/usage.ts";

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
  node.append(...rows.map(one => row(one)));
  return node;
}

function row(item: UsageSection["rows"][number], group?: string): HTMLElement {
  if ("rows" in item) {
    const node = el("div", item.style);
    const named = item.style === "additional";
    if (named && item.rows.length > 1) node.append(el("h3", "limit-name", item.label));
    node.append(...item.rows.map(one => row(one, named ? item.label : undefined)));
    if (named && item.rows.length === 1) node.querySelector(".name")!.textContent = item.label;
    return node;
  }
  const { label } = item;
  const full = [group, label].filter(Boolean).join(" · ");
  if ("value" in item) {
    const node = el("div", "fact");
    node.append(el("span", "name", label), el("span", "value", item.value));
    return node;
  }
  const { pct, notes = [], estimate, detail } = item;
  const spent = detail && `${detail.label} ${detail.value}`;
  const tier = pct >= 95 ? "spent" : pct >= 80 ? "near" : "under";
  const track = el("div", "track");
  const fill = el("div", `fill ${tier}`);
  fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  track.append(fill);
  const node = el("div", "quota");
  node.title = [`${full}: ${Math.round(pct)}% used`, ...notes, estimate, spent].filter(Boolean).join("\n");
  node.append(el("span", "name", label), track, el("span", `pct ${tier}`, `${Math.round(pct)}%`));
  const note = estimate ?? detail?.value ?? notes.at(-1);
  if (note) node.append(el("span", "note", note));
  return node;
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
