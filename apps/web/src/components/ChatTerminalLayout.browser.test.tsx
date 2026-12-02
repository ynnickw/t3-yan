import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests, persistClientSettingsPatch } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("moves the same terminal drawer below both columns when full width is enabled", async () => {
  await page.viewport(1600, 900);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const thread = threadWithHistory("full-width-terminal", 1);
  using _environment = installFakeEnvironment([thread]);
  const settings = {
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  };
  __setClientSettingsForTests(settings);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  await page.getByRole("button", { name: "Toggle right panel", exact: true }).click();
  await page.getByRole("button", { name: /^Files/ }).click();
  await page.getByRole("button", { name: /^Toggle terminal drawer/ }).click();

  const drawerSelector = "[data-thread-terminal-drawer]";
  const panelSelector = '[data-preview-panel-mode="inline"]';
  await expect.element(page.getByRole("region", { name: "Terminal", exact: true })).toBeVisible();
  const drawer = document.querySelector<HTMLElement>(drawerSelector)!;
  const panel = document.querySelector<HTMLElement>(panelSelector)!;
  const expectChatWidth = () => {
    expect(drawer.getBoundingClientRect().right).toBeCloseTo(panel.getBoundingClientRect().left);
  };
  expectChatWidth();

  const changeLayout = (fullWidthTerminalDrawer: boolean) =>
    act(() => persistClientSettingsPatch({ fullWidthTerminalDrawer }, () => Promise.resolve()));
  await changeLayout(true);
  await vi.waitFor(() => {
    expect(drawer.getBoundingClientRect().right).toBeCloseTo(panel.getBoundingClientRect().right);
    expect(drawer.getBoundingClientRect().top).toBeCloseTo(panel.getBoundingClientRect().bottom);
  });
  expect(document.querySelector(drawerSelector)).toBe(drawer);
  expect(document.querySelector(panelSelector)).toBe(panel);

  await changeLayout(false);
  await vi.waitFor(expectChatWidth);
});
