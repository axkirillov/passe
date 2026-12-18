import { structuredPatch } from "diff";

export const historyPanel = document.getElementById("history-panel") as HTMLDialogElement;
const title = document.getElementById("history-title")!;
const compare = document.getElementById("compare")!;
const from = document.getElementById("from") as HTMLSelectElement;
const to = document.getElementById("to") as HTMLSelectElement;
const restore = document.getElementById("restore") as HTMLButtonElement;
const changes = document.getElementById("changes")!;
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
let request = 0;

document.getElementById("back")!.onclick = () => historyPanel.close();

function line(text: string, style = "") {
  const row = document.createElement("div");
  row.className = style;
  row.textContent = text;
  return row;
}

function difference(before: string, after: string) {
  const patch = structuredPatch("", "", before, after, undefined, undefined, { timeout: 250 });
  if (!patch) return changes.replaceChildren(line("Too many changes to compare. Showing the selected revision.", "warning"), line(after));
  if (!patch.hunks.length) return changes.replaceChildren(line("No differences.", "message"), line(after));
  const rows = document.createDocumentFragment();
  for (const hunk of patch.hunks) {
    rows.append(line(`− line ${hunk.oldStart}   + line ${hunk.newStart}`, "location"));
    for (const text of hunk.lines) {
      rows.append(line(text, text.startsWith("-") ? "removed" : text.startsWith("+") ? "added" : ""));
    }
  }
  changes.replaceChildren(rows);
}

export async function showHistory(file: SettingsFile, draft: string, apply: (text: string) => void) {
  title.textContent = `${file.title} · History`;
  compare.toggleAttribute("data-hidden", true);
  changes.replaceChildren(line("Loading revisions…", "message"));
  historyPanel.showModal();
  const { key } = file;
  const current = (id: number) => historyPanel.open && request === id;
  const read = async (value: string) => value ? ((await passePage.invoke("act", { key, action: "revision", input: Number(value) })) as string).replace(/\r\n?/g, "\n") : draft;
  function failed(id: number, error: unknown) {
    if (current(id)) changes.replaceChildren(line(`Could not read the history: ${error instanceof Error ? error.message : error}`, "warning"));
  }

  async function preview(initial = false): Promise<void> {
    const id = ++request;
    restore.disabled = true;
    restore.textContent = `Restore v${to.length - to.selectedIndex} to editor`;
    changes.replaceChildren(line("Comparing…", "message"));
    try {
      const [before, after] = await Promise.all([read(from.value), read(to.value)]);
      if (!current(id)) return;
      if (initial && after === draft && to.length > 1) {
        to.selectedIndex = 1;
        return preview();
      }
      difference(before, after);
      changes.scrollTop = 0;
      restore.disabled = after === draft;
      restore.onclick = () => {
        if (!current(id)) return;
        historyPanel.close();
        apply(after);
      };
    } catch (e) { failed(id, e); }
  }

  const id = ++request;
  try {
    const times = (await passePage.invoke("act", { key, action: "revisions" })) as number[];
    if (!current(id)) return;
    if (!times.length) return changes.replaceChildren(line("No revisions yet. Save a change to start this file’s history.", "message"));
    const labels = times.map((at, i) => `v${times.length - i} · ${date.format(at)}`);
    from.replaceChildren(new Option("Editor text", ""), ...labels.map((label, i) => new Option(label, String(times[i]))));
    to.replaceChildren(...labels.map((label, i) => new Option(label, String(times[i]))));
    compare.toggleAttribute("data-hidden", false);
    from.onchange = to.onchange = () => void preview();
    to.focus();
    await preview(true);
  } catch (e) { failed(id, e); }
}
