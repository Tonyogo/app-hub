export interface FullscreenElementLike {
  requestFullscreen?: () => Promise<void> | void;
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export interface FullscreenDocumentLike {
  fullscreenElement?: Element | object | null;
  webkitFullscreenElement?: Element | object | null;
  documentElement?: FullscreenElementLike | null;
  exitFullscreen?: () => Promise<void> | void;
  webkitExitFullscreen?: () => Promise<void> | void;
}

export interface MainWorkspaceClassInput {
  isAppFullscreen: boolean;
  isWorkbenchTab: boolean;
  isMobileDetailActive: boolean;
  isEdgeToEdge?: boolean;
}

function resolveTargetDocument(doc?: FullscreenDocumentLike | null): FullscreenDocumentLike | null {
  if (doc !== undefined) {
    return doc;
  }
  const globalScope = globalThis as unknown as { document?: FullscreenDocumentLike };
  return globalScope.document ?? null;
}

export function isNativeFullscreenActive(doc?: FullscreenDocumentLike | null): boolean {
  const targetDoc = resolveTargetDocument(doc);
  return Boolean(targetDoc?.fullscreenElement || targetDoc?.webkitFullscreenElement);
}

export async function enterNativeFullscreen(doc?: FullscreenDocumentLike | null): Promise<boolean> {
  const targetDoc = resolveTargetDocument(doc);
  const rootEl = targetDoc?.documentElement;
  if (!rootEl) {
    return false;
  }

  try {
    if (typeof rootEl.requestFullscreen === 'function') {
      await rootEl.requestFullscreen();
      return true;
    }
    if (typeof rootEl.webkitRequestFullscreen === 'function') {
      await rootEl.webkitRequestFullscreen();
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

export async function exitNativeFullscreen(doc?: FullscreenDocumentLike | null): Promise<boolean> {
  const targetDoc = resolveTargetDocument(doc);
  if (!isNativeFullscreenActive(targetDoc)) {
    return false;
  }

  try {
    if (typeof targetDoc?.exitFullscreen === 'function') {
      await targetDoc.exitFullscreen();
      return true;
    }
    if (typeof targetDoc?.webkitExitFullscreen === 'function') {
      await targetDoc.webkitExitFullscreen();
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

export function resolveMainWorkspaceClass(input: MainWorkspaceClassInput): string {
  const { isAppFullscreen, isWorkbenchTab, isMobileDetailActive, isEdgeToEdge } = input;
  if (isAppFullscreen) {
    return isWorkbenchTab
      ? 'p-0 flex flex-col h-full overflow-hidden'
      : 'p-3 sm:p-4 overflow-y-auto overscroll-contain';
  }
  if (isEdgeToEdge) {
    return 'p-0 flex flex-col h-full overflow-hidden';
  }
  if (isMobileDetailActive) {
    return 'p-0 md:p-6 flex flex-col h-full overflow-hidden';
  }
  if (isWorkbenchTab) {
    return 'p-2 sm:p-4 md:p-6 flex flex-col h-full overflow-hidden';
  }
  return 'p-2.5 sm:p-4 md:p-6 overflow-y-auto overscroll-contain';
}
