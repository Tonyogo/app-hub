import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { CustomWebAppItem } from '../types/customWebApps';
import { useTheme } from '../theme/ThemeContext';
import { buildEmbeddedThemeUrl, createEmbeddedThemeMessage } from '../theme/themeHelpers';

export interface EmbeddedWebViewProps {
  app: CustomWebAppItem;
  reloadKey?: number;
  isFullscreen?: boolean;
  onBack?: () => void;
  onEditApp?: (app: CustomWebAppItem) => void;
}

export const EmbeddedWebView: React.FC<EmbeddedWebViewProps> = ({
  app,
  reloadKey = 0,
  isFullscreen = false,
}) => {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const [isLoading, setIsLoading] = useState(true);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    setIsLoading(true);
  }, [reloadKey, app.url]);

  // Compute initial URL with theme query parameters on first load or reloadKey/url changes
  const initialThemedUrl = useMemo(() => {
    return buildEmbeddedThemeUrl(app.url, resolvedTheme);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, app.url]);

  // Broadcast theme change via postMessage whenever resolvedTheme changes
  useEffect(() => {
    try {
      const message = createEmbeddedThemeMessage(resolvedTheme);
      iframeRef.current?.contentWindow?.postMessage(message, '*');
    } catch {
      // Ignore cross-origin postMessage errors
    }
  }, [resolvedTheme]);

  const handleIframeLoad = () => {
    setIsLoading(false);
    try {
      const message = createEmbeddedThemeMessage(resolvedTheme);
      iframeRef.current?.contentWindow?.postMessage(message, '*');
    } catch {
      // Ignore cross-origin postMessage errors
    }
  };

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
