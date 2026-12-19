import { useGT } from "gt-react";
import { Rows2 } from "lucide-react";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import type {
  RightPanelPane,
  RightPanelSurface,
  ThreadRightPanelState,
} from "../../rightPanelStore";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { previewRuntimeTabId } from "../../browser/previewRuntimeTabId";
import { useThreadPreviewState } from "../../previewStateStore";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

type ChatRightPanelProps = Omit<
  RightPanelTabsProps,
  | "mode"
  | "onFocusPane"
  | "inlineSize"
  | "maximized"
  | "previewSessions"
  | "desktopByTabId"
  | "previewRuntimeTabId"
  | "widthStorageKey"
> & {
  readonly threadRef: ScopedThreadRef;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string | undefined;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
  readonly split: ThreadRightPanelState["split"];
  readonly lowerContent: ReactNode;
  readonly onToggleSplit: () => void;
  readonly onFocusPane: (pane: RightPanelPane) => void;
  readonly onMoveSurfaceToPane: (surface: RightPanelSurface, pane: RightPanelPane) => void;
};

/**
 * The right panel, inline beside the chat column or as a sheet on narrow
 * layouts. Resize drag width and browser preview session state live here rather
 * than in ChatView so frequent updates stay localized to the panel.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const gt = useGT();
  const {
    ref,
    threadRef,
    sheet,
    workspaceLayoutElement,
    widthStorageKey,
    sheetAnimationDurationMs,
    onCloseSheet,
    maximized,
    layoutControls,
    split,
    lowerContent,
    onToggleSplit,
    onFocusPane,
    onMoveSurfaceToPane,
    ...tabs
  } = props;
  const inlineSize = usePreviewPanelInlineSize({
    container: workspaceLayoutElement,
    widthStorageKey,
  });
  const previewState = useThreadPreviewState(threadRef);
  const resolvePreviewRuntimeTabId = (tabId: string) =>
    previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId);
  const previewProps = {
    previewSessions: previewState.sessions,
    desktopByTabId: previewState.desktopByTabId,
    previewRuntimeTabId: resolvePreviewRuntimeTabId,
  };
  const selectBrowserPane = useEffectEvent((event: PointerEvent) => {
    if (!(event.target instanceof HTMLElement) || event.target.tagName !== "WEBVIEW") return;
    const runtimeTabId = event.target.dataset.previewTab;
    if (!split || !runtimeTabId) return;
    const surface = tabs.surfaces.find(
      (entry) =>
        entry.kind === "preview" &&
        entry.resourceId &&
        resolvePreviewRuntimeTabId(entry.resourceId) === runtimeTabId,
    );
    if (surface?.id === split.top) onFocusPane("top");
    else if (surface?.id === split.bottom) onFocusPane("bottom");
  });
  const splitOpen = tabs.open === true && split !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hosted Electron webviews relay pointer presses outside the pane DOM
  useEffect(() => {
    if (!splitOpen) return;
    document.addEventListener("pointerdown", selectBrowserPane, true);
    return () => document.removeEventListener("pointerdown", selectBrowserPane, true);
  }, [splitOpen]);
  const paneProps = (pane: RightPanelPane, surfaces: readonly RightPanelSurface[]) => ({
    pane,
    paneFocused: split?.focusedPane === pane,
    ref: split?.focusedPane === pane ? (ref ?? null) : null,
    onFocusPane: () => onFocusPane(pane),
    surfaces,
    activeSurfaceId: split?.[pane] ?? null,
    onMoveToOtherPane: (surface: RightPanelSurface) =>
      onMoveSurfaceToPane(surface, pane === "top" ? "bottom" : "top"),
  });
  const splitLabel = split ? gt`Unsplit right panel` : gt`Split right panel`;
  const panel = (
    <RightPanelTabs
      {...tabs}
      {...previewProps}
      ref={ref ?? null}
      {...(split
        ? paneProps(
            "top",
            tabs.surfaces.filter((surface) => !split.bottomSurfaceIds.includes(surface.id)),
          )
        : {})}
      mode={sheet ? "sheet" : "inline"}
      maximized={maximized}
      inlineSize={inlineSize}
      layoutControls={sheet ? layoutControls : undefined}
      paneControls={
        tabs.open ? (
          <SharedTooltipTrigger
            label={splitLabel}
            render={
              <Button
                aria-label={splitLabel}
                aria-pressed={split !== undefined}
                className="shrink-0 [-webkit-app-region:no-drag]"
                onClick={onToggleSplit}
                size="icon-xs"
                variant={split ? "ghost" : "ghost-muted"}
              >
                <Rows2 />
              </Button>
            }
          />
        ) : null
      }
      splitBelow={
        split ? (
          <RightPanelTabs
            {...tabs}
            {...previewProps}
            {...paneProps(
              "bottom",
              tabs.surfaces.filter((surface) => split.bottomSurfaceIds.includes(surface.id)),
            )}
            mode="embedded"
          >
            {lowerContent}
          </RightPanelTabs>
        ) : null
      }
    />
  );
  if (!sheet) return panel;
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={tabs.open === true}
      onClose={onCloseSheet}
    >
      {panel}
    </RightPanelSheet>
  );
}
