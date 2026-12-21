import type { Session } from "./line.ts";
import { rowItems, type Restart } from "./rowmenu.ts";
import { switchGroups } from "../plugins/line/index.ts";

const families = { Claude: ["opus", "fable"], GPT: ["astra", "sol"], Gemini: ["neon"] };
const lineSwitcher = (catalog: Parameters<typeof switchGroups>[0]) => switchGroups(catalog, { switchTo: { families } });

export function switcherRowItems(session: Session, pending?: Restart) {
  return rowItems(session, pending, lineSwitcher);
}
