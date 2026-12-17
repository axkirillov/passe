import { execFileSync } from "node:child_process";

const mark = "__passe_login_path__";

export function askShell(shell: string): string {
  return execFileSync(shell, ["-ilc", `printf '%s%s%s' ${mark} "$PATH" ${mark}`], {
    encoding: "utf8",
    timeout: 3_000,
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, TERM_PROGRAM: "passe" },
  });
}

export function loginPath(inherited = process.env.PATH ?? "", shell = process.env.SHELL || "/bin/zsh", ask = askShell): string {
  let said = "";
  try { said = ask(shell); } catch {}
  const parts = said.split(mark);
  const login = parts.length >= 3 ? parts[parts.length - 2] : "";
  return [...new Set([...login.split(":"), ...inherited.split(":")])].filter(Boolean).join(":");
}
