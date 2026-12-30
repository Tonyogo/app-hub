import React, { useState } from 'react';
import {
  X,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Globe,
  Eye,
  EyeOff,
  Code2,
  Braces,
  Terminal,
  Link2,
  AlertTriangle,
  Plus,
} from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import {
  PLAYGROUND_SAMPLING_PRESETS,
  PLAYGROUND_CONTEXT_WINDOW_REFERENCE,
  calculateTokenUsageRatio,
  resolveThinkingLevelSetting,
  applyThinkingLevelSetting,
  type PlaygroundSamplingPreset,
  type PlaygroundThinkingLevelSetting,
} from '../../utils/playgroundChatHelper';
import type { ModelEffortSuffix } from '../../utils/modelHelpers';

export interface PlaygroundRunSettingsProps {
  isOpen: boolean;
  isCompactPane?: boolean;
  effectiveModel: string;
  totalTokens: number;
  temperature: number;
  topP: number;
  topK: number;
  maxTokens: number;
  stopSequences: string[];
  stream: boolean;
  thinkingEnabled: boolean;
  thinkingLevel: ModelEffortSuffix;
  searchEnabled: boolean;
  urlContextEnabled: boolean;
  codeExecutionEnabled: boolean;
  structuredOutputEnabled: boolean;
  schemaError?: string | null;
  systemInstruction: string;
  systemInstructionPreview: string;
  isAdvancedGroupOpen: boolean;
  activeSamplingPreset: PlaygroundSamplingPreset['id'] | 'custom';
  apiKey: string;
  showApiKey: boolean;
  onClose: () => void;
  onReset: () => void;
  onOpenCodeModal: () => void;
  onOpenModelSelector: () => void;
  onOpenSystemModal: () => void;
  onOpenSchemaModal: () => void;
  onApplySamplingPreset: (preset: PlaygroundSamplingPreset) => void;
  onChangeTemperature: (value: number) => void;
  onChangeTopP: (value: number) => void;
  onChangeTopK: (value: number) => void;
  onChangeStopSequences: (sequences: string[]) => void;
  onChangeThinkingSetting: (next: {
    thinkingEnabled: boolean;
    thinkingLevel: ModelEffortSuffix;
  }) => void;
  onToggleStructuredOutput: () => void;
  onToggleCodeExecution: () => void;
  onToggleSearch: () => void;
  onToggleUrlContext: () => void;
  onToggleAdvancedGroup: () => void;
  onChangeMaxTokens: (value: number) => void;
  onToggleStream: () => void;
  onChangeApiKey: (value: string) => void;
  onToggleShowApiKey: () => void;
}

