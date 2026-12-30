export function nth(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
}

export function clock(at: number, now = new Date()): string {
  const then = new Date(at);
  const p = (n: number) => String(n).padStart(2, "0");
  const time = `${p(then.getHours())}:${p(then.getMinutes())}`;
  const today =
    then.getFullYear() === now.getFullYear() && then.getMonth() === now.getMonth() && then.getDate() === now.getDate();
  return today ? time : `${months[then.getMonth()]} ${then.getDate()} ${time}`;
}

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ago(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  return hours === 0 ? `${days}d` : `${days}d ${hours}h`;
}

export function tilde(path: string): string {
  return path.replace(/^\/Users\/[^/]+\//, "~/");
}

const families = ["fable", "opus", "sonnet", "haiku"];

export function rig(model?: string, effort?: string): string {
  return [family(model), grade(effort)].filter((word) => word).join(" ");
}

function family(model?: string): string {
  if (!model) return "";
  const name = families.find((word) => model.includes(word));
  return name ? capital(name) : model;
}

function grade(effort?: string): string {
  if (!effort) return "";
  return effort === "xhigh" ? "XHigh" : capital(effort);
}

function capital(word: string): string {
  return word[0]!.toUpperCase() + word.slice(1);
}

const initialisms = new Set([
  "ai", "api", "aws", "bff", "cd", "cdn", "ci", "cli", "cpu", "css", "csv", "db", "dns", "gpu", "html", "http", "id", "io", "js", "json",
  "llm", "mcp", "pdf", "php", "pr", "qa", "sdk", "sql", "ssh", "svg", "ts", "ui", "url", "ux", "vm", "xml", "yaml",
]);

export function titled(name: string, ticket?: string): string {
  if (name.toLowerCase() === ticket?.toLowerCase()) return ticket!;
  const named = ticket && name.toLowerCase().startsWith(`${ticket.toLowerCase()}-`) ? name.slice(ticket.length + 1) : name;
  const words = named
    .replace(/_+|-+/g, (gap, at: number) => /\d/.test(named[at - 1] ?? "") && /\d/.test(named[at + gap.length] ?? "") ? gap : " ")
    .trim();
  if (!words) return name;
  return capital(words.split(" ").map(word => initialisms.has(word.toLowerCase()) ? word.toUpperCase() : word).join(" "));
}
