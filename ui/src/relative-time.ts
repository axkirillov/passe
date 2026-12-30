import { ago } from "./say.ts";

const exact = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long" });

export function relativeTime(at: number, now: number) {
  const element = document.createElement("time");
  element.className = "age";
  element.tabIndex = 0;
  element.title = "";
  element.dateTime = new Date(at).toISOString();
  element.setAttribute("aria-label", exact.format(at));
  function update(clock: number) {
    const age = ago(clock - at);
    if (element.textContent !== age) element.textContent = age;
  }
  update(now);
  return { element, update };
}
