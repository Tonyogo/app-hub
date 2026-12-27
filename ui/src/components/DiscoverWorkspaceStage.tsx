import React, {
  Suspense,
  lazy as reactLazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from '../i18n/LanguageContext';
import { createLazyWithRetry } from '../utils/chunkRecoveryHelper';
import type { EmbeddedAppPoolEntry } from '../utils/embeddedAppPool';
import {
  computePaneFlexBasis,
  resolveVisiblePanesForViewport,
  type DiscoverWorkspaceState,
} from '../utils/discoverWorkspaceHelper';
import { AppErrorBoundary } from './AppErrorBoundary';
import { DiscoverPaneFrame } from './DiscoverPaneFrame';

const lazy = createLazyWithRetry(reactLazy, React.createElement);

const PlaygroundView = lazy(() => import('./PlaygroundView'));
const AgentGroupChatView = lazy(() => import('./AgentGroupChatView'));
const EmbeddedWebView = lazy(() => import('./EmbeddedWebView'));

const ViewLoadingFallback: React.FC = () => (
  <div className="flex-1 flex flex-col items-center justify-center min-h-[200px] h-full text-[var(--text-muted)] gap-3">
    <div className="w-7 h-7 border-2 border-[var(--accent-soft-border)] border-t-[var(--accent-fill)] rounded-full animate-spin" />
  </div>
);

export interface BuiltinWorkbenchReloadKeys {
  playground: number;
  agentGroupChat: number;
}

export interface DiscoverWorkspaceStageProps {
  isVisible: boolean;
  isFullscreen: boolean;
  adminKey: string;
  presetModels: ReadonlyArray<string>;
  workspace: DiscoverWorkspaceState;
  mountedWorkbenches: { playground: boolean; agentGroupChat: boolean };
  builtinReloadKeys: BuiltinWorkbenchReloadKeys;
  embeddedPool: ReadonlyArray<EmbeddedAppPoolEntry>;
  onFocusPane: (paneId: string) => void;
  onReloadPane: (paneId: string) => void;
  onSoloPane: (paneId: string) => void;
  onClosePane: (paneId: string) => void;
  onReorderPanes: (fromIndex: number, toIndex: number) => void;
  onResizeAdjacentPanes: (dividerIndex: number, deltaPx: number, containerWidthPx: number) => void;
  onResetPaneWidths: () => void;
  onBackToHub: () => void;
  onMobileBack: () => void;
}

interface ReorderDragState {
  fromPaneId: string;
  fromIndex: number;
  targetIndex: number;
}

type DragMode = 'none' | 'resize' | 'reorder';

export const DiscoverWorkspaceStage: React.FC<DiscoverWorkspaceStageProps> = ({
  isVisible,
  isFullscreen,
  adminKey,
  presetModels,
  workspace,
  mountedWorkbenches,
  builtinReloadKeys,
  embeddedPool,
  onFocusPane,
  onReloadPane,
  onSoloPane,
  onClosePane,
  onReorderPanes,
  onResizeAdjacentPanes,
  onResetPaneWidths,
  onBackToHub,
  onMobileBack,
}) => {
  const { t } = useTranslation();
  const stageRef = useRef<HTMLElement | null>(null);
  const slotElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(min-width: 768px)').matches;
    }
    return window.innerWidth >= 768;
  });

  const [dragMode, setDragMode] = useState<DragMode>('none');
  const [reorderDrag, setReorderDrag] = useState<ReorderDragState | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(min-width: 768px)');
    setIsDesktop(mq.matches);
    const handleMediaChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleMediaChange);
      return () => mq.removeEventListener('change', handleMediaChange);
    }
    mq.addListener(handleMediaChange);
    return () => mq.removeListener(handleMediaChange);
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const projection = useMemo(
    () => resolveVisiblePanesForViewport(workspace, isDesktop),
    [workspace, isDesktop]
  );

  const isSplitMode = isDesktop && projection.panes.length >= 2;

  const visibleIndexById = useMemo(() => {
    const map = new Map<string, number>();
    projection.panes.forEach((pane, idx) => {
      map.set(pane.id, idx);
    });
    return map;
  }, [projection.panes]);

  const widthById = useMemo(() => {
    const map = new Map<string, number>();
    projection.panes.forEach((pane, idx) => {
      map.set(pane.id, projection.paneWidths[idx] ?? 100);
    });
    return map;
  }, [projection.panes, projection.paneWidths]);

  // Detect clicks inside cross-origin <iframe> elements in split mode via window blur
  useEffect(() => {
    if (!isVisible || !isSplitMode || typeof window === 'undefined') {
      return;
    }

    const handleWindowBlur = () => {
      const syncFocusFromActiveElement = () => {
        const activeEl = document.activeElement;
        const paneId = activeEl?.getAttribute?.('data-discover-pane-id');
        if (paneId && visibleIndexById.has(paneId)) {
          onFocusPane(paneId);
        }
      };

      syncFocusFromActiveElement();
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(syncFocusFromActiveElement);
      }
    };

    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [isVisible, isSplitMode, visibleIndexById, onFocusPane]);

  const registerSlotRef = useCallback(
    (paneId: string, isSlotVisible: boolean) => (el: HTMLDivElement | null) => {
      if (el) {
        slotElementsRef.current.set(paneId, el);
        el.inert = !isSlotVisible;
      } else {
        slotElementsRef.current.delete(paneId);
      }
    },
    []
  );

  const handleDividerPointerDown = useCallback(
    (dividerIndex: number, e: React.PointerEvent<HTMLDivElement>) => {
      if (!isSplitMode || e.button !== 0 || typeof window === 'undefined') {
        return;
      }
      e.preventDefault();
      e.stopPropagation();

      dragCleanupRef.current?.();

      let lastClientX = e.clientX;
      setDragMode('resize');

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const deltaPx = moveEvent.clientX - lastClientX;
        lastClientX = moveEvent.clientX;
        if (deltaPx === 0) return;
        const containerWidthPx =
          stageRef.current?.clientWidth ||
          (typeof window !== 'undefined' ? window.innerWidth : 1024);
        onResizeAdjacentPanes(dividerIndex, deltaPx, containerWidthPx);
      };

      const finishResize = () => {
        cleanup();
        setDragMode('none');
      };

      const handlePointerUp = () => finishResize();
      const handlePointerCancel = () => finishResize();
      const handleWindowBlur = () => finishResize();

      const cleanup = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerCancel);
        window.removeEventListener('blur', handleWindowBlur);
        dragCleanupRef.current = null;
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerCancel);
      window.addEventListener('blur', handleWindowBlur);
    },
    [isSplitMode, onResizeAdjacentPanes]
  );

  const handleHeaderPointerDown = useCallback(
    (paneId: string, e: React.PointerEvent<HTMLDivElement>) => {
      if (!isSplitMode || e.button !== 0 || typeof window === 'undefined') {
        return;
      }
      const fromIndex = visibleIndexById.get(paneId);
      if (fromIndex === undefined) {
        return;
      }

      dragCleanupRef.current?.();

      const startX = e.clientX;
      let hasActivated = false;
      let currentTargetIndex = fromIndex;

      const computeTargetIndex = (clientX: number): number => {
        const midpoints: number[] = projection.panes.map((pane) => {
          const el = slotElementsRef.current.get(pane.id);
          if (!el) return Number.NaN;
          const rect = el.getBoundingClientRect();
          return rect.left + rect.width / 2;
        });

        for (let i = 0; i < fromIndex; i += 1) {
          const mid = midpoints[i];
          if (Number.isFinite(mid) && clientX < mid) {
            return i;
          }
        }
        for (let i = projection.panes.length - 1; i > fromIndex; i -= 1) {
          const mid = midpoints[i];
          if (Number.isFinite(mid) && clientX > mid) {
            return i;
          }
        }
        return fromIndex;
      };

      const handlePointerMove = (moveEvent: PointerEvent) => {
        if (!hasActivated) {
          if (Math.abs(moveEvent.clientX - startX) < 6) {
            return;
          }
          hasActivated = true;
          setDragMode('reorder');
        }

        const nextTarget = computeTargetIndex(moveEvent.clientX);
        currentTargetIndex = nextTarget;
        setReorderDrag({
          fromPaneId: paneId,
          fromIndex,
          targetIndex: nextTarget,
        });
      };

      const finishReorder = (shouldCommit: boolean) => {
        cleanup();
        setDragMode('none');
        setReorderDrag(null);
        if (shouldCommit && hasActivated && currentTargetIndex !== fromIndex) {
          onReorderPanes(fromIndex, currentTargetIndex);
        }
      };

      const handlePointerUp = () => finishReorder(true);
      const handlePointerCancel = () => finishReorder(false);
      const handleWindowBlur = () => finishReorder(false);

      const cleanup = () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerCancel);
        window.removeEventListener('blur', handleWindowBlur);
        dragCleanupRef.current = null;
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerCancel);
      window.addEventListener('blur', handleWindowBlur);
    },
    [isSplitMode, visibleIndexById, projection.panes, onReorderPanes]
  );

  const getDropIndicatorSide = (paneIndex: number | undefined): 'left' | 'right' | null => {
    if (
      !reorderDrag ||
      paneIndex === undefined ||
      reorderDrag.targetIndex === reorderDrag.fromIndex ||
      paneIndex !== reorderDrag.targetIndex
    ) {
      return null;
    }
    return reorderDrag.targetIndex < reorderDrag.fromIndex ? 'left' : 'right';
  };

  const getSlotPresentation = (
    paneId: string
  ): {
    isSlotVisible: boolean;
    visibleIndex: number | undefined;
    style: React.CSSProperties | undefined;
    className: string;
    dropIndicatorSide: 'left' | 'right' | null;
  } => {
    const visibleIndex = visibleIndexById.get(paneId);
    const isSlotVisible = isVisible && visibleIndex !== undefined;
    if (!isSlotVisible || visibleIndex === undefined) {
      return {
        isSlotVisible: false,
        visibleIndex: undefined,
        style: undefined,
        className: 'hidden',
        dropIndicatorSide: null,
      };
    }

    const widthPct = widthById.get(paneId) ?? 100;
    const flexBasis = computePaneFlexBasis(widthPct, projection.panes.length);
    return {
      isSlotVisible: true,
      visibleIndex,
      style: {
        order: visibleIndex * 2,
        flexBasis,
      },
      className: 'relative z-10 flex flex-col min-h-0 min-w-0 h-full shrink-0 grow-0',
      dropIndicatorSide: getDropIndicatorSide(visibleIndex),
    };
  };

  const playgroundSlot = getSlotPresentation('playground');
  const agentGroupChatSlot = getSlotPresentation('agentGroupChat');

  return (
    <section
      ref={stageRef}
      data-testid="discover-workspace-stage"
      aria-hidden={!isVisible}
      className={
        isVisible
          ? `absolute inset-0 z-10 flex flex-row items-stretch overflow-hidden ${
              isFullscreen ? 'p-0' : 'p-0 md:p-6'
            }`
          : 'hidden'
      }
    >
      {/* Fixed DOM Order Slot 1: AI Playground */}
      {mountedWorkbenches.playground && (
        <div
          data-testid="builtin-keepalive-slot-playground"
          data-active={playgroundSlot.isSlotVisible ? 'true' : 'false'}
          aria-hidden={!playgroundSlot.isSlotVisible}
          hidden={!playgroundSlot.isSlotVisible}
          ref={registerSlotRef('playground', playgroundSlot.isSlotVisible)}
          style={playgroundSlot.style}
          className={playgroundSlot.className}
        >
          <DiscoverPaneFrame
            paneId="playground"
            kind="playground"
            title={t('discover.playgroundTitle', 'AI 对话工作台')}
            adminKey={adminKey}
            isSplitMode={isSplitMode}
            isFocused={projection.focusedPaneId === 'playground'}
            isFullscreen={isFullscreen}
            isDragging={dragMode === 'reorder' && reorderDrag?.fromPaneId === 'playground'}
            dropIndicatorSide={playgroundSlot.dropIndicatorSide}
            onFocus={onFocusPane}
            onReload={onReloadPane}
            onSolo={onSoloPane}
            onClose={onClosePane}
            onHeaderPointerDown={handleHeaderPointerDown}
          >
            <AppErrorBoundary resetKey={`playground:${builtinReloadKeys.playground}`}>
              <Suspense fallback={<ViewLoadingFallback />}>
                <PlaygroundView
                  key={builtinReloadKeys.playground}
                  adminKey={adminKey}
                  onMobileBack={onMobileBack}
                  presetModels={presetModels}
                  isFullscreen={isFullscreen}
                  isCompactPane={isSplitMode}
                />
              </Suspense>
            </AppErrorBoundary>
          </DiscoverPaneFrame>
        </div>
      )}

      {/* Fixed DOM Order Slot 2: Agent Group Chat */}
      {mountedWorkbenches.agentGroupChat && (
        <div
          data-testid="builtin-keepalive-slot-agentGroupChat"
          data-active={agentGroupChatSlot.isSlotVisible ? 'true' : 'false'}
          aria-hidden={!agentGroupChatSlot.isSlotVisible}
          hidden={!agentGroupChatSlot.isSlotVisible}
          ref={registerSlotRef('agentGroupChat', agentGroupChatSlot.isSlotVisible)}
          style={agentGroupChatSlot.style}
          className={agentGroupChatSlot.className}
        >
          <DiscoverPaneFrame
            paneId="agentGroupChat"
            kind="agentGroupChat"
            title={t('discover.agentGroupChatTitle', 'Agent 圆桌')}
            adminKey={adminKey}
            isSplitMode={isSplitMode}
            isFocused={projection.focusedPaneId === 'agentGroupChat'}
            isFullscreen={isFullscreen}
            isDragging={dragMode === 'reorder' && reorderDrag?.fromPaneId === 'agentGroupChat'}
            dropIndicatorSide={agentGroupChatSlot.dropIndicatorSide}
            onFocus={onFocusPane}
            onReload={onReloadPane}
            onSolo={onSoloPane}
            onClose={onClosePane}
            onHeaderPointerDown={handleHeaderPointerDown}
          >
            <AppErrorBoundary resetKey={`agentGroupChat:${builtinReloadKeys.agentGroupChat}`}>
              <Suspense fallback={<ViewLoadingFallback />}>
                <AgentGroupChatView
                  key={builtinReloadKeys.agentGroupChat}
                  adminKey={adminKey}
                  onMobileBack={onMobileBack}
                  presetModels={presetModels}
                  isCompactPane={isSplitMode}
                />
              </Suspense>
            </AppErrorBoundary>
          </DiscoverPaneFrame>
        </div>
      )}

      {/* Fixed DOM Order Slots: TTL-Managed External Embedded Apps */}
      {embeddedPool.map((entry) => {
        const slot = getSlotPresentation(entry.app.id);
        const isSlotVisible = slot.isSlotVisible;
        return (
          <div
            key={`${entry.app.id}_${entry.reloadKey}`}
            data-testid={`embedded-keepalive-slot-${entry.app.id}`}
            data-active={isSlotVisible ? 'true' : 'false'}
            aria-hidden={!isSlotVisible}
            hidden={!isSlotVisible}
            ref={registerSlotRef(entry.app.id, isSlotVisible)}
            style={slot.style}
            className={slot.className}
          >
            <DiscoverPaneFrame
              paneId={entry.app.id}
              kind="embedded"
              title={entry.app.name}
              customApp={entry.app}
              adminKey={adminKey}
              isSplitMode={isSplitMode}
              isFocused={projection.focusedPaneId === entry.app.id}
              isFullscreen={isFullscreen}
              isDragging={dragMode === 'reorder' && reorderDrag?.fromPaneId === entry.app.id}
              dropIndicatorSide={slot.dropIndicatorSide}
              onFocus={onFocusPane}
              onReload={onReloadPane}
              onSolo={onSoloPane}
              onClose={onClosePane}
              onHeaderPointerDown={handleHeaderPointerDown}
            >
              <AppErrorBoundary resetKey={`embedded:${entry.app.id}:${entry.reloadKey}`}>
                <Suspense fallback={<ViewLoadingFallback />}>
                  <EmbeddedWebView
                    app={entry.app}
                    reloadKey={entry.reloadKey}
                    isActive={isSlotVisible}
                    isFullscreen={isFullscreen}
                    isSplitPane={isSplitMode}
                    paneId={entry.app.id}
                    adminKey={adminKey}
                    onBack={onBackToHub}
                  />
                </Suspense>
              </AppErrorBoundary>
            </DiscoverPaneFrame>
          </div>
        );
      })}

      {/* Interleaved CSS-ordered Resize Dividers */}
      {isSplitMode &&
        projection.panes.slice(0, -1).map((_, dividerIndex) => (
          <div
            key={`discover-split-divider-${dividerIndex}`}
            data-testid={`discover-split-divider-${dividerIndex}`}
            role="separator"
            aria-orientation="vertical"
            title={t('discover.dragToResize', '拖拽调整列宽（双击恢复均分）')}
            onPointerDown={(e) => handleDividerPointerDown(dividerIndex, e)}
            onDoubleClick={() => onResetPaneWidths()}
            style={{ order: dividerIndex * 2 + 1 }}
            className="group relative w-2 shrink-0 cursor-col-resize flex items-center justify-center select-none touch-none"
          >
            <div
              className={`h-10 w-[2px] rounded-full transition-all ${
                dragMode === 'resize'
                  ? 'bg-[var(--accent-fill)] h-16'
                  : 'bg-[var(--border-subtle)] group-hover:bg-[var(--accent-fill)] group-hover:h-16'
              }`}
            />
          </div>
        ))}

      {/* Drag Shield Overlay (prevents cross-origin iframes from swallowing pointer events) */}
      {dragMode !== 'none' && (
        <div
          data-testid="discover-drag-shield"
          className={`absolute inset-0 z-30 ${
            dragMode === 'resize' ? 'cursor-col-resize' : 'cursor-grabbing'
          }`}
        />
      )}
    </section>
  );
};

export default DiscoverWorkspaceStage;
