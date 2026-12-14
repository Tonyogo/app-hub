import React from 'react';
import { SlidersHorizontal, X, Sparkles, ChevronDown, Globe, Eye, EyeOff } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { CustomSelect } from '../CustomSelect';
import type { SelectOptionItem } from '../../utils/logPayloadHelpers';
import {
  PLAYGROUND_SAMPLING_PRESETS,
  PLAYGROUND_CONTEXT_WINDOW_REFERENCE,
  calculateTokenUsageRatio,
  PlaygroundSamplingPreset,
} from '../../utils/playgroundChatHelper';
import { ModelEffortSuffix, THINKING_LEVEL_OPTIONS } from '../../utils/modelHelpers';

export interface PlaygroundRunSettingsProps {
  isOpen: boolean;
  isCompactPane?: boolean;
  effectiveModel: string;
  selectModelValue: string;
  modelSelectOptions: SelectOptionItem[];
  isCustomModel: boolean;
  customModelName: string;
  totalTokens: number | null;
  temperature: number;
  maxTokens: number;
  stream: boolean;
  thinkingEnabled: boolean;
  thinkingLevel: ModelEffortSuffix;
  searchEnabled: boolean;
  systemInstruction: string;
  systemInstructionPreview: string;
  isSystemOpen: boolean;
  isAdvancedGroupOpen: boolean;
  activeSamplingPreset: PlaygroundSamplingPreset;
  apiKey: string;
  showApiKey: boolean;
  onClose: () => void;
  onReset: () => void;
  onModelDropdownChange: (value: string) => void;
  onChangeCustomModelName: (value: string) => void;
  onChangeTemperature: (value: number) => void;
  onToggleThinking: () => void;
  onChangeThinkingLevel: (level: ModelEffortSuffix) => void;
  onToggleSearch: () => void;
  onToggleSystemOpen: () => void;
  onChangeSystemInstruction: (value: string) => void;
  onToggleAdvancedGroup: () => void;
  onChangeMaxTokens: (value: number) => void;
  onToggleStream: () => void;
  onChangeApiKey: (value: string) => void;
  onToggleShowApiKey: () => void;
}

