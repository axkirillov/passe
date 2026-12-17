export const model = {
  id: "pi", label: "pi", effortFlag: "--thinking",
  efforts: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
  pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]*/[A-Za-z0-9][A-Za-z0-9._:-]*$",
  badge: [["#e48a7a", "M0 0h3v2H2V1H0Z"], ["#4f8eb3", "M0 1h1v1h1v1H1v1H0Z"], ["#eab65d", "M3 2h1v2H3Z"]] as const,
};
