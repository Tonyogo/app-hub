import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { CustomWebAppItem } from '../types/customWebApps';
import { useTheme, type ResolvedTheme } from '../theme/ThemeContext';
import {
  buildEmbeddedThemeUrl,
  createEmbeddedThemeMessage,
  createEmbeddedAuthMessage,
  resolveEmbeddedTargetOrigin,
  isEmbeddedAuthRequest,
  isEmbeddedThemeRequest,
  isEmbeddedThemeApplied,
} from '../theme/themeHelpers';
import { releaseEmbeddedIframeFocus } from '../utils/embeddedAppPool';

export interface EmbeddedWebViewProps {
  app: CustomWebAppItem;
  reloadKey?: number;
  isActive?: boolean;
  isFullscreen?: boolean;
  isSplitPane?: boolean;
  paneId?: string;
  adminKey?: string;
  onBack?: () => void;
  onEditApp?: (app: CustomWebAppItem) => void;
}

const IFRAME_THEME_ACK_TIMEOUT_MS = 85;

export const EmbeddedWebView: React.FC<EmbeddedWebViewProps> = ({
  app,
  reloadKey = 0,
  isActive = true,
  isFullscreen = false,
  isSplitPane = false,
  paneId,
  adminKey,
}) => {
  const { t } = useTranslation();
  const { resolvedTheme, registerThemeSyncHook } = useTheme();
  const [isLoading, setIsLoading] = useState(true);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const pendingThemeAckRef = useRef<{
    expectedTheme: ResolvedTheme;
    resolve: () => void;
    timerId: number;
  } | null>(null);

  useEffect(() => {
    setIsLoading(true);
  }, [reloadKey, app.url]);

  // Compute initial URL with theme query parameters and SSO hash credential on first load or reloadKey/url/gateway changes
  const initialThemedUrl = useMemo(() => {
    return buildEmbeddedThemeUrl(app.url, resolvedTheme, undefined, {
      adminKey,
      useGateway: app.useGateway,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, app.url, app.useGateway]);

  const targetOrigin = useMemo(() => resolveEmbeddedTargetOrigin(app.url), [app.url]);

  const postThemeToIframe = useCallback((nextTheme: ResolvedTheme) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return false;
    try {
      const themeMessage = createEmbeddedThemeMessage(nextTheme);
      // Theme state carries no secrets; wildcard target prevents silent drops on HTTP->HTTPS or host redirects
      win.postMessage(themeMessage, '*');
      return true;
    } catch {
      return false;
    }
  }, []);

  const postAuthToIframe = useCallback(
    (nextTheme: ResolvedTheme) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || !app.useGateway || !adminKey?.trim() || !targetOrigin) return;
      try {
        const authMessage = createEmbeddedAuthMessage(nextTheme, adminKey.trim());
        win.postMessage(authMessage, targetOrigin);
      } catch {
        // Ignore cross-origin postMessage errors
      }
    },
    [adminKey, app.useGateway, targetOrigin]
  );

  const syncIframeState = useCallback(
    (nextTheme: ResolvedTheme = resolvedTheme) => {
      postThemeToIframe(nextTheme);
      postAuthToIframe(nextTheme);
    },
    [postThemeToIframe, postAuthToIframe, resolvedTheme]
  );

  const resolvePendingAck = useCallback(() => {
    const pending = pendingThemeAckRef.current;
    if (!pending) return;
    pendingThemeAckRef.current = null;
    if (typeof window !== 'undefined') {
      window.clearTimeout(pending.timerId);
    }
    pending.resolve();
  }, []);

  // Coordinate with App Hub View Transitions only when this embedded view is currently visible
  useEffect(() => {
    if (!isActive) {
      resolvePendingAck();
      return;
    }
    return registerThemeSyncHook((nextTheme) => {
      resolvePendingAck();
      const sent = postThemeToIframe(nextTheme);
      postAuthToIframe(nextTheme);
      if (!sent || typeof window === 'undefined') {
        return;
      }
      return new Promise<void>((resolve) => {
        const timerId = window.setTimeout(() => {
          if (pendingThemeAckRef.current?.timerId === timerId) {
            pendingThemeAckRef.current = null;
          }
          resolve();
        }, IFRAME_THEME_ACK_TIMEOUT_MS);
        pendingThemeAckRef.current = {
          expectedTheme: nextTheme,
          resolve,
          timerId,
        };
      });
    });
  }, [isActive, registerThemeSyncHook, resolvePendingAck, postThemeToIframe, postAuthToIframe]);

  // Cleanup any pending ack timer on unmount
  useEffect(() => {
    return () => {
      resolvePendingAck();
    };
  }, [resolvePendingAck]);

  // Synchronize theme and credentials only while active; release focus when moving to background
  useEffect(() => {
    if (!isActive) {
      releaseEmbeddedIframeFocus(iframeRef.current);
      return;
    }
    syncIframeState(resolvedTheme);
  }, [syncIframeState, resolvedTheme, isActive]);

  const handleIframeLoad = () => {
    setIsLoading(false);
    if (isActive) {
      syncIframeState(resolvedTheme);
    }
  };

  // Listen for handshake and theme-ack messages from embedded iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframeWin = iframeRef.current?.contentWindow;
      if (!iframeWin || event.source !== iframeWin) return;

      const pending = pendingThemeAckRef.current;
      if (pending && isEmbeddedThemeApplied(event.data, pending.expectedTheme)) {
        resolvePendingAck();
        return;
      }

      if (isEmbeddedThemeRequest(event.data)) {
        postThemeToIframe(resolvedTheme);
        return;
      }

      if (isEmbeddedAuthRequest(event.data)) {
        postThemeToIframe(resolvedTheme);
        if (app.useGateway && targetOrigin && event.origin === targetOrigin) {
          postAuthToIframe(resolvedTheme);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [
    app.useGateway,
    targetOrigin,
    resolvedTheme,
    resolvePendingAck,
    postThemeToIframe,
    postAuthToIframe,
  ]);

  return (
    <div className="w-full flex-1 flex flex-col min-h-0 animate-fadeIn h-full">
      {/* Iframe Viewport Container */}
      <div
        className={`relative w-full flex-1 min-h-0 overflow-hidden bg-[var(--bg-canvas)] h-full ${
          isFullscreen || isSplitPane
            ? 'border-0 rounded-none'
            : 'border-0 rounded-none md:border md:border-[var(--border-subtle)] md:rounded-2xl md:shadow-sm'
        }`}
        style={{
          height: '100%',
        }}
      >
        {/* Loading Overlay */}
        {isLoading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center ui-frosted-surface backdrop-blur-sm space-y-3 animate-fadeIn">
            <Loader2 className="w-8 h-8 text-[var(--accent-text)] animate-spin" />
            <div className="text-xs text-[var(--text-secondary)] font-medium">
              {t('discover.loadingApp', '正在加载应用...')}
            </div>
          </div>
        )}

        {/* Embedded Iframe */}
        <iframe
          ref={iframeRef}
          key={reloadKey}
          data-testid="embedded-iframe"
          data-discover-pane-id={paneId ?? app.id}
          src={initialThemedUrl}
          title={app.name}
          tabIndex={isActive ? undefined : -1}
          aria-hidden={!isActive}
          onLoad={handleIframeLoad}
          className="w-full h-full border-0 bg-[var(--bg-canvas)]"
          style={{ colorScheme: resolvedTheme }}
          allow="fullscreen; clipboard-read; clipboard-write; camera; microphone; display-capture"
        />
      </div>
    </div>
  );
};

export default EmbeddedWebView;
