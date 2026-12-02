import { createMemoryHistory } from "@tanstack/react-router";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { PreviewTabId, WS_METHODS, type PreviewOpenInput } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("keeps chat full height beside independent browser and terminal panes", async () => {
  await page.viewport(1600, 900);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const thread = threadWithHistory("split-workspace", 1);
  using _environment = installFakeEnvironment([thread], { serverBrowser: true });
  const openPreview = vi.fn((input: PreviewOpenInput) =>
    Effect.succeed({
      threadId: input.threadId,
      tabId: PreviewTabId.make("tab_split"),
      runtime: "server",
      navStatus: { _tag: "Idle" },
      canGoBack: false,
      canGoForward: false,
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  using _previewOpen = answerRpc(WS_METHODS.previewOpen, openPreview);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    browserProfiles: [{ id: "work", name: "Work", kind: "persistent" }],
    browserProjectDefaultProfileIds: {
      [scopedProjectKey(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID))]: "work",
    },
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await page.getByRole("button", { name: "Toggle right panel", exact: true }).click();
  await page.getByRole("button", { name: /^Browser/ }).click();
  await expect.element(page.getByText("No preview yet")).toBeVisible();
  expect(openPreview).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ profileId: "work" }),
  );
  const browser = document.querySelector("[data-preview-view]");
  expect(browser).toBeInstanceOf(HTMLElement);

  await page.getByRole("button", { name: "Split right panel", exact: true }).click();
  const upper = page.getByRole("region", { name: "Upper workspace pane" });
  const lower = page.getByRole("region", { name: "Lower workspace pane" });
  const divider = page.getByRole("separator", { name: "Resize workspace panes" });
  await lower.getByRole("button", { name: /^Terminal/ }).click();
  await expect.element(lower.getByRole("button", { name: /^New Terminal/ })).toBeVisible();
  await expect.element(upper.getByText("No preview yet")).toBeVisible();
  expect(upper.element().querySelector("[data-preview-view]")).toBe(browser);
  const chat = document.querySelector("[data-chat-column]")!;
  expect(chat.getBoundingClientRect().top).toBeCloseTo(upper.element().getBoundingClientRect().top);
  expect(chat.getBoundingClientRect().bottom).toBeCloseTo(
    lower.element().getBoundingClientRect().bottom,
  );
  expect(chat.getBoundingClientRect().right).toBeLessThanOrEqual(
    upper.element().getBoundingClientRect().left,
  );
  expect(upper.element().getBoundingClientRect().bottom).toBeLessThan(
    lower.element().getBoundingClientRect().top,
  );

  divider.element().focus();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(divider).toHaveAttribute("aria-valuenow", "55");
  await lower.getByRole("button", { name: "Add panel surface" }).click();
  await page.getByRole("menuitem", { name: /^Files/ }).click();
  await expect.element(lower.getByText("Files", { exact: true })).toBeVisible();
  expect(upper.element().querySelector("[data-preview-view]")).toBe(browser);

  await page.getByRole("button", { name: "Unsplit right panel", exact: true }).click();
  await expect.element(divider).not.toBeInTheDocument();
  await expect.element(page.getByText("No preview yet")).toBeVisible();
});
