---
name: passe-login
description: Request interactive user sign-in through the Passe login card when credentials expire during a Passe session. Use only in Passe sessions for AWS SSO, database or Kubernetes auth, Google Cloud, ADC, GitHub CLI, or other configured logins.
---

# Requesting a login in Passe

Use `passe login` **only inside Passe sessions**. In non-Passe sessions, follow the service skill's own login instructions (such as the `aws` skill for AWS SSO).

## Steps

1. Confirm that credentials actually expired and identify the exact service, account, profile, and credential store used by the failing command. A permission error, network error, or exit code alone does not prove expiry.
2. List configured login entries:

```sh
passe login --list
```

3. Select the exact matching entry:
   - For AWS, resolve the specific profile even when multiple profiles share SSO.
   - For Google Cloud, distinguish `gcloud` CLI login from Application Default Credentials.
   - Verify the failing command uses the same credential store as the Passe host.
4. Run `passe login <name>` in the foreground and wait for it to finish. It checks access first and deduplicates simultaneous requests onto one card. Do not send a separate Relay message or run the provider's login command yourself.
5. Handle the exit status:
   - **Exit 0:** retry the original command once if authorized. Completing login does not grant new permissions.
   - **Cancelled, failed, or missing entry:** stop requesting login and report the blocker through the normal channel.

## Rules

- Never paste tokens, verification codes, or authentication URLs.
- Do not modify login configuration unless explicitly asked by the user.
