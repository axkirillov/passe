import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap } from "@codemirror/view";
import { codeHighlight, theme } from "./theme.ts";

type CardHost = { text(name: string): Promise<string | undefined> };

const host = (window as unknown as { passeCard: CardHost }).passeCard;
const parent = document.getElementById("editor")!;
const name = new URLSearchParams(location.search).get("card") ?? "";

const fitted = EditorView.theme({ ".cm-content": { padding: "0.75rem 0" } });

let view: EditorView | null = null;

function draw(text: string): void {
  view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [history(), drawSelection(), EditorView.lineWrapping, markdown(), codeHighlight, theme, fitted, keymap.of([...historyKeymap, ...defaultKeymap])],
    }),
  });
}

Object.assign(window, {
  cardText: () => view?.state.doc.toString(),
  cardTextHeight: () => {
    const content = view?.contentDOM;
    return content ? Math.ceil(content.getBoundingClientRect().height) : null;
  },
});

void host.text(name).then((text) => {
  if (text !== undefined) return draw(text);
  const trouble = document.createElement("p");
  trouble.id = "trouble";
  trouble.textContent = "This card's text is gone.";
  parent.replaceChildren(trouble);
});
