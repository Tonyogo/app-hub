import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Languages,
  ArrowRightLeft,
  ClipboardPaste,
  Copy,
  Check,
  RotateCcw,
  Sparkles,
  X,
  Loader2,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { PLAYGROUND_DEFAULT_MODELS, extractSseDataDelta } from '../utils/playgroundChatHelper';
import {
  QuickTranslateDirectionMode,
  TranslationDirection,
  QuickTranslatePreferences,
  buildQuickTranslateRequest,
  flipTranslationDirection,
  loadQuickTranslatePreferences,
  resolveEffectiveDirection,
  saveQuickTranslatePreferences,
  shouldAutoTranslateClipboard,
} from '../utils/quickTranslateHelper';

export interface HeaderQuickTranslateProps {
  adminKey?: string;
}

export const HeaderQuickTranslate: React.FC<HeaderQuickTranslateProps> = ({ adminKey }) => {
  const { t } = useTranslation();

  const [isOpen, setIsOpen] = useState(false);
  const [sourceText, setSourceText] = useState('');
  const [translatedText, setTranslatedText] = useState('');
  const [isTranslating, setIsTranslating] = useState(false);
  const [directionMode, setDirectionMode] = useState<QuickTranslateDirectionMode>('auto');
  const [model, setModel] = useState<string>(
    PLAYGROUND_DEFAULT_MODELS[0] || 'gemini-flash-lite-latest'
  );
  const [autoCopy, setAutoCopy] = useState<boolean>(true);
  const [showAutoCopiedBadge, setShowAutoCopiedBadge] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [clipboardErrorHint, setClipboardErrorHint] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastTranslatedOutputRef = useRef<string>('');
  const autoCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load preferences on mount
  useEffect(() => {
    const prefs = loadQuickTranslatePreferences();
    setModel(prefs.model);
    setAutoCopy(prefs.autoCopy);
    setDirectionMode(prefs.directionMode);
  }, []);

  const persistPrefs = useCallback(
    (updates: Partial<QuickTranslatePreferences>) => {
      const next: QuickTranslatePreferences = {
        model: updates.model ?? model,
        autoCopy: updates.autoCopy ?? autoCopy,
        directionMode: updates.directionMode ?? directionMode,
      };
      saveQuickTranslatePreferences(next);
    },
    [model, autoCopy, directionMode]
  );

  const effectiveDirection: TranslationDirection = resolveEffectiveDirection(
    sourceText,
    directionMode
  );

  const stopTranslation = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsTranslating(false);
  }, []);

  const runTranslation = useCallback(
    async (textToTranslate: string, modeToUse: QuickTranslateDirectionMode, modelToUse: string) => {
      const trimmed = textToTranslate.trim();
      if (!trimmed) {
        return;
      }

      stopTranslation();

      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsTranslating(true);
      setErrorMsg(null);
      setTranslatedText('');
      setLatencyMs(null);
      const startTime = performance.now();

      try {
        const reqSpec = buildQuickTranslateRequest({
          text: trimmed,
          model: modelToUse,
          directionMode: modeToUse,
          adminKey,
        });

        const res = await fetch(reqSpec.url, {
          method: reqSpec.method,
          headers: reqSpec.headers,
          body: JSON.stringify(reqSpec.body),
          signal: controller.signal,
        });

        if (!res.ok) {
          let errDetail = `HTTP ${res.status}`;
          try {
            const errJson = (await res.json()) as { error?: { message?: string } };
            if (errJson?.error?.message) {
              errDetail = errJson.error.message;
            }
          } catch {
            // keep fallback errDetail
          }
          throw new Error(errDetail);
        }

        if (!res.body) {
          throw new Error('Response body stream is unavailable');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let accumulated = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmedLine = line.trim();
            if (!trimmedLine || trimmedLine.startsWith(':')) continue;

            const delta = extractSseDataDelta(trimmedLine, 'gemini');
            if (delta.textDelta) {
              accumulated += delta.textDelta;
              setTranslatedText(accumulated);
            }
          }
        }

        if (buffer.trim()) {
          const delta = extractSseDataDelta(buffer.trim(), 'gemini');
          if (delta.textDelta) {
            accumulated += delta.textDelta;
            setTranslatedText(accumulated);
          }
        }

        const finalLatency = Math.round(performance.now() - startTime);
        setLatencyMs(finalLatency);

        const finalResult = accumulated.trim();
        if (finalResult) {
          lastTranslatedOutputRef.current = finalResult;

          if (autoCopy && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            try {
              await navigator.clipboard.writeText(finalResult);
              setShowAutoCopiedBadge(true);
              if (autoCopyTimerRef.current) clearTimeout(autoCopyTimerRef.current);
              autoCopyTimerRef.current = setTimeout(() => {
                setShowAutoCopiedBadge(false);
              }, 2500);
            } catch {
              // Silently ignore clipboard write failures (e.g. lost window focus)
            }
          }
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        setErrorMsg(message);
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsTranslating(false);
        }
      }
    },
    [adminKey, autoCopy, stopTranslation]
  );

  const handleToggleOpen = async () => {
    if (isOpen) {
      stopTranslation();
      setIsOpen(false);
      return;
    }

    setIsOpen(true);
    setClipboardErrorHint(false);

    let clipText = '';
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        clipText = await navigator.clipboard.readText();
      }
    } catch {
      setClipboardErrorHint(true);
    }

    const trimmedClip = (clipText || '').trim();
    if (trimmedClip) {
      const shouldRun = shouldAutoTranslateClipboard({
        clipboardText: trimmedClip,
        currentSource: sourceText,
        currentTranslation: translatedText,
        lastTranslatedOutput: lastTranslatedOutputRef.current,
      });

      if (shouldRun) {
        setSourceText(trimmedClip);
        setTranslatedText('');
        setErrorMsg(null);
        void runTranslation(trimmedClip, directionMode, model);
      }
    }

    setTimeout(() => {
      textareaRef.current?.focus();
    }, 60);
  };

  const handleManualPasteClipboard = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        const trimmed = text.trim();
        if (trimmed) {
          setSourceText(trimmed);
          setClipboardErrorHint(false);
          void runTranslation(trimmed, directionMode, model);
        }
      }
    } catch {
      setClipboardErrorHint(true);
    }
  };

  const handleSwapDirection = () => {
    stopTranslation();
    const nextDirection = flipTranslationDirection(effectiveDirection);
    setDirectionMode(nextDirection);
    persistPrefs({ directionMode: nextDirection });

    // Swap source and translation if available
    if (translatedText.trim()) {
      const newSource = translatedText.trim();
      setSourceText(newSource);
      setTranslatedText('');
      void runTranslation(newSource, nextDirection, model);
    } else if (sourceText.trim()) {
      void runTranslation(sourceText, nextDirection, model);
    }
  };

  const handleClear = () => {
    stopTranslation();
    setSourceText('');
    setTranslatedText('');
    setErrorMsg(null);
    setLatencyMs(null);
    textareaRef.current?.focus();
  };

  const handleCopyResult = async () => {
    if (!translatedText.trim()) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(translatedText.trim());
        setIsCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setIsCopied(false), 2000);
      }
    } catch {
      // Ignore copy error
    }
  };

  const handleKeyDownTextarea = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void runTranslation(sourceText, directionMode, model);
    }
  };

  // Close on outside click or escape
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        stopTranslation();
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopTranslation();
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, stopTranslation]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (autoCopyTimerRef.current) clearTimeout(autoCopyTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      stopTranslation();
    };
  }, [stopTranslation]);

  const directionBadgeLabel =
    directionMode === 'auto'
      ? effectiveDirection === 'zh-to-en'
        ? t('quickTranslate.autoDetectZhToEn')
        : t('quickTranslate.autoDetectToZh')
      : directionMode === 'zh-to-en'
        ? t('quickTranslate.modeZhToEn')
        : t('quickTranslate.modeToZh');

  return (
    <div ref={containerRef} className="relative inline-block text-left shrink-0">
      {/* Trigger Button */}
      <button
        type="button"
        data-testid="header-quick-translate-btn"
        onClick={handleToggleOpen}
        title={t('quickTranslate.title')}
        className={`px-2 sm:px-2.5 py-1.5 rounded-lg text-xs transition-all items-center space-x-1.5 shadow-2xs dark:shadow-sm active:scale-95 inline-flex border ${
          isOpen
            ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 border-indigo-500/40'
            : 'bg-[var(--bg-input)] dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.08] border-[var(--border-input)] dark:border-[var(--border-subtle)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Languages className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
        <span className="hidden sm:inline text-[11px] font-medium">
          {t('quickTranslate.triggerLabel')}
        </span>
      </button>

      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] z-40 sm:hidden"
          onClick={() => {
            stopTranslation();
            setIsOpen(false);
          }}
          aria-hidden="true"
        />
      )}

      {/* Popover / Mobile Card */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-x-3 top-14 sm:absolute sm:right-0 sm:left-auto sm:inset-x-auto sm:top-full sm:mt-2 sm:w-[420px] z-50 ui-popover p-3.5 shadow-2xl flex flex-col space-y-3 animate-in fade-in zoom-in-95 duration-100"
        >
          {/* Popover Top Bar */}
          <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
            <div className="flex items-center space-x-1.5">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {t('quickTranslate.title')}
              </span>
              <button
                type="button"
                onClick={handleSwapDirection}
                title={t('quickTranslate.swapDirection')}
                className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 hover:bg-indigo-500/20 transition-colors"
              >
                <span>{directionBadgeLabel}</span>
                <ArrowRightLeft className="w-2.5 h-2.5 ml-0.5 opacity-75" />
              </button>
            </div>

            <div className="flex items-center space-x-1.5">
              {/* Compact Model Selector */}
              <select
                value={model}
                onChange={(e) => {
                  const newModel = e.target.value;
                  setModel(newModel);
                  persistPrefs({ model: newModel });
                  if (sourceText.trim()) {
                    void runTranslation(sourceText, directionMode, newModel);
                  }
                }}
                className="text-[11px] bg-[var(--bg-input)] text-[var(--text-secondary)] border border-[var(--border-subtle)] rounded-md px-1.5 py-0.5 focus:outline-none focus:border-indigo-500"
              >
                {PLAYGROUND_DEFAULT_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {m.replace('-latest', '')}
                  </option>
                ))}
              </select>

              {/* Close Button */}
              <button
                type="button"
                onClick={() => {
                  stopTranslation();
                  setIsOpen(false);
                }}
                className="p-1 rounded-md text-slate-400 hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                title={t('quickTranslate.clear')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Source Box */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <span className="font-medium">{t('quickTranslate.sourceLabel')}</span>
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={handleManualPasteClipboard}
                  className="inline-flex items-center space-x-1 text-indigo-500 hover:text-indigo-600 dark:text-indigo-400 dark:hover:text-indigo-300 font-medium hover:underline"
                >
                  <ClipboardPaste className="w-3 h-3" />
                  <span>{t('quickTranslate.readClipboard')}</span>
                </button>
                {sourceText && (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="inline-flex items-center space-x-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>{t('quickTranslate.clear')}</span>
                  </button>
                )}
              </div>
            </div>

            <textarea
              ref={textareaRef}
              rows={3}
              value={sourceText}
              onChange={(e) => {
                setSourceText(e.target.value);
                setClipboardErrorHint(false);
              }}
              onKeyDown={handleKeyDownTextarea}
              placeholder={t('quickTranslate.sourcePlaceholder')}
              className="w-full text-xs p-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/30 text-[var(--text-primary)] resize-none transition-colors"
            />

            {clipboardErrorHint && !sourceText && (
              <p className="text-[10px] text-amber-500 dark:text-amber-400 leading-tight">
                {t('quickTranslate.clipboardPermissionHint')}
              </p>
            )}
          </div>

          {/* Translation Result Box */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <div className="flex items-center space-x-2">
                <span className="font-medium">{t('quickTranslate.resultLabel')}</span>
                {latencyMs !== null && !isTranslating && (
                  <span className="text-[10px] text-slate-400 font-mono">{latencyMs}ms</span>
                )}
                {isTranslating && (
                  <span className="inline-flex items-center space-x-1 text-[10px] text-indigo-500 dark:text-indigo-400">
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    <span>{t('quickTranslate.translating')}</span>
                  </span>
                )}
              </div>

              <div className="flex items-center space-x-2">
                {showAutoCopiedBadge && (
                  <span className="inline-flex items-center space-x-1 text-[10px] text-emerald-500 dark:text-emerald-400 font-medium">
                    <Check className="w-3 h-3" />
                    <span>{t('quickTranslate.autoCopiedBadge')}</span>
                  </span>
                )}
                {translatedText && (
                  <button
                    type="button"
                    onClick={handleCopyResult}
                    className="inline-flex items-center space-x-1 text-slate-400 hover:text-indigo-500 dark:hover:text-indigo-400 font-medium transition-colors"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-500" />
                        <span className="text-emerald-500">{t('quickTranslate.copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>{t('quickTranslate.copyResult')}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            <div className="min-h-[72px] max-h-48 overflow-y-auto p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] whitespace-pre-wrap select-text leading-relaxed">
              {errorMsg ? (
                <div className="text-rose-500 dark:text-rose-400 text-xs">{errorMsg}</div>
              ) : translatedText ? (
                translatedText
              ) : isTranslating ? (
                <span className="text-slate-400 italic">{t('quickTranslate.translating')}</span>
              ) : (
                <span className="text-slate-400 italic">{t('quickTranslate.emptyResultHint')}</span>
              )}
            </div>
          </div>

          {/* Footer Controls */}
          <div className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)]">
            <label className="flex items-center space-x-1.5 text-[11px] text-[var(--text-secondary)] select-none cursor-pointer">
              <input
                type="checkbox"
                checked={autoCopy}
                onChange={(e) => {
                  const val = e.target.checked;
                  setAutoCopy(val);
                  persistPrefs({ autoCopy: val });
                }}
                className="w-3.5 h-3.5 rounded text-indigo-600 focus:ring-indigo-500/30 border-slate-300 dark:border-slate-700 dark:bg-slate-800"
              />
              <span>{t('quickTranslate.autoCopyToggle')}</span>
            </label>

            <div>
              {isTranslating ? (
                <button
                  type="button"
                  onClick={stopTranslation}
                  className="inline-flex items-center space-x-1 px-3 py-1 rounded-md text-xs font-medium bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 transition-all active:scale-95"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{t('quickTranslate.stop')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => runTranslation(sourceText, directionMode, model)}
                  disabled={!sourceText.trim()}
                  className="inline-flex items-center space-x-1 px-3 py-1 rounded-md text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40 disabled:cursor-not-allowed shadow-xs transition-all active:scale-95"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{t('quickTranslate.retranslate')}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
