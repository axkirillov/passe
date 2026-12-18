import { marked } from "marked";

type Page = { markdown: string; base: string } | { why: string };
type ReaderHost = {
  page(): Promise<Page>;
  openFile(reference: { path: string }): Promise<unknown>;
  openUrl(url: string): void;
};

const host = (window as unknown as { readerHost: ReaderHost }).readerHost;
const article = document.getElementById("page")!;

const external = /^[a-z][a-z0-9+.-]*:/i;

function fileUrl(base: string, reference: string): string {
  const path = reference.startsWith("/") ? reference : `${base.replace(/\/$/, "")}/${reference}`;
  return `file://${path.split("/").map(encodeURIComponent).join("/")}`;
}

function draw(page: Page): void {
  if ("why" in page) {
    const trouble = document.createElement("p");
    trouble.id = "trouble";
    trouble.textContent = page.why;
    article.replaceChildren(trouble);
    return;
  }
  const html = marked.parse(page.markdown, { async: false, gfm: true });
  const parsed = new DOMParser().parseFromString(html, "text/html");
  for (const unwanted of parsed.querySelectorAll("script, iframe, object, embed, style, link, meta, base, form")) unwanted.remove();
  for (const element of parsed.body.querySelectorAll("*")) {
    for (const attribute of [...element.attributes]) if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
  }
  for (const image of parsed.querySelectorAll("img")) {
    const source = decodeURI(image.getAttribute("src") ?? "");
    if (source && !external.test(source)) image.setAttribute("src", fileUrl(page.base, source));
  }
  for (const link of parsed.querySelectorAll("a")) {
    const target = link.getAttribute("href") ?? "";
    link.addEventListener("click", (event) => {
      event.preventDefault();
      if (!target || target.startsWith("#")) {
        if (target.length > 1) document.getElementById(decodeURIComponent(target.slice(1)))?.scrollIntoView();
        return;
      }
      if (/^https?:/i.test(target)) host.openUrl(target);
      else if (!external.test(target)) void host.openFile({ path: decodeURI(target.split("#")[0]) });
    });
  }
  article.replaceChildren(...parsed.body.childNodes);
}

void host.page().then(draw, (error: unknown) => draw({ why: `The page could not be read: ${String(error)}` }));
