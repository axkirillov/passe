export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

const gap = 6;

export function spot(at: Point, menu: Size, pane: Size): Point {
  const right = pane.width - gap - menu.width;
  const x = Math.max(gap, Math.min(at.x <= right ? at.x : at.x - menu.width, right));
  const bottom = pane.height - gap - menu.height;
  const y = Math.max(gap, Math.min(at.y, bottom));
  return { x, y };
}

export type Box = { left: number; right: number; top: number };

export function beside(anchor: Box, menu: Size, pane: Size): Point {
  const fits = anchor.right + menu.width + gap <= pane.width;
  const x = Math.max(gap, fits ? anchor.right : anchor.left - menu.width);
  const bottom = pane.height - gap - menu.height;
  const y = Math.max(gap, Math.min(anchor.top, bottom));
  return { x, y };
}
