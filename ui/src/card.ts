import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap } from "@codemirror/view";
import { vim } from "@replit/codemirror-vim";
import type { PassConfig } from "../../src/passe-config.ts";
import { codeHighlight, theme } from "./theme.ts";

type CardDocument = { text: string; keymap: PassConfig["cardKeymap"] };
type CardHost = { open(name: string): Promise<CardDocument | undefined> };

const host = (window as unknown as { passeCard: CardHost }).passeCard;
const parent = document.getElementById("editor")!;
const name = new URLSearchParams(location.search).get("card") ?? "";

const fitted = EditorView.theme({ ".cm-content": { padding: "0.75rem 0" } });

let view: EditorView | null = null;

function draw({ text, keymap: keys }: CardDocument): void {
  view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        keys === "vim" ? vim({ status: true }) : [],
        history(),
        drawSelection(),
        EditorView.lineWrapping,
        markdown(),
        codeHighlight,
        theme,
        fitted,
        keymap.of([...historyKeymap, ...defaultKeymap]),
      ],
    }),
  });
  view.focus();
}

Object.assign(window, {
  cardText: () => view?.state.doc.toString(),
  cardTextHeight: () => {
    if (!view) return null;
    const panels = view.dom.getBoundingClientRect().height - view.scrollDOM.getBoundingClientRect().height;
    return Math.ceil(view.contentDOM.getBoundingClientRect().height + panels);
  },
});

void host.open(name).then((card) => {
  if (card) return draw(card);
  const trouble = document.createElement("p");
  trouble.id = "trouble";
  trouble.textContent = "This card's text is gone.";
  parent.replaceChildren(trouble);
});
