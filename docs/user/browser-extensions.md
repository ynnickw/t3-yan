# Browser extensions and passkeys

In the desktop Browser panel, open the three-dot preview menu and choose **Extensions → Load unpacked extension…**. Select the directory with the extension's `manifest.json` and review the installation prompt. Reload any open pages to activate its content scripts.

Extensions are remembered for the selected browser profile and environment. Return to **Extensions** to open an extension's popup (when it provides one) or remove it. Keep the original extension directory available for future launches.

Electron supports a subset of Chrome's extension APIs. Extensions from the Chrome Web Store may require unpacking or may rely on APIs that the embedded browser cannot provide. Extensions are available in persistent desktop-rendered browser profiles. Incognito and remotely streamed browsers do not load locally installed extensions.

## Passkeys

The **Passkey sign-in** entry in the browser menu explains device support and offers to open the current page in the system browser. The system browser has its own sign-in session.

On macOS, access to passkeys stored in Apple Passwords or third-party system credential providers requires a signed build with Apple's browser passkey entitlement. Existing device security and confirmation prompts still apply.
