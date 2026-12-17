const OUTSIDE_QUOTES = new Set([";", "&", "|", "<", ">", "(", ")", "`", "$", "\\", "\n", "\r"]);
const INSIDE_DOUBLE_QUOTES = new Set(["`", "$", "\\"]);

export function runsOnly(command, allowed) {
  const text = command.trim();
  if (!allowed.some((prefix) => text === prefix || text.startsWith(prefix + " "))) return false;
  let quote;
  for (const char of text) {
    if (quote === "'") {
      if (char === "'") quote = undefined;
    } else if (quote === '"') {
      if (char === '"') quote = undefined;
      else if (INSIDE_DOUBLE_QUOTES.has(char)) return false;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (OUTSIDE_QUOTES.has(char)) {
      return false;
    }
  }
  return quote === undefined;
}

export function allowedFromEnv(value) {
  try {
    const parsed = JSON.parse(value ?? "");
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string" && item.trim()) ? parsed : [];
  } catch {
    return [];
  }
}
