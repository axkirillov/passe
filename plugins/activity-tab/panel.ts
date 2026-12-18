import type { PanelMount } from "../../src/panel-api.ts";
import { createActivity } from "./activity.ts";
import css from "./panel.css";

export const mount: PanelMount = (element, api) => {
  api.style(css);
  element.classList.add("activity-panel");
  const activity = createActivity(element, Date.now, (items) =>
    api.activity.act(items.map((item) => ({
      title: item.title, detail: item.detail ?? "", where: "Activity", item: item.id,
      ...(item.target ? { target: item.target } : {}),
      ...(item.error ? { error: item.error } : {}),
    }))),
    (item, secondary) => api.activity.take(item.id, secondary, item.actionRecord),
    { tabbed: true, onCount: (live) => api.count(live), onDismiss: (item) => api.activity.dismiss(item.id), go: (pane) => api.focus(pane) });
  const offerAction = () => void api.activity.errorAction().then((action) => activity.offerAction(action?.label));
  offerAction();
  const stopUpdates = api.activity.onUpdate((update) => {
    activity.update(update);
    if (update.state === "attention") offerAction();
  });
  const stopSay = api.activity.onSay(activity.say);
  return () => {
    stopUpdates();
    stopSay();
    activity.dispose();
  };
};
