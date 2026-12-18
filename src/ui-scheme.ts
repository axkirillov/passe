import { isAbsolute, join, relative } from "node:path";

export const uiScheme = "passe-ui";

export function uiFile(url: string, root: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== `${uiScheme}:` || parsed.host !== "app") return undefined;
  const file = join(root, decodeURIComponent(parsed.pathname));
  const inside = relative(root, file);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) return undefined;
  return file;
}
