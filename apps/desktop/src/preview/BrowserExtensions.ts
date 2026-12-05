// @effect-diagnostics nodeBuiltinImport:off -- Native menu callbacks run outside the Effect runtime.
import { BrowserWindow, dialog, Menu, type Extension, type Session } from "electron";
import { msg } from "gt-i18n";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";

import { m } from "../i18n/messages.ts";

const REGISTRY_FILE = "t3code-browser-extensions.json";
const busySessions = new WeakSet<Session>();
const extensionWindows = new WeakMap<Session, Map<string, BrowserWindow>>();

const registryPath = (session: Session) =>
  session.storagePath === null ? null : NodePath.join(session.storagePath, REGISTRY_FILE);

async function readRegistry(session: Session): Promise<string[]> {
  const file = registryPath(session);
  if (!file) return [];
  let data: unknown;
  try {
    data = JSON.parse(await NodeFSP.readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  if (
    !Array.isArray(data) ||
    !data.every((value) => typeof value === "string" && NodePath.isAbsolute(value))
  ) {
    throw new Error("Invalid browser extension registry");
  }
  return [...new Set<string>(data)];
}

async function writeRegistry(session: Session, paths: string[]): Promise<void> {
  const file = registryPath(session);
  if (!file || !session.storagePath) throw new Error("Extensions require a persistent profile");
  await NodeFSP.mkdir(session.storagePath, { recursive: true });
  const temporary = file + "." + NodeCrypto.randomUUID();
  try {
    await NodeFSP.writeFile(temporary, JSON.stringify(paths), { mode: 0o600 });
    await NodeFSP.rename(temporary, file);
  } finally {
    await NodeFSP.rm(temporary, { force: true });
  }
}

export async function restoreBrowserExtensions(session: Session): Promise<void> {
  if (!session.storagePath) return;
  const paths = await readRegistry(session);
  for (const path of paths) {
    try {
      await session.extensions.loadExtension(path);
    } catch {
      // A removed or incompatible extension must not prevent the profile from opening.
      // Its saved entry remains available for removal in the extensions menu.
    }
  }
}

export async function installBrowserExtension(session: Session, path: string): Promise<Extension> {
  if (!session.storagePath) throw new Error("Extensions require a persistent profile");
  const directory = NodePath.resolve(path);
  const paths = await readRegistry(session);
  const existing = session.extensions.getAllExtensions().find((item) => item.path === directory);
  if (existing && paths.includes(directory)) return existing;
  const extension = await session.extensions.loadExtension(directory);
  try {
    await writeRegistry(session, [...new Set([...paths, directory])]);
  } catch (error) {
    if (!existing) session.extensions.removeExtension(extension.id);
    throw error;
  }
  return extension;
}

export async function removeBrowserExtension(session: Session, path: string): Promise<void> {
  const paths = await readRegistry(session);
  const extension = session.extensions.getAllExtensions().find((item) => item.path === path);
  await writeRegistry(
    session,
    paths.filter((item) => item !== path),
  );
  if (extension) {
    extensionWindows.get(session)?.get(extension.id)?.close();
    session.extensions.removeExtension(extension.id);
  }
}

export function extensionPopupUrl(extension: Extension): string | undefined {
  const manifest = extension.manifest;
  const popup: unknown = manifest.action?.default_popup ?? manifest.browser_action?.default_popup;
  if (typeof popup !== "string" || !popup) return undefined;
  const url = URL.parse(popup, extension.url);
  return url?.protocol === "chrome-extension:" && url.hostname === extension.id
    ? url.href
    : undefined;
}

function openExtensionPopup(
  session: Session,
  extension: Extension,
  owner: BrowserWindow,
  url: string,
) {
  let windows = extensionWindows.get(session);
  if (!windows) {
    windows = new Map();
    extensionWindows.set(session, windows);
  }
  const existing = windows.get(extension.id);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return;
  }
  const popup = new BrowserWindow({
    parent: owner,
    title: extension.name,
    width: 440,
    height: 620,
    webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  windows.set(extension.id, popup);
  popup.on("closed", () => windows.delete(extension.id));
  popup.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const restrictNavigation = (event: Electron.Event, target: string) => {
    const targetUrl = URL.parse(target);
    if (targetUrl?.protocol !== "chrome-extension:" || targetUrl.hostname !== extension.id) {
      event.preventDefault();
    }
  };
  popup.webContents.on("will-navigate", restrictNavigation);
  popup.webContents.on("will-redirect", restrictNavigation);
  void popup.loadURL(url).catch(() => popup.close());
}

export async function showBrowserExtensions(session: Session, owner: BrowserWindow): Promise<void> {
  if (!session.storagePath || owner.isDestroyed() || busySessions.has(session)) return;
  const run = (work: () => Promise<void>) => {
    if (busySessions.has(session) || owner.isDestroyed()) return;
    busySessions.add(session);
    void work()
      .catch(() => {
        if (!owner.isDestroyed()) {
          return dialog.showMessageBox(owner, {
            type: "error",
            message: m(msg("Could not manage the browser extension.")),
            detail: m(msg("Check the extension folder and its compatibility with Electron.")),
          });
        }
      })
      .finally(() => busySessions.delete(session));
  };
  const paths = await readRegistry(session);
  if (owner.isDestroyed()) return;
  const loaded = session.extensions.getAllExtensions();
  const menu = Menu.buildFromTemplate([
    {
      label: m(msg("Load unpacked extension…")),
      click: () =>
        run(async () => {
          const selected = await dialog.showOpenDialog(owner, {
            title: m(msg("Choose an unpacked Chrome extension")),
            properties: ["openDirectory"],
          });
          const directory = selected.filePaths[0];
          if (selected.canceled || !directory || owner.isDestroyed()) return;
          const manifest: unknown = JSON.parse(
            await NodeFSP.readFile(NodePath.join(directory, "manifest.json"), "utf8"),
          );
          if (!manifest || typeof manifest !== "object" || !("manifest_version" in manifest)) {
            throw new Error("Invalid extension manifest");
          }
          const name =
            "name" in manifest && typeof manifest.name === "string"
              ? manifest.name
              : NodePath.basename(directory);
          const response = await dialog.showMessageBox(owner, {
            type: "warning",
            message: m(msg("Install extension {name}?", { name: name.slice(0, 120) })),
            detail: m(
              msg(
                "Only install extensions you trust. Extensions can access websites and data in this browser profile according to their permissions. Electron supports only some Chrome extension APIs. The selected folder will be loaded when this profile opens.",
              ),
            ),
            buttons: [m(msg("Install")), m(msg("Cancel"))],
            defaultId: 1,
            cancelId: 1,
          });
          if (response.response !== 0 || owner.isDestroyed()) return;
          await installBrowserExtension(session, directory);
          if (!owner.isDestroyed()) {
            await dialog.showMessageBox(owner, {
              type: "info",
              message: m(msg("Extension installed")),
              detail: m(
                msg("Reload open tabs in this profile to activate the extension on those pages."),
              ),
            });
          }
        }),
    },
    { type: "separator" },
    ...paths.map((path) => {
      const extension = loaded.find((item) => item.path === path);
      const popup = extension && extensionPopupUrl(extension);
      return {
        label: extension?.name ?? m(msg("{name} (unavailable)", { name: NodePath.basename(path) })),
        submenu: [
          ...(extension && popup
            ? [
                {
                  label: m(msg("Open extension")),
                  click: () => openExtensionPopup(session, extension, owner, popup),
                },
              ]
            : []),
          {
            label: m(msg("Remove extension")),
            click: () =>
              run(async () => {
                await removeBrowserExtension(session, path);
              }),
          },
        ],
      };
    }),
    ...(paths.length === 0 ? [{ label: m(msg("No extensions installed")), enabled: false }] : []),
  ]);
  menu.popup({ window: owner });
}
