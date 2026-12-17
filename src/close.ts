export type Press = {
  type: string;
  key: string;
  code?: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
};

export function closesLog(press: Press): boolean {
  if (press.type !== "keyDown") return false;
  if (!press.control || press.meta || press.alt) return false;
  return press.code === "KeyO" || press.key.toLowerCase() === "o";
}
