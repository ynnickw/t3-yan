# Proton Pass sign-in in T3 YaN

Sign in to the Proton Pass CLI on the Mac running YaN. Manage the connection in [Settings → Secrets](./secrets.md#connect-proton-pass-in-yan). Save a website in the Proton Pass login, then ask YaN to sign in to that site in its built-in browser.

YaN checks the exact website origin, including its scheme and port. If prompted, provide the item title from Proton Pass to pick your account. Passwords stay out of the tool response.

T3 supports a single visible password input in a standard form that submits to the same origin. A site may still require a verification code, passkey, or manual sign-in.
