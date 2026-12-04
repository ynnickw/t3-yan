# Secrets

Use a password manager to supply credentials to T3 Code. Agents can also request a one-off secret in a private card.

> Note: **Settings → Secrets** is in preview and may not appear in every build. In-thread secret request cards from agents work everywhere.

## Connect 1Password

Install and sign in to the [1Password CLI](https://developer.1password.com/docs/cli/) (`op`) on the **T3 Code server machine**. On headless or remote servers, use a [1Password service account](./secrets-1password-service-account.md) or [1Password Connect](./secrets-1password-connect.md) so `op` doesn't wait for desktop approval.

1. Open **Settings → Secrets → Add provider** (configured per environment).
2. Enter a name and the 1Password account shorthand, sign-in address (without `https://`), or ID from `op account list`.

## Connect Proton Pass in YaN

Install and sign in to Proton Pass CLI on the T3 YaN server machine. Open **Settings → Secrets → Add provider** and choose **Proton Pass** to use that session. YaN on macOS lists an existing signed-in session automatically after the update.

Use a reference like `pass://vault-id/item-id/password` to read the password field of an active login. The stable vault and item IDs come from Proton Pass. References can also select `username` or `email`. For agent browser sign-in, see [Proton Pass sign-in in T3 YaN](./browser-proton-pass.md).

## Use secret references

Credential fields in Settings (provider env vars, source control tokens, usage keys, device host tokens) include a source picker. Choose **Value** for a literal value, or select a password manager and paste a reference to the field.

- Click the check button to verify a reference immediately.
- T3 Code reads secrets on demand (e.g. when starting a provider). If 1Password is locked, unlock it on the server and click **Refresh** in **Settings → Providers**.
- Removing a secret provider clears fields referencing it in T3 Code and leaves its vault entries intact.

## When an agent asks for a secret

When an agent calls `request_secret`, T3 Code displays a private card in the thread (web, desktop, and mobile) instead of asking you to paste into chat.

- Enter a value (or pick a password manager reference if configured and permitted) and click **Save securely**, or **Decline**.
- Values never appear in conversation history. For T3 tools, the secret is passed directly without exposing it to the agent; for shell commands, the card tells you that the value is written to a private temporary file readable by the agent's commands for ~24 hours.
