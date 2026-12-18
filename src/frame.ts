export type Rect = { x: number; y: number; width: number; height: number };
export type PaneSide = "left" | "right";
export type PaneSettings = { side: PaneSide; order: number; width: number; shown: boolean };
export type FramePane = PaneSettings & { name: string };
export type Arranged = { panes: Map<string, Rect>; document: Rect };

export const documentMinimumWidth = 400;

export function paneSettingsOf(value: unknown): PaneSettings | string {
  if (value === undefined) return "plugin.json needs a pane entry with side, order and width.";
  if (!value || typeof value !== "object" || Array.isArray(value)) return "plugin.json's pane must be an object.";
  const { side, order, width, shown } = value as Record<string, unknown>;
  if (side !== "left" && side !== "right") return "pane.side must be left or right.";
  if (typeof order !== "number" || !Number.isFinite(order)) return "pane.order must be a number.";
  if (typeof width !== "number" || !Number.isInteger(width) || width < 0) return "pane.width must be a whole number of pixels, 0 or more.";
  if (shown !== undefined && typeof shown !== "boolean") return "pane.shown must be true or false.";
  return { side, order, width, shown: shown ?? true };
}

function takes(pane: FramePane): number {
  return pane.shown ? pane.width : 0;
}

function edgeFirst(panes: readonly FramePane[], side: PaneSide): FramePane[] {
  return panes
    .filter((pane) => pane.side === side)
    .sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function arrange(panes: readonly FramePane[], size: { width: number; height: number }): Arranged {
  const placed = new Map<string, Rect>();
  const { width, height } = size;
  let left = 0;
  for (const pane of edgeFirst(panes, "left")) {
    const w = takes(pane);
    placed.set(pane.name, { x: left, y: 0, width: w, height });
    left += w;
  }
  let right = width;
  for (const pane of edgeFirst(panes, "right")) {
    const w = takes(pane);
    right -= w;
    placed.set(pane.name, { x: right, y: 0, width: w, height });
  }
  return { panes: placed, document: { x: left, y: 0, width: Math.max(0, right - left), height } };
}

export function minimumWidth(panes: readonly FramePane[], documentWidth = documentMinimumWidth): number {
  return panes.reduce((sum, pane) => sum + takes(pane), documentWidth);
}
