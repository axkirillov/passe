import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

const crust = "var(--crust)";
const mantle = "var(--mantle)";
const surface0 = "var(--surface0)";
const surface2 = "var(--surface2)";
const overlay0 = "var(--overlay0)";
const overlay2 = "var(--overlay2)";
const subtext1 = "var(--subtext1)";
const rosewater = "var(--rosewater)";
const mauve = "var(--mauve)";
const red = "var(--red)";
const peach = "var(--peach)";
const green = "var(--green)";
const teal = "var(--teal)";
const sky = "var(--sky)";
const blue = "var(--blue)";

const size = 14;
const leading = 1.5;

export const theme = EditorView.theme(
  {
    "&": { color: subtext1, backgroundColor: crust, height: "100%", fontSize: `${size}px` },
    ".cm-scroller": {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      lineHeight: `${leading}`,
      overflowX: "hidden",
      width: "100%",
      maxWidth: "calc(96ch + 4rem)",
      margin: "0 auto",
    },
    ".cm-content": {
      padding: "1.25rem 0 45vh 0",
      caretColor: rosewater,
    },
    ".cm-line": { padding: "0 0.75rem" },

    ".cm-gutters": {
      backgroundColor: "transparent",
      borderRight: "none",
      color: overlay0,
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 0.75rem 0 0.75rem",
      minWidth: "3ch",
    },

    "&.cm-focused .cm-cursor": { borderLeftColor: rosewater, borderLeftWidth: "2px" },
    "&.cm-focused .cm-fat-cursor": { background: rosewater, outline: "none" },
    "&:not(.cm-focused) .cm-fat-cursor": { background: "none", outline: `1px solid ${rosewater}` },
    ".cm-fat-cursor-mark": { background: rosewater },

    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
      {
        background: surface2,
      },
    ".cm-activeLine": { backgroundColor: "transparent" },

    ".cm-panels": { backgroundColor: mantle, color: subtext1 },
    ".cm-panel.cm-search input, .cm-panel.cm-search button": {
      backgroundColor: crust,
      color: subtext1,
      border: `1px solid ${surface0}`,
    },
    ".cm-vim-panel": {
      backgroundColor: mantle,
      color: subtext1,
      padding: "4px 1rem",
      borderTop: `1px solid ${surface0}`,
    },
    ".cm-vim-panel input": { color: subtext1, fontFamily: "inherit" },
  },
  { dark: true },
);

export const codeHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.definitionKeyword, t.operatorKeyword, t.modifier, t.self], color: mauve },
    { tag: [t.string, t.special(t.string), t.regexp], color: green },
    { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.escape, t.character], color: peach },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment, t.meta], color: overlay0, fontStyle: "italic" },
    { tag: [t.typeName, t.className, t.namespace, t.changed], color: teal },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.propertyName, t.macroName], color: blue },
    { tag: [t.standard(t.variableName), t.special(t.variableName)], color: sky },
    { tag: [t.variableName, t.definition(t.variableName)], color: subtext1 },
    { tag: t.tagName, color: red },
    { tag: t.attributeName, color: peach },
    { tag: [t.operator, t.punctuation, t.bracket, t.separator, t.derefOperator], color: overlay2 },
    { tag: t.invalid, color: red },
  ]),
);
