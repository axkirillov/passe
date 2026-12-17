import type { Session } from "./line.ts";
import { rowItems, type LineSwitcher, type Restart } from "./rowmenu.ts";

const { lineSwitcher }: { lineSwitcher: LineSwitcher } = await import(new URL("../fixtures/passe-plugins/line-switcher/index.ts", import.meta.url).href);

export function switcherRowItems(session: Session, pending?: Restart) {
  return rowItems(session, pending, lineSwitcher);
}
