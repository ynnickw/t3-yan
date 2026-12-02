import { useGT } from "gt-react";
import { Rows2 } from "lucide-react";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import type {
  RightPanelPane,
  RightPanelSurface,
  ThreadRightPanelState,
} from "../../rightPanelStore";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

type ChatRightPanelProps = Omit<
  RightPanelTabsProps,
  "mode" | "inlineSize" | "maximized" | "onFocusPane"
> & {
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string;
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
 * layouts. Its width follows a resize drag every frame, so the width state
 * lives here rather than in ChatView.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const gt = useGT();
  const {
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
  const selectBrowserPane = useEffectEvent((event: PointerEvent) => {
    if (!(event.target instanceof HTMLElement) || event.target.tagName !== "WEBVIEW") return;
    const runtimeTabId = event.target.dataset.previewTab;
    if (!split || !runtimeTabId || !tabs.previewRuntimeTabId) return;
    const surface = tabs.surfaces.find(
      (entry) =>
        entry.kind === "preview" &&
        entry.resourceId &&
        tabs.previewRuntimeTabId?.(entry.resourceId) === runtimeTabId,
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
    onFocusPane: () => onFocusPane(pane),
    surfaces,
    activeSurfaceId: split?.[pane] ?? null,
    onMoveToOtherPane: (surface: RightPanelSurface) =>
      onMoveSurfaceToPane(surface, pane === "top" ? "bottom" : "top"),
    onMoveSurface: tabs.onMoveSurface
      ? (surfaceId: string, toIndex: number) => {
          const target = surfaces[toIndex];
          if (target) tabs.onMoveSurface?.(surfaceId, tabs.surfaces.indexOf(target));
        }
      : undefined,
  });
  const splitLabel = split ? gt("Unsplit right panel") : gt("Split right panel");
  const panel = (
    <RightPanelTabs
      {...tabs}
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