const SettingsToggle: React.FC<{
  checked: boolean;
  onClick: () => void;
  activeClass: string;
  ariaLabel: string;
}> = ({ checked, onClick, activeClass, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={onClick}
    className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 shrink-0 cursor-pointer ${
      checked ? activeClass : 'bg-zinc-300 dark:bg-zinc-700'
    }`}
  >
    <div
      className={`bg-white w-4 h-4 rounded-full shadow transform transition-transform duration-200 ${
        checked ? 'translate-x-4' : 'translate-x-0'
      }`}
    />
  </button>
);

export const PlaygroundRunSettings: React.FC<PlaygroundRunSettingsProps> = ({
  isOpen,
  isCompactPane = false,
  effectiveModel,
  totalTokens,
  temperature,
  topP,
  topK,
  maxTokens,
  stopSequences,
  stream,
  thinkingEnabled,
  thinkingLevel,
  searchEnabled,
  urlContextEnabled,
  codeExecutionEnabled,
  structuredOutputEnabled,
  schemaError,
  systemInstruction,
  systemInstructionPreview,
  isAdvancedGroupOpen,
  activeSamplingPreset,
  apiKey,
  showApiKey,
  onClose,
  onReset,
  onOpenCodeModal,
  onOpenModelSelector,
  onOpenSystemModal,
  onOpenSchemaModal,
  onApplySamplingPreset,
  onChangeTemperature,
  onChangeTopP,
  onChangeTopK,
  onChangeStopSequences,
  onChangeThinkingSetting,
  onToggleStructuredOutput,
  onToggleCodeExecution,
  onToggleSearch,
  onToggleUrlContext,
  onToggleAdvancedGroup,
  onChangeMaxTokens,
  onToggleStream,
  onChangeApiKey,
  onToggleShowApiKey,
}) => {
  const { t } = useTranslation();
  const [isToolsGroupOpen, setIsToolsGroupOpen] = useState(true);
  const [stopDraft, setStopDraft] = useState('');

  if (!isOpen) return null;

  const tokenRatio = calculateTokenUsageRatio(totalTokens, PLAYGROUND_CONTEXT_WINDOW_REFERENCE);
  const thinkingValue = resolveThinkingLevelSetting(thinkingEnabled, thinkingLevel);
  const hasInvalidSchema = structuredOutputEnabled && Boolean(schemaError);

  const presetLabel = (id: PlaygroundSamplingPreset['id']) => {
    if (id === 'code') return t('playground.samplingCode', 'Code');
    if (id === 'balanced') return t('playground.samplingBalanced', 'Balanced');
    return t('playground.samplingCreative', 'Creative');
  };

  const handleAddStopSequence = () => {
    const trimmed = stopDraft.trim();
    if (!trimmed) return;
    if (!stopSequences.includes(trimmed)) {
      onChangeStopSequences([...stopSequences, trimmed]);
    }
    setStopDraft('');
  };

  const handleRemoveStopSequence = (seq: string) => {
    onChangeStopSequences(stopSequences.filter((item) => item !== seq));
  };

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
            : 'fixed right-0 top-0 bottom-0 z-30 w-80 max-w-[90vw] shadow-2xl md:static md:w-[308px] md:shadow-none md:z-auto'
        } border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col shrink-0 h-full overflow-y-auto select-none mobile-drawer-panel`}
      >
        {/* Header Row: <> Get code, Reset, Close */}
        <div className="flex items-center justify-between px-3.5 h-12 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shrink-0 gap-2">
          <button
            type="button"
            data-testid="playground-get-code-btn"
            onClick={onOpenCodeModal}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-[var(--text-primary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] hover:border-[var(--border-hover)] transition-colors cursor-pointer"
            title={t('playground.getCode', 'Get Code')}
          >
            <Code2 className="w-3.5 h-3.5 text-[var(--accent-text)]" />
            <span>{t('playground.getCode', 'Get code')}</span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onReset}
              className="px-2 py-1 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
              title={t('playground.resetSettings', 'Reset')}
            >
              {t('playground.resetSettings', 'Reset')}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
              title={t('playground.closeSettings', 'Close')}
              aria-label={t('playground.closeSettings', 'Close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {/* ModelCard + System Instructions Summary Card */}
          <div className="px-3.5 py-3.5 space-y-2.5">
            {/* ModelCard Button */}
            <button
              type="button"
              onClick={onOpenModelSelector}
              className="w-full text-left rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-hover)] p-3 transition-colors cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-[var(--accent-soft-bg)] border border-[var(--accent-soft-border)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                    <Sparkles className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      {t('playground.model', 'Model')}
                    </div>
                    <div className="text-xs font-mono font-semibold text-[var(--text-primary)] truncate">
                      {effectiveModel}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] shrink-0 transition-colors" />
              </div>

              <div className="mt-2.5 h-1 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--accent-fill)] transition-all duration-300"
                  style={{ width: `${tokenRatio}%` }}
                />
              </div>
            </button>

            {/* System Instructions Summary Card */}
            <button
              type="button"
              onClick={onOpenSystemModal}
              className="w-full text-left rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-hover)] p-3 transition-colors cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {t('playground.systemInstructions', 'System instructions')}
                  </span>
                  {systemInstruction.trim().length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums bg-[var(--accent-soft-bg)] text-[var(--accent-text)] shrink-0">
                      {t('playground.systemModalChars', '{count} chars').replace(
                        '{count}',
                        systemInstruction.length.toLocaleString()
                      )}
                    </span>
                  )}
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] shrink-0 transition-colors" />
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate mt-1 font-sans">
                {systemInstructionPreview ||
                  t(
                    'playground.systemInstructionsCollapsedHint',
                    'Optional tone, persona, and output constraints...'
                  )}
              </div>
            </button>
          </div>

          {/* Sampling Presets + Temperature + Unified Thinking Level Select */}
          <div className="px-3.5 py-3.5 space-y-4">
            {/* Sampling Presets */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {t('playground.samplingPreset', 'Sampling preset')}
                </span>
                {activeSamplingPreset === 'custom' && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full ui-badge-accent">
                    {t('playground.samplingCustom', 'Custom')}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {PLAYGROUND_SAMPLING_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onApplySamplingPreset(preset)}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                      activeSamplingPreset === preset.id
                        ? 'bg-[var(--accent-soft-bg)] text-[var(--accent-text)] border-[var(--accent-soft-border)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                    }`}
                  >
                    {presetLabel(preset.id)}
                  </button>
                ))}
              </div>
            </div>

            {/* Temperature Slider + Input */}
            <div>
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
                  className="w-16 ui-input px-1.5 py-0.5 text-xs font-mono text-center"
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
                <span>0.0</span>
                <span>1.0</span>
                <span>2.0</span>
              </div>
            </div>

            {/* Unified Thinking Level Select */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="playground-thinking-level-select"
                  className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>{t('playground.thinkingLevel', 'Thinking level')}</span>
                </label>
              </div>
              <div className="relative">
                <select
                  id="playground-thinking-level-select"
                  data-testid="playground-thinking-level-select"
                  value={thinkingValue}
                  onChange={(e) =>
                    onChangeThinkingSetting(
                      applyThinkingLevelSetting(e.target.value as PlaygroundThinkingLevelSetting)
                    )
                  }
                  className="w-full ui-input appearance-none pr-8 py-1.5 text-xs font-sans cursor-pointer"
                >
                  <option value="off">{t('playground.thinkingOff', 'Off')}</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="xhigh">XHigh</option>
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
              <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                {t(
                  'playground.thinkingLevelTip',
                  'Controls whether chain-of-thought reasoning is enabled and its depth.'
                )}
              </p>
            </div>
          </div>

          {/* Tools Accordion (default OPEN) */}
          <div className="px-3.5 py-3">
            <button
              type="button"
              onClick={() => setIsToolsGroupOpen((prev) => !prev)}
              aria-expanded={isToolsGroupOpen}
              className="w-full flex items-center justify-between text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--accent-text)] transition-colors cursor-pointer py-0.5"
            >
              <span>{t('playground.tools', 'Tools')}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-200 ${
                  isToolsGroupOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isToolsGroupOpen && (
              <div className="pt-3 space-y-3">
                {/* Structured outputs */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <Braces className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                      <span className="text-xs text-[var(--text-primary)] truncate">
                        {t('playground.structuredOutputs', 'Structured outputs')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={onOpenSchemaModal}
                        className="px-1.5 py-0.5 rounded text-[11px] font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft-bg)] transition-colors cursor-pointer"
                      >
                        {t('playground.editSchema', 'Edit')}
                      </button>
                      <SettingsToggle
                        checked={structuredOutputEnabled}
                        onClick={onToggleStructuredOutput}
                        activeClass="bg-[var(--accent-fill)]"
                        ariaLabel={t('playground.structuredOutputs', 'Structured outputs')}
                      />
                    </div>
                  </div>
                  {hasInvalidSchema ? (
                    <div className="flex items-center gap-1 text-[10px] text-[var(--status-danger-text)] pl-5">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      <span className="truncate">{schemaError}</span>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)] pl-5 leading-snug">
                      {t('playground.structuredOutputsDesc', 'Constrain output to a JSON schema')}
                    </p>
                  )}
                </div>

                {/* Code execution */}
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="text-xs text-[var(--text-primary)] truncate">
                        {t('playground.codeExecution', 'Code execution')}
                      </span>
                    </div>
                    <SettingsToggle
                      checked={codeExecutionEnabled}
                      onClick={onToggleCodeExecution}
                      activeClass="bg-emerald-500"
                      ariaLabel={t('playground.codeExecution', 'Code execution')}
                    />
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] pl-5 leading-snug">
                    {t('playground.codeExecutionDesc', 'Let the model write and run code')}
                  </p>
                </div>

                {/* Grounding with Google Search */}
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                      <span className="text-xs text-[var(--text-primary)] truncate">
                        {t('playground.googleSearch', 'Google Search')}
                      </span>
                    </div>
                    <SettingsToggle
                      checked={searchEnabled}
                      onClick={onToggleSearch}
                      activeClass="bg-sky-500"
                      ariaLabel={t('playground.googleSearch', 'Google Search')}
                    />
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] pl-5 leading-snug">
                    {t('playground.googleSearchSource', 'Ground answers with live web search')}
                  </p>
                </div>

                {/* URL context */}
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span className="text-xs text-[var(--text-primary)] truncate">
                        {t('playground.urlContext', 'URL context')}
                      </span>
                    </div>
                    <SettingsToggle
                      checked={urlContextEnabled}
                      onClick={onToggleUrlContext}
                      activeClass="bg-indigo-500"
                      ariaLabel={t('playground.urlContext', 'URL context')}
                    />
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] pl-5 leading-snug">
                    {t('playground.urlContextDesc', 'Read and ground on referenced URLs')}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Advanced Settings Accordion (default COLLAPSED) */}
          <div className="px-3.5 py-3">
            <button
              type="button"
              onClick={onToggleAdvancedGroup}
              aria-expanded={isAdvancedGroupOpen}
              className="w-full flex items-center justify-between text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--accent-text)] transition-colors cursor-pointer py-0.5"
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
                {/* Output Length */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                      {t('playground.outputLengthLabel', 'Output length')}
                    </label>
                    <span className="text-xs font-mono tabular-nums text-[var(--accent-text)]">
                      {maxTokens}
                    </span>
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

                {/* Top-P */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                      {t('playground.topP', 'Top-P')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="1"
                      step="0.01"
                      value={topP}
                      onChange={(e) =>
                        onChangeTopP(Math.min(1, Math.max(0, parseFloat(e.target.value) || 0)))
                      }
                      className="w-16 ui-input px-1.5 py-0.5 text-xs font-mono text-center"
                    />
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={topP}
                    onChange={(e) => onChangeTopP(parseFloat(e.target.value))}
                    className="w-full accent-[var(--accent-fill)] cursor-pointer h-1.5 bg-zinc-200 dark:bg-zinc-700 rounded-lg"
                  />
                </div>

                {/* Top-K */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                      {t('playground.topK', 'Top-K')}
                    </label>
                    <span className="text-[10px] font-mono text-[var(--text-muted)]">1–100</span>
                  </div>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    value={topK}
                    onChange={(e) => {
                      const raw = parseInt(e.target.value, 10);
                      onChangeTopK(Number.isFinite(raw) ? Math.min(100, Math.max(1, raw)) : 40);
                    }}
                    className="w-full ui-input px-3 py-1.5 text-xs font-mono"
                  />
                </div>

                {/* Stop sequences chip input */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                    {t('playground.stopSequences', 'Stop sequences')}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={stopDraft}
                      onChange={(e) => setStopDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          handleAddStopSequence();
                        }
                      }}
                      placeholder={t(
                        'playground.stopSequencesPlaceholder',
                        'Add stop sequence & press Enter'
                      )}
                      className="flex-1 min-w-0 ui-input px-2.5 py-1.5 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={handleAddStopSequence}
                      disabled={!stopDraft.trim()}
                      className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 cursor-pointer shrink-0"
                      title={t('common.add', 'Add')}
                      aria-label={t('common.add', 'Add')}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {stopSequences.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {stopSequences.map((seq) => (
                        <span
                          key={seq}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-primary)] max-w-full"
                        >
                          <span className="truncate">{seq}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveStopSequence(seq)}
                            className="text-[var(--text-muted)] hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer shrink-0"
                        title={t('playground.stopSequencesRemove', 'Remove stop sequence {seq}', {
                          seq,
                        })}
                        aria-label={t('playground.stopSequencesRemove', 'Remove stop sequence {seq}', {
                          seq,
                        })}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Stream Toggle */}
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    {t('playground.streaming', 'Streaming')}
                  </span>
                  <SettingsToggle
                    checked={stream}
                    onClick={onToggleStream}
                    activeClass="bg-[var(--accent-fill)]"
                    ariaLabel={t('playground.streaming', 'Streaming')}
                  />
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
                      aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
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
