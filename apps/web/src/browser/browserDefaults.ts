import {
  DEFAULT_BROWSER_PROFILE_ID,
  findPersistentBrowserProfile,
  resolveBrowserProfiles,
  type BrowserProfile,
  type DesktopPreviewTabDefaults,
  type PreviewAppearancePreference,
  type PreviewViewportSetting,
  type PreviewZoomFactor,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { ClientSettings } from "@t3tools/contracts/settings";

import { useComposerDraftStore } from "~/composerDraftStore";
import {
  ensureClientSettingsHydrated,
  getClientSettings,
  useClientSettings,
} from "~/hooks/useSettings";
import { readThreadShell } from "~/state/entities";

import { resolveResponsiveBrowserViewportSize } from "./browserViewportLayout";

export interface BrowserDefaults {
  readonly viewport: PreviewViewportSetting;
  readonly zoomFactor: PreviewZoomFactor;
  readonly appearance: PreviewAppearancePreference;
  readonly autoShowFloatingPreview: boolean;
  readonly profiles: ReadonlyArray<BrowserProfile>;
  readonly profileId: string;
}

function toBrowserDefaults(settings: ClientSettings, project?: ScopedProjectRef): BrowserDefaults {
  const profiles = resolveBrowserProfiles(settings.browserProfiles);
  const projectProfileId = project
    ? settings.browserProjectDefaultProfileIds[scopedProjectKey(project)]
    : undefined;
  return {
    viewport: settings.browserDefaultViewport,
    zoomFactor: settings.browserDefaultZoomFactor,
    appearance: settings.browserDefaultAppearance,
    autoShowFloatingPreview: settings.browserAutoShowFloatingPreview,
    profiles,
    profileId:
      findPersistentBrowserProfile(profiles, projectProfileId)?.id ??
      findPersistentBrowserProfile(profiles, settings.browserDefaultProfileId)?.id ??
      DEFAULT_BROWSER_PROFILE_ID,
  };
}

export function getBrowserDefaults(project?: ScopedProjectRef): BrowserDefaults {
  return toBrowserDefaults(getClientSettings(), project);
}

/** New tabs retain their initial defaults, so wait for settings hydration. Read failures reject. */
export async function resolveBrowserDefaults(thread?: ScopedThreadRef): Promise<BrowserDefaults> {
  await ensureClientSettingsHydrated();
  const projectId = thread
    ? (readThreadShell(thread)?.projectId ??
      useComposerDraftStore.getState().getDraftThreadByRef(thread)?.projectId)
    : undefined;
  return getBrowserDefaults(
    thread && projectId ? scopeProjectRef(thread.environmentId, projectId) : undefined,
  );
}

export function useBrowserDefaults(): BrowserDefaults {
  return useClientSettings(toBrowserDefaults);
}

export function browserDefaultTabState(defaults: BrowserDefaults): DesktopPreviewTabDefaults {
  return { zoomFactor: defaults.zoomFactor, colorScheme: defaults.appearance };
}

const FALLBACK_RESPONSIVE_VIEWPORT_SIZE = { width: 1024, height: 768 } as const;

export function browserResponsiveViewportForToggle(input: {
  readonly defaults?: BrowserDefaults;
  readonly panelRect: { readonly width: number; readonly height: number } | null;
  readonly zoomFactor: number | undefined;
}): PreviewViewportSetting {
  const defaults = input.defaults ?? getBrowserDefaults();
  if (defaults.viewport._tag !== "fill") return defaults.viewport;
  const size = input.panelRect
    ? resolveResponsiveBrowserViewportSize(input.panelRect, input.zoomFactor)
    : FALLBACK_RESPONSIVE_VIEWPORT_SIZE;
  return { _tag: "freeform", ...size };
}
