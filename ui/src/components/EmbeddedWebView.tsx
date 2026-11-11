import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { CustomWebAppItem } from '../types/customWebApps';
import { useTheme } from '../theme/ThemeContext';
import {
  buildEmbeddedThemeUrl,
  createEmbeddedThemeMessage,
  createEmbeddedAuthMessage,
  resolveEmbeddedTargetOrigin,
  isEmbeddedAuthRequest,
} from '../theme/themeHelpers';

export interface EmbeddedWebViewProps {
  app: CustomWebAppItem;
  reloadKey?: number;
  isFullscreen?: boolean;
  adminKey?: string;
  onBack?: () => void;
  onEditApp?: (app: CustomWebAppItem) => void;
}

export const EmbeddedWebView: React.FC<EmbeddedWebViewProps> = ({
  app,
  reloadKey = 0,
  isFullscreen = false,
  adminKey,
}) => {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const [isLoading, setIsLoading] = useState(true);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    setIsLoading(true);
  }, [reloadKey, app.url]);

  // Compute initial URL with theme query parameters and SSO hash credential on first load or reloadKey/url changes
  const initialThemedUrl = useMemo(() => {
    return buildEmbeddedThemeUrl(app.url, resolvedTheme, undefined, {
      adminKey,
      useGateway: app.useGateway,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, app.url]);

  const targetOrigin = useMemo(() => resolveEmbeddedTargetOrigin(app.url), [app.url]);

  const syncIframeState = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      const themeMessage = createEmbeddedThemeMessage(resolvedTheme);
      win.postMessage(themeMessage, targetOrigin || '*');
    } catch {
      // Ignore cross-origin postMessage errors
    }
    if (app.useGateway && adminKey?.trim() && targetOrigin) {
      try {
        const authMessage = createEmbeddedAuthMessage(resolvedTheme, adminKey.trim());
        win.postMessage(authMessage, targetOrigin);
      } catch {
        // Ignore cross-origin postMessage errors
      }
    }
  }, [resolvedTheme, adminKey, app.useGateway, targetOrigin]);

  // Synchronize theme and credentials whenever state updates
  useEffect(() => {
    syncIframeState();
  }, [syncIframeState]);

  const handleIframeLoad = () => {
    setIsLoading(false);
    syncIframeState();
  };

  // Listen for handshake requests from embedded iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!app.useGateway || !targetOrigin) return;
      if (event.origin !== targetOrigin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (isEmbeddedAuthRequest(event.data)) {
        syncIframeState();
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [app.useGateway, targetOrigin, syncIframeState]);

  return (
    <div className="w-full flex-1 flex flex-col min-h-0 animate-fadeIn h-full">
      {/* Iframe Viewport Container */}
      <div
        className={`relative w-full flex-1 min-h-0 overflow-hidden bg-[var(--bg-canvas)] h-full ${
          isFullscreen
            ? 'border-0 rounded-none'
            : 'border-0 rounded-none md:border md:border-[var(--border-subtle)] md:rounded-2xl md:shadow-sm'
        }`}
        style={{
          height: '100%',
          minHeight: isFullscreen ? '100%' : '480px',
        }}
      >
        {/* Loading Overlay */}
        {isLoading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[var(--bg-surface)]/90 backdrop-blur-sm space-y-3 animate-fadeIn">
            <Loader2 className="w-8 h-8 text-indigo-500 animate-spin" />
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
          src={initialThemedUrl}
          title={app.name}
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
