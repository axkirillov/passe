import type { Session } from "./line.ts";
import type { Restart } from "./rowmenu.ts";
import { rowItems } from "../plugins/row-actions/menus.ts";
import { switchGroups } from "../plugins/row-actions/index.ts";

const families = { Claude: ["opus", "fable"], GPT: ["astra", "sol"], Gemini: ["neon"] };
const lineSwitcher = (catalog: Parameters<typeof switchGroups>[0]) => switchGroups(catalog, { switchTo: { families } });

export function switcherRowItems(session: Session, pending?: Restart) {
  return rowItems(session, pending, lineSwitcher);
}
