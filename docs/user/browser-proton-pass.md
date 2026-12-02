# Proton Pass sign-in in the local Mac fork

Launch the fork with its own state directory from the checkout.

```sh
pnpm exec vp run dev:desktop --home-dir "$PWD/.t3/proton-pass-fork" --no-seed
```

The Mac that runs T3 needs an authenticated `pass-cli` session. To approve a login, create `.t3/proton-pass-fork/userdata/proton-pass-logins.json` in the checkout with the website's exact sign-in origin, a T3 browser profile ID, and the item reference from Proton Pass.

```json
[
  {
    "origin": "https://login.example.com",
    "profileId": "default",
    "item": "pass://SHARE_ID/ITEM_ID"
  }
]
```

Use `pass-cli vault list --output json` and `pass-cli item list --share-id SHARE_ID --filter-type login --filter-state active --output json` to find the IDs. The file contains references only. Edit or remove an entry to revoke approval.

Ask the agent to open the sign-in page in a fresh browser tab and use Proton Pass. T3 supports a single visible password input in a standard, same-origin POST form. After submission, the agent can navigate to the protected page to confirm the session or continue with a separate verification step. Sites that use custom sign-in scripts may need manual sign-in.

Approvals cover browser autofill. An agent with local shell access has the permissions of its execution environment. Proton Pass supports separate CLI sessions with access restricted to selected items.
