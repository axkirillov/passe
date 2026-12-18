import { offerFix } from "./fix-line.ts";

const book = document.getElementById("book")!;
const list = document.getElementById("list")!;
const quiet = document.getElementById("quiet")!;
const trouble = document.getElementById("trouble")!;
offerFix(trouble, "Log pages panel");

let shelf: Shelf = { title: null, at: null, logPages: [] };

passe.logPages.onSet((page) => {
  shelf = page;
  passe.pane.show(page.at !== null);
  trouble.toggleAttribute("data-hidden", true);
  draw();
});

function draw(): void {
  book.textContent = shelf.title ?? "";
  const any = shelf.logPages.length > 0;
  list.toggleAttribute("data-hidden", !any);
  quiet.toggleAttribute("data-hidden", any);
  if (!any) {
    quiet.textContent = shelf.at ? "SUMMARY.md lists no pages" : "no log on screen";
    list.replaceChildren();
    return;
  }
  list.replaceChildren(...shelf.logPages.map(part));
}

function part(c: LogPage): HTMLElement {
  const el = document.createElement("div");
  el.className = c.depth > 0 ? "part deep" : "part";
  el.textContent = c.title;
  if (c.path === shelf.at) el.setAttribute("data-on", "");
  el.addEventListener("click", () => void turn(c));
  return el;
}

async function turn(c: LogPage): Promise<void> {
  if (c.path === shelf.at) return;
  const read = await passe.logPages.show(c.path);
  if (read.drawn) return;
  trouble.textContent = read.why;
  trouble.toggleAttribute("data-hidden", false);
}
