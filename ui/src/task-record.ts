export const sections = ["Conversations", "Artifacts", "Requests", "Usage"] as const;
export type Section = typeof sections[number];

export function taskRecord(counts: Record<Exclude<Section, "Usage">, number>, choose: (section: Section) => void) {
  const tabs = document.createElement("div");
  tabs.className = "record-tabs tabs";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Task history");
  const record = sections.map(name => {
    const id = `record-${name.toLowerCase()}`;
    const tab = document.createElement("button");
    tab.type = "button";
    tab.id = `${id}-tab`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", id);
    tab.textContent = name === "Usage" ? name : `${name} ${counts[name]}`;
    tab.addEventListener("click", () => choose(name));
    tabs.append(tab);
    const panel = document.createElement("section");
    panel.id = id;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    panel.tabIndex = -1;
    return { name, tab, panel };
  });
  function select(section: Section) {
    for (const { name, tab, panel } of record) {
      tab.setAttribute("aria-selected", String(name === section));
      tab.tabIndex = name === section ? 0 : -1;
      panel.toggleAttribute("data-hidden", name !== section);
    }
    return record.find(entry => entry.name === section)!.panel;
  }
  return { tabs, panels: record.map(entry => entry.panel), select };
}