export const PlaygroundRunSettings: React.FC<PlaygroundRunSettingsProps> = ({
  isOpen,
  isCompactPane = false,
  effectiveModel,
  selectModelValue,
  modelSelectOptions,
  isCustomModel,
  customModelName,
  totalTokens,
  temperature,
  maxTokens,
  stream,
  thinkingEnabled,
  thinkingLevel,
  searchEnabled,
  systemInstruction,
  systemInstructionPreview,
  isSystemOpen,
  isAdvancedGroupOpen,
  activeSamplingPreset,
  apiKey,
  showApiKey,
  onClose,
  onReset,
  onModelDropdownChange,
  onChangeCustomModelName,
  onChangeTemperature,
  onToggleThinking,
  onChangeThinkingLevel,
  onToggleSearch,
  onToggleSystemOpen,
  onChangeSystemInstruction,
  onToggleAdvancedGroup,
  onChangeMaxTokens,
  onToggleStream,
  onChangeApiKey,
  onToggleShowApiKey,
}) => {
  const { t } = useTranslation();

  if (!isOpen) return null;

  const tokenRatio = calculateTokenUsageRatio(totalTokens, PLAYGROUND_CONTEXT_WINDOW_REFERENCE);

  return (
    <>
      {/* Mobile / compact-pane backdrop */}
      <div
        className={`${
          isCompactPane ? 'absolute' : 'fixed md:hidden'
        } inset-0 top-0 bottom-0 bg-black/40 backdrop-blur-[1px] z-20 mobile-drawer-backdrop`}
        onClick={onClose}
      />

      <div
        className={`${
          isCompactPane
            ? 'absolute right-0 top-0 bottom-0 z-30 w-80 max-w-[90%] shadow-2xl'
            : 'fixed right-0 top-0 bottom-0 z-30 w-80 max-w-[90vw] shadow-2xl md:static md:w-[300px] md:shadow-none md:z-auto'
        } border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col shrink-0 h-full overflow-y-auto select-none mobile-drawer-panel`}
      >
        {/* RunSettings Header */}
        <div className="flex items-center justify-between px-4 h-12 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shrink-0">
          <div className="flex items-center space-x-2">
            <SlidersHorizontal className="w-4 h-4 text-[var(--accent-text)]" />
            <span className="font-semibold text-xs text-[var(--text-primary)]">
              {t('playground.runSettings', 'Run Settings')}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onReset}
              className="px-2 py-1 rounded text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
              title={t('playground.resetSettings', 'Reset')}
            >
              {t('playground.resetSettings', 'Reset')}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
              title={t('playground.closeSettings', 'Close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {/* Section 1: Model + Token Count Meter */}
          <div className="px-4 py-3.5 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {t('playground.model', 'Model')}
                </span>
                <span className="text-[10px] font-mono text-[var(--text-muted)] truncate max-w-[140px]">
                  {effectiveModel}
                </span>
              </div>
              <CustomSelect
                size="sm"
                value={selectModelValue}
                onChange={onModelDropdownChange}
                options={modelSelectOptions}
                icon={<Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
              />
              {isCustomModel && (
                <input
                  type="text"
                  value={customModelName}
                  onChange={(e) => onChangeCustomModelName(e.target.value)}
                  placeholder={t(
                    'playground.customModelPlaceholder',
                    'Enter model ID, e.g. gemini-2.5-pro'
                  )}
                  className="w-full ui-input px-2.5 py-1.5 text-xs font-mono mt-1"
                />
              )}
            </div>

            {/* Token Count Meter */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-secondary)] font-medium">
                  {t('playground.tokenCount', 'Token count')}
                </span>
                <span className="font-mono text-[var(--text-muted)]">
                  {(totalTokens ?? 0).toLocaleString()} /{' '}
                  {PLAYGROUND_CONTEXT_WINDOW_REFERENCE.toLocaleString()}
                </span>
              </div>
              <div className="h-1 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--accent-fill)] transition-all duration-300"
                  style={{ width: `${tokenRatio}%` }}
                />
              </div>
            </div>
          </div>

          {/* Section 2: Temperature */}
          <div className="px-4 py-3.5">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-[var(--text-primary)]">
                {t('playground.temperature', 'Temperature')}
              </label>
              <input
                type="number"
                min="0"
                max="2"
                step="0.05"
                value={temperature}
                onChange={(e) =>
                  onChangeTemperature(Math.min(2, Math.max(0, parseFloat(e.target.value) || 0)))
                }
                className="w-14 ui-input px-1.5 py-0.5 text-xs font-mono text-center"
              />
            </div>
            <input
              type="range"
              min="0"
              max="2"
              step="0.05"
              value={temperature}
              onChange={(e) => onChangeTemperature(parseFloat(e.target.value))}
              className="w-full accent-[var(--accent-fill)] cursor-pointer h-1.5 bg-zinc-200 dark:bg-zinc-700 rounded-lg"
            />
            <div className="flex justify-between text-[10px] text-[var(--text-muted)] font-mono mt-1">
              <span>0.0 (Precise)</span>
              <span>1.0</span>
              <span>2.0 (Creative)</span>
            </div>
          </div>

          {/* Section 3: Core Toggles (Thinking Mode + Google Search) */}
          <div className="px-4 py-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center space-x-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>{t('playground.thinkingMode', 'Thinking Mode')}</span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  {t('playground.thinkingModeDesc', 'Include chain-of-thought reasoning')}
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleThinking}
                className={`w-10 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
                  thinkingEnabled ? 'bg-amber-500' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <div
                  className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
                    thinkingEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {thinkingEnabled && (
              <div className="space-y-1.5 pt-0.5">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {t('playground.thinkingLevel', 'Thinking Level')}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {THINKING_LEVEL_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`playground-thinking-level-${opt.value}`}
                      onClick={() => onChangeThinkingLevel(opt.value)}
                      className={`px-1.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                        thinkingLevel === opt.value
                          ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>{t('playground.googleSearch', 'Google Search')}</span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  {t('playground.googleSearchSource', 'Source: Google Search')}
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleSearch}
                className={`w-10 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
                  searchEnabled ? 'bg-sky-500' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <div
                  className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
                    searchEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Section 4: System Instructions Accordion */}
          <div className="px-4 py-3">
            <div
              role="button"
              tabIndex={0}
              onClick={onToggleSystemOpen}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onToggleSystemOpen();
                }
              }}
              className="flex items-center justify-between cursor-pointer select-none py-0.5"
            >
              <div className="min-w-0 flex-1 pr-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>{t('playground.systemInstructions', 'System Instructions')}</span>
                  {systemInstruction.trim() && (
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                  )}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5 font-mono">
                  {systemInstructionPreview ||
                    t(
                      'playground.systemInstructionsCollapsedHint',
                      'Optional: set model persona, tone, and output constraints...'
                    )}
                </div>
              </div>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform duration-200 ${
                  isSystemOpen ? 'rotate-180' : ''
                }`}
              />
            </div>

            {isSystemOpen && (
              <div className="pt-2.5">
                <textarea
                  value={systemInstruction}
                  onChange={(e) => onChangeSystemInstruction(e.target.value)}
                  placeholder={t(
                    'playground.systemInstructionsPlaceholder',
                    'Optional system instructions (e.g., You are a senior cloud-native architect, provide concise and accurate code snippets)...'
                  )}
                  rows={3}
                  className="w-full text-base md:text-xs font-mono rounded-lg border border-[var(--border-input)] bg-[var(--bg-input)] p-2 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-fill)] resize-y leading-relaxed"
                />
              </div>
            )}
          </div>

          {/* Section 5: Advanced Settings Accordion */}
          <div className="px-4 py-3">
            <button
              type="button"
              onClick={onToggleAdvancedGroup}
              className="w-full flex items-center justify-between text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--accent-text)] transition-colors cursor-pointer select-none py-0.5"
            >
              <span>{t('playground.advancedSettings', 'Advanced settings')}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-200 ${
                  isAdvancedGroupOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isAdvancedGroupOpen && (
              <div className="pt-3 space-y-3.5">
                {/* Sampling Preset */}
                <div>
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">
                    {t('playground.samplingPreset', 'Sampling preset')}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PLAYGROUND_SAMPLING_PRESETS.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => onChangeTemperature(preset.temperature)}
                        className={`px-2 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          activeSamplingPreset === preset.value
                            ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Output Length */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                      {t('playground.maxTokens', 'Max Output Tokens')}
                    </label>
                    <span className="text-xs font-mono text-[var(--accent-text)]">{maxTokens}</span>
                  </div>
                  <input
                    type="number"
                    min="1"
                    max="65536"
                    step="256"
                    value={maxTokens}
                    onChange={(e) => onChangeMaxTokens(parseInt(e.target.value, 10) || 8192)}
                    className="w-full ui-input px-3 py-1.5 text-xs font-mono"
                  />
                </div>

                {/* Stream Toggle */}
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    {t('playground.streaming', 'Streaming')}
                  </span>
                  <button
                    type="button"
                    onClick={onToggleStream}
                    className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
                      stream ? 'bg-[var(--accent-fill)]' : 'bg-zinc-300 dark:bg-zinc-700'
                    }`}
                  >
                    <div
                      className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
                        stream ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Custom API Key */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                      {t('playground.customApiKey', 'Custom API Key')}
                    </label>
                    <button
                      type="button"
                      onClick={onToggleShowApiKey}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)] text-xs cursor-pointer"
                    >
                      {showApiKey ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => onChangeApiKey(e.target.value)}
                    placeholder={t(
                      'playground.customApiKeyPlaceholder',
                      'Leave empty to use admin key or pool'
                    )}
                    className="w-full ui-input px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
