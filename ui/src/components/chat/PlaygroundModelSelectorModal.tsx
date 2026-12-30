import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, Search, Sparkles, Star, X } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';

export interface PlaygroundModelSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentModel: string;
  models: string[];
  starredModels: string[];
  onToggleStar: (model: string) => void;
  onSelectModel: (model: string) => void;
}

type ModelFilterTab = 'all' | 'starred';

export const PlaygroundModelSelectorModal: React.FC<PlaygroundModelSelectorModalProps> = ({
  isOpen,
  onClose,
  currentModel,
  models,
  starredModels,
  onToggleStar,
  onSelectModel,
}) => {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<ModelFilterTab>('all');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setActiveTab('all');
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  const starredSet = useMemo(() => new Set(starredModels), [starredModels]);

  const allModels = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of [...models, ...starredModels]) {
      const m = raw.trim();
      if (!m || seen.has(m)) continue;
      seen.add(m);
      list.push(m);
    }
    return list;
  }, [models, starredModels]);

  const trimmedQuery = searchQuery.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();

  const filteredModels = useMemo(() => {
    const base = activeTab === 'starred' ? allModels.filter((m) => starredSet.has(m)) : allModels;
    if (!normalizedQuery) return base;
    return base.filter((m) => m.toLowerCase().includes(normalizedQuery));
  }, [activeTab, allModels, normalizedQuery, starredSet]);

  const hasExactMatch = useMemo(() => {
    if (!trimmedQuery) return true;
    return allModels.some((m) => m.toLowerCase() === normalizedQuery);
  }, [allModels, normalizedQuery, trimmedQuery]);

  if (!isOpen) return null;

  const handleSelect = (model: string) => {
    const target = model.trim();
    if (!target) return;
    onSelectModel(target);
    onClose();
  };

  const content = (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/35 dark:bg-black/60 backdrop-blur-sm flex justify-end select-none animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('playground.modelSelectorTitle', 'Select Model')}
        className="w-full sm:w-[420px] sm:max-w-[92vw] h-[100dvh] bg-[var(--bg-sidebar)] border-l border-[var(--border-subtle)] ui-modal-shell flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <span className="font-semibold text-sm text-[var(--text-primary)] truncate">
              {t('playground.modelSelectorTitle', 'Select Model')}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('playground.closeSettings', 'Close')}
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Tabs */}
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] space-y-2.5 shrink-0">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && trimmedQuery) {
                  e.preventDefault();
                  const exact = allModels.find((m) => m.toLowerCase() === normalizedQuery);
                  handleSelect(exact ?? trimmedQuery);
                }
              }}
              placeholder={t('playground.modelSelectorSearch', 'Search or enter custom model ID...')}
              className="w-full ui-input pl-9 pr-8 py-2 text-base md:text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="ui-tab-container" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'all'}
                onClick={() => setActiveTab('all')}
                className={`ui-tab-pill flex items-center gap-1.5 ${
                  activeTab === 'all' ? 'ui-tab-pill-active' : ''
                }`}
              >
                <span>{t('playground.modelSelectorAll', 'All')}</span>
                <span className="text-[10px] font-mono opacity-75">{allModels.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'starred'}
                onClick={() => setActiveTab('starred')}
                className={`ui-tab-pill flex items-center gap-1.5 ${
                  activeTab === 'starred' ? 'ui-tab-pill-active' : ''
                }`}
              >
                <Star className="w-3 h-3" />
                <span>{t('playground.modelSelectorStarred', 'Starred')}</span>
                <span className="text-[10px] font-mono opacity-75">
                  {allModels.filter((m) => starredSet.has(m)).length}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Model List */}
        <div className="flex-1 overflow-y-auto overscroll-contain min-h-0 p-3 space-y-1.5 bg-[var(--bg-canvas)]">
          {trimmedQuery && !hasExactMatch && (
            <button
              type="button"
              onClick={() => handleSelect(trimmedQuery)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-dashed border-[var(--accent-soft-border)] bg-[var(--accent-soft-bg)] text-[var(--accent-text)] hover:brightness-95 transition-all text-left cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Plus className="w-4 h-4 shrink-0" />
                <span className="text-xs font-medium truncate">
                  {(() => {
                    const label = t(
                      'playground.modelSelectorApplyCustom',
                      'Use custom model: {{model}}',
                      { model: trimmedQuery }
                    );
                    return label.includes(trimmedQuery) ? label : `${label}: ${trimmedQuery}`;
                  })()}
                </span>
              </div>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--accent-soft-border)] shrink-0">
                Enter
              </span>
            </button>
          )}

          {filteredModels.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 px-4 text-center text-xs text-[var(--text-muted)] space-y-1.5">
              <Sparkles className="w-6 h-6 text-[var(--border-hover)]" />
              <span>{t('playground.modelSelectorEmpty', 'No matching models found')}</span>
            </div>
          ) : (
            filteredModels.map((model) => {
              const isSelected = model === currentModel;
              const isStarred = starredSet.has(model);
              return (
                <div
                  key={model}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSelect(model)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelect(model);
                    }
                  }}
                  className={`group relative w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--accent-soft-bg)] border-[var(--accent-soft-border)] text-[var(--accent-text)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-hover)]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span
                      className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                        isSelected ? 'text-[var(--accent-text)]' : 'text-transparent'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </span>
                    <span className="font-mono text-xs truncate">{model}</span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleStar(model);
                    }}
                    title={
                      isStarred
                        ? t('playground.modelSelectorUnstar', 'Remove from starred')
                        : t('playground.modelSelectorStar', 'Add to starred')
                    }
                    aria-label={
                      isStarred
                        ? t('playground.modelSelectorUnstar', 'Remove from starred')
                        : t('playground.modelSelectorStar', 'Add to starred')
                    }
                    className={`p-1.5 rounded-lg transition-colors shrink-0 cursor-pointer ${
                      isStarred
                        ? 'text-amber-500 hover:bg-amber-500/10'
                        : 'text-[var(--text-muted)] opacity-70 group-hover:opacity-100 hover:text-amber-500 hover:bg-[var(--bg-surface-hover)]'
                    }`}
                  >
                    <Star className={`w-3.5 h-3.5 ${isStarred ? 'fill-current' : ''}`} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
