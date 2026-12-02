import { describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_BROWSER_PROFILE_ID,
  EnvironmentId,
  INCOGNITO_BROWSER_PROFILE_ID,
  ProjectId,
} from "@t3tools/contracts";
import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";

const settings = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("~/hooks/useSettings", () => ({
  getClientSettings: () => settings.current,
  useClientSettings: () => undefined,
  ensureClientSettingsHydrated: vi.fn(async () => undefined),
}));

const { getBrowserDefaults } = await import("./browserDefaults");

const withDefaultProfile = (browserDefaultProfileId: string) => {
  settings.current = {
    browserDefaultViewport: { _tag: "fill" },
    browserDefaultZoomFactor: 1,
    browserDefaultAppearance: "system",
    browserAutoShowFloatingPreview: true,
    browserProfiles: [{ id: "work", name: "Work", kind: "persistent" }],
    browserDefaultProfileId,
  };
  return getBrowserDefaults();
};

describe("getBrowserDefaults profile resolution", () => {
  it("refuses incognito as the default", () => {
    expect(withDefaultProfile(INCOGNITO_BROWSER_PROFILE_ID).profileId).toBe(
      DEFAULT_BROWSER_PROFILE_ID,
    );
  });

  it("selects a persistent override only for its project and falls back to the device", () => {
    const projectId = ProjectId.make("app");
    const project = scopeProjectRef(EnvironmentId.make("local"), projectId);
    const remote = scopeProjectRef(EnvironmentId.make("remote"), projectId);
    withDefaultProfile("work");
    settings.current.browserProjectDefaultProfileIds = {
      [scopedProjectKey(project)]: DEFAULT_BROWSER_PROFILE_ID,
      [scopedProjectKey(remote)]: "removed",
    };
    expect(getBrowserDefaults(project).profileId).toBe(DEFAULT_BROWSER_PROFILE_ID);
    expect(getBrowserDefaults(remote).profileId).toBe("work");
    expect(getBrowserDefaults().profileId).toBe("work");
  });
});
