import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { askCardLayout, documentStage, hasCommandSubtitle, type Rect } from "./ask-card.ts";

const source = ts.createSourceFile("main.ts", readFileSync(new URL("./main.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const names = ["syncAskCard", "layout", "placeAskCard", "closedCardGone"];
const functions = new Map<string, string>();
function visit(node: ts.Node): void {
  if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) functions.set(node.name.text, node.getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(functions.size, names.length, "exercise the actual card and layout functions");
const js = ts.transpileModule([...functions.values()].join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const size = { width: 1600, height: 1000 };
const full: Rect = { x: 300, y: 0, width: 1300, height: 1000 };
const cardUrl = "http://127.0.0.1:4000/?card=1-1.json";

function rig() {
  const view = () => ({
    bounds: undefined as Rect | undefined, visible: true,
    setBounds(next: Rect) { this.bounds = next; }, setVisible(next: boolean) { this.visible = next; },
    webContents: { isFocused: () => false, focus() {}, send() {} },
  });
  const docView = view(), askCardView = view(), overlay = view();
  const children: unknown[] = [askCardView, docView];
  const contentView = {
    children,
    addChildView: (added: unknown) => children.push(added),
    removeChildView: (gone: unknown) => { children.splice(children.indexOf(gone), 1); },
  };
  const context = vm.createContext({
    win: { getContentBounds: () => size, setMinimumSize() {}, contentView },
    docView, askCardView, composerView: overlay,
    framePanes: () => [], minimumWidth: () => 0, arrange: () => ({ panes: new Map(), document: { x: 300, width: 1300 } }),
    framed: { panes: [] }, builtInPanes: {}, paneViews: new Map(),
    linkedEditor: { sync() {}, active: () => false }, terminal: { sync: () => 0 },
    composing: false, browsing: false, pruning: false, paletting: false, acting: false, settling: false, editing: false,
    readView: null, askCardFor: null, closedCardOnPage: false, shownFace: null, askCardText: null, askHeaderHeight: null,
    pendingCardJump: null, liveAskCards: new Map(), current: null,
    askOnScreen: () => context.current, showAskFace() {}, mountPluginAskCard() {}, keepKeys() {}, withKeys: (face: unknown) => face,
    whenLoaded: (_view: unknown, then: () => void) => then(),
    raiseOverlay: () => { contentView.removeChildView(overlay); contentView.addChildView(overlay); },
    askCardLayout, documentStage, hasCommandSubtitle,
  });
  vm.runInContext(js, context);
  return {
    context, docView, askCardView, overlay, children,
    open: (kind: string) => {
      context.current = { kind, sessionId: "s1", file: "/fixture/ask.md", url: cardUrl, ticketName: "1-1.json" };
      vm.runInContext("syncAskCard([{ url: current.url }])", context);
    },
    close: () => { context.current = null; vm.runInContext("syncAskCard([])", context); },
    loaded: () => vm.runInContext("closedCardGone()", context),
    layout: () => vm.runInContext("layout(win)", context),
  };
}

const cardText = askCardLayout(size, null).text;
const plain = (rect: Rect | undefined) => ({ ...rect });

for (const kind of ["merge", "done"]) {
  const closing = rig();
  closing.open(kind);
  assert.deepEqual(plain(closing.docView.bounds), cardText);
  closing.close();
  assert.equal(closing.askCardView.visible, false);
  assert.equal(closing.docView.bounds!.x, size.width, "a closed card's page is off screen until the next page replaces it");
  closing.layout();
  assert.equal(closing.docView.bounds!.x, size.width, "another layout does not bring it back");
  closing.loaded();
  assert.deepEqual(plain(closing.docView.bounds), full, "the next page gets the whole document area");
}

const again = rig();
again.open("merge");
again.close();
again.open("merge");
assert.deepEqual(plain(again.docView.bounds), cardText, "a card that follows a card is drawn as a card");
again.loaded();
assert.deepEqual(plain(again.docView.bounds), cardText);

const covered = rig();
covered.open("merge");
covered.children.push(covered.overlay);
covered.context.composing = true;
covered.layout();
assert.deepEqual(plain(covered.docView.bounds), cardText, "a card keeps its shape behind an overlay");
assert.equal(covered.askCardView.visible, true);
assert.equal(covered.children.at(-1), covered.overlay, "the overlay stays on top");

const arriving = rig();
arriving.children.splice(0, 3, arriving.docView, arriving.askCardView, arriving.overlay);
arriving.context.composing = true;
arriving.open("merge");
assert.deepEqual(arriving.children, [arriving.askCardView, arriving.docView, arriving.overlay], "a card that arrives under an overlay stays under it");

const reading = rig();
reading.open("merge");
reading.context.readView = { setBounds() {} };
reading.layout();
assert.equal(reading.docView.bounds!.x, size.width, "a card's page does not show behind a page being read");
reading.context.readView = null;
reading.layout();
assert.deepEqual(plain(reading.docView.bounds), cardText);

console.log("ok   a card is never drawn as a full document while it closes or sits behind another view");
