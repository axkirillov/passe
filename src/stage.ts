type Box = { x: number; y: number; width: number; height: number };

export type Screen = { id: number; label: string; workArea: Box };

export function stage(displays: Screen[], primaryId: number): Screen | undefined {
  const others = displays.filter((d) => d.id !== primaryId);
  return others.reduce<Screen | undefined>((best, d) => {
    if (!best) return d;
    const room = area(d) - area(best);
    return room > 0 || (room === 0 && d.id < best.id) ? d : best;
  }, undefined);
}

function area(d: Screen): number {
  return d.workArea.width * d.workArea.height;
}
