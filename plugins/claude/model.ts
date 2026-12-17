export const model = {
  id: "claude", label: "Claude", effortFlag: "--effort",
  efforts: ["low", "medium", "high", "xhigh", "max"],
  pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]*$",
  maker: "claude", chrome: true, explicitDefault: true,
  aliases: { "claude-opus-5-5": "opus" },
};
