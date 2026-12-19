// oxlint-disable effecttsgo/node-builtin-import -- Isolated filesystem fixtures for the native menu adapter.
import type { Extension, Session } from "electron";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({
  BrowserWindow: vi.fn(),
  dialog: {},
  Menu: {},
}));

import {
  extensionPopupUrl,
  installBrowserExtension,
  removeBrowserExtension,
  restoreBrowserExtensions,
} from "./BrowserExtensions.ts";

const createSession = (storagePath: string | null) => {
  const loaded = new Map<string, Extension>();
  const extensions = {
    loadExtension: vi.fn(async (path: string) => {
      const extension = {
        id: path,
        path,
        name: "Test extension",
        url: "chrome-extension://test/",
        version: "1",
        manifest: {},
      };
      loaded.set(path, extension);
      return extension;
    }),
    getAllExtensions: () => [...loaded.values()],
    removeExtension: vi.fn((id: string) => loaded.delete(id)),
  };
  return { session: { storagePath, extensions } as unknown as Session, extensions };
};

describe("Browser extensions", () => {
  it("restores only the chosen persistent profile and remembers removal", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yan-extensions-"));
    try {
      const directory = NodePath.join(root, "extension");
      await NodeFSP.mkdir(directory);
      const storage = NodePath.join(root, "profile-one");
      const first = createSession(storage);
      await installBrowserExtension(first.session, directory);
      await installBrowserExtension(first.session, directory);
      expect(first.extensions.loadExtension).toHaveBeenCalledTimes(1);

      const other = createSession(NodePath.join(root, "profile-two"));
      await restoreBrowserExtensions(other.session);
      expect(other.extensions.loadExtension).not.toHaveBeenCalled();

      const restarted = createSession(storage);
      await restoreBrowserExtensions(restarted.session);
      expect(restarted.extensions.loadExtension).toHaveBeenCalledWith(directory);
      await removeBrowserExtension(restarted.session, directory);
      expect(restarted.extensions.removeExtension).toHaveBeenCalledWith(directory);
      expect(
        JSON.parse(
          await NodeFSP.readFile(NodePath.join(storage, "t3code-browser-extensions.json"), "utf8"),
        ),
      ).toEqual([]);
      const final = createSession(storage);
      await restoreBrowserExtensions(final.session);
      expect(final.extensions.loadExtension).not.toHaveBeenCalled();
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });

  it("keeps a missing extension removable and continues restoring other extensions", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "yan-extensions-"));
    try {
      const first = createSession(root);
      const missing = NodePath.join(root, "missing");
      const available = NodePath.join(root, "available");
      await installBrowserExtension(first.session, missing);
      await installBrowserExtension(first.session, available);
      const restarted = createSession(root);
      restarted.extensions.loadExtension.mockRejectedValueOnce(new Error("Missing folder"));
      await restoreBrowserExtensions(restarted.session);
      expect(restarted.extensions.getAllExtensions().map((extension) => extension.path)).toEqual([
        available,
      ]);
      await removeBrowserExtension(restarted.session, missing);
      expect(
        JSON.parse(
          await NodeFSP.readFile(NodePath.join(root, "t3code-browser-extensions.json"), "utf8"),
        ),
      ).toEqual([available]);
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });

  it("does not load extensions into ephemeral sessions", async () => {
    const ephemeral = createSession(null);
    await expect(installBrowserExtension(ephemeral.session, "/fixture")).rejects.toThrow(
      "persistent profile",
    );
    await restoreBrowserExtensions(ephemeral.session);
    expect(ephemeral.extensions.loadExtension).not.toHaveBeenCalled();
  });

  it("allows a popup belonging to the installed extension only", () => {
    const base = { id: "test", url: "chrome-extension://test/" };
    const withPopup = (popup: string) =>
      ({
        ...base,
        manifest: { action: { default_popup: popup } },
      }) as Extension;
    expect(extensionPopupUrl(withPopup("popup.html"))).toBe("chrome-extension://test/popup.html");
    expect(extensionPopupUrl(withPopup("https://example.com"))).toBeUndefined();
    expect(extensionPopupUrl(withPopup("chrome-extension://other/popup.html"))).toBeUndefined();
  });
});
