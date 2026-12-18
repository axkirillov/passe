import type { PanelMount } from "../../src/panel-api.ts";
import { createDoneList } from "./done-list.ts";
import css from "./panel.css";

export const mount: PanelMount = (element, api) => {
  api.style(css);
  api.hide(true);
  element.classList.add("done-panel");
  const done = createDoneList(element, () => new Date(), (id) => api.done.open(id), (id) => api.done.openLink(id), (shown) => api.count(shown));
  const stop = api.done.onItems((items) => {
    api.hide(items === null);
    done.update(items ?? []);
  });
  const midnightWatch = setInterval(done.newDay, 60_000);
  return () => {
    stop();
    clearInterval(midnightWatch);
  };
};
