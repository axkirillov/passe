import assert from "node:assert/strict";

import { askCardEdges, askCardLayout, hasCommandSubtitle } from "./ask-card.ts";

const window = { width: 1600, height: 1000 };
const { header, footer, frame, leastText } = askCardEdges;

{
  const { card, text } = askCardLayout(window, 200);
  assert.deepEqual(card, { x: (1600 - 760) / 2, y: 70, width: 760, height: header + 200 + footer });
  assert.deepEqual(text, { x: card.x + frame, y: card.y + header, width: 760 - 2 * frame, height: 200 });
  console.log("ok   a short text gets a centred popup, 760 px wide, only as tall as the text");
}
{
  const subtitle = "gh pr merge https://github.com/o/r/pull/7 --squash";
  assert.equal(hasCommandSubtitle({ subtitle }), false);
  assert.equal(hasCommandSubtitle({ subtitleKind: "command", subtitle: "" }), false);
  assert.equal(hasCommandSubtitle({ subtitleKind: "command", subtitle }), true);
  for (const measured of [90, 158, 300]) {
    const { card, text } = askCardLayout(window, 200, measured);
    assert.equal(card.height, frame + measured + 200 + footer);
    assert.equal(text.y, card.y + frame + measured);
    assert.equal(text.height, 200);
  }
  console.log("ok   the editable document starts under the measured command header");
}
{
  const { card } = askCardLayout({ width: 800, height: 900 }, 200);
  assert.equal(card.width, 704);
  assert.equal(card.x, 48);
  console.log("ok   a narrow window gets a popup 88 % of its width");
}
{
  const { card } = askCardLayout(window, 5_000);
  assert.equal(card.height, 800);
  console.log("ok   a long text stops at 80 % of the window's height and scrolls inside");
}
{
  const { card } = askCardLayout(window, null);
  assert.equal(card.height, 800);
  console.log("ok   before the text is measured, the popup takes the room");
}
{
  const { text } = askCardLayout(window, 10);
  assert.equal(text.height, leastText);
  console.log("ok   a one-line text still gets a body to type in");
}
{
  const { card, text } = askCardLayout({ width: 40, height: 60 }, 200);
  assert.ok(card.width >= 0 && card.height >= 0 && text.width >= 0 && text.height >= 0);
  console.log("ok   a tiny window gives no negative sizes");
}
