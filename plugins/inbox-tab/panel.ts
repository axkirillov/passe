import type { PanelMount } from "../../src/panel-api.ts";
import { createInboxList } from "./inbox-list.ts";
import css from "./panel.css";

export const mount: PanelMount = (element, api) => {
  api.style(css);
  element.classList.add("inbox-panel");
  const inbox = createInboxList(element, Date.now, (id) => api.inbox.open(id), (id) => api.inbox.openTicket(id), () => api.inbox.refresh());
  return api.inbox.onItems((items) => {
    api.count(items.length);
    inbox(items);
  });
};
