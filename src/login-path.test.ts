import { loginPath } from "./login-path.ts";

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const said = (path: string, noise = "") => () => `${noise}__passe_login_path__${path}__passe_login_path__`;

check("the login shell's PATH comes first, launchd's after",
  loginPath("/usr/bin:/bin", "/bin/zsh", said("/nix/var/nix/profiles/default/bin:/usr/bin")),
  "/nix/var/nix/profiles/default/bin:/usr/bin:/bin");
check("whatever .zshrc prints before it is ignored",
  loginPath("/usr/bin", "/bin/zsh", said("/opt/homebrew/bin", "welcome back\n")),
  "/opt/homebrew/bin:/usr/bin");
check("a shell that fails leaves the inherited PATH",
  loginPath("/usr/bin:/bin", "/bin/zsh", () => { throw new Error("timed out"); }),
  "/usr/bin:/bin");
check("a shell that never prints the PATH leaves the inherited PATH",
  loginPath("/usr/bin:/bin", "/bin/zsh", () => "open terminal failed: not a terminal"),
  "/usr/bin:/bin");
check("the real login shell has a PATH", loginPath("").length > 0, true);

if (fails) process.exit(1);
