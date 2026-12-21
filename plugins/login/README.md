# Login requests

Install the plugin on the machine running Passe.

```sh
passe plugin install axkirillov/passe/plugins/login
```

Add named entries to `~/.passe/plugins/login/plugin.json`. The shipped file is empty. Plugin updates preserve it. For example, replace `work` with a configured AWS SSO profile.

```json
{
  "aws-work": {
    "label": "AWS SSO · work",
    "group": "work-sso",
    "check": ["aws", "sts", "get-caller-identity", "--profile", "work"],
    "expiredWhen": ["SSO session associated with this profile has expired", "Error loading SSO Token", "Token has expired and refresh failed"],
    "login": ["aws", "sso", "login", "--profile", "work"]
  },
  "gcloud": {
    "label": "Google Cloud CLI",
    "check": ["gcloud", "auth", "print-access-token", "--quiet"],
    "login": ["gcloud", "auth", "login", "--quiet"]
  }
}
```

The name `keys` is not a login: it holds the card's letters, which are pressed with ⌘. The button IDs are `login`, `cancel` and, on an expired request, `cancel` again for **Dismiss**. With no `keys`, the card's buttons have no letters.

```json
{ "keys": { "login": "l", "cancel": "y" } }
```

From a Passe session, list the configured names and request one.

```sh
passe login --list
passe login aws-work
```

A successful check returns immediately. Otherwise Passe shows the configured login and, when available, the requesting task or worktree. Choose **Log in** to check again, run the configured login if still needed and verify access. Complete any browser prompt. Choose **Cancel** to decline. If the request has changed or expired, **Dismiss** closes it without starting a login. Cancellation, interruption and failed verification return a nonzero exit status. Checks run on demand. No timer prompts while you are away.

Use lowercase letters, digits, dots, underscores or hyphens for names and groups, starting with a letter or digit. The optional label defaults to the name. Give profiles that share a sign-in the same `group`. Concurrent requests share one card and each distinct profile verifies its own access. Independent groups proceed separately.

Both commands are argument arrays with no shell expansion or terminal input. Use absolute executable paths if the CLI and window have different search paths. Run the CLI on the Passe host and make sure sessions use its credential store. Commands run in the home directory. Checks time out after 30 seconds and logins after 10 minutes.

By default any nonzero check exit requests login. Set `expiredWhen` to case-insensitive fragments of the provider's error messages to restrict prompts to recognized authentication failures. A missing executable, timeout or unmatched error stops the request. Standard output is discarded and diagnostics stay out of Relay, Activity and the queue.

Treat this file as trusted executable configuration. Checks can run without a click. Use read-only checks, keep secrets out of arguments and labels, and use the provider's credential store. The plugin accepts only configured names. The bundled skill is discovered by new Passe sessions.
