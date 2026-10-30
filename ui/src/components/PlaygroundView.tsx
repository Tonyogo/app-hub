import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Square,
  Sparkles,
  SlidersHorizontal,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Trash2,
  RotateCcw,
  Code2,
  Clock,
  AlertCircle,
  X,
  Sliders,
  Eye,
  EyeOff,
  User,
  Bot,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import {
  PLAYGROUND_DEFAULT_MODELS,
  PlaygroundChatTurn,
  PlaygroundRunSettings,
  PlaygroundProtocol,
  buildPlaygroundRequest,
  extractSseDataDelta,
  extractNonStreamResult,
  buildPlaygroundCurlCommand,
} from '../utils/playgroundChatHelper';
import { getInitialPlaygroundSettingsOpen } from '../utils/mobileViewportHelper';
import MarkdownContent from './chat/MarkdownContent';
import ThinkingBlock from './chat/ThinkingBlock';

export interface PlaygroundViewProps {
  adminKey?: string;
}

export const PlaygroundView: React.FC<PlaygroundViewProps> = ({ adminKey }) => {
  const { t } = useTranslation();

  // Model & protocol settings
  const [protocol, setProtocol] = useState<PlaygroundProtocol>('gemini');
  const [model, setModel] = useState<string>('gemini-pro-latest');
  const [isCustomModel, setIsCustomModel] = useState<boolean>(false);
  const [customModelName, setCustomModelName] = useState<string>('');
  const [thinkingEnabled, setThinkingEnabled] = useState<boolean>(false);
  const [stream, setStream] = useState<boolean>(true);
  const [temperature, setTemperature] = useState<number>(1.0);
  const [maxTokens, setMaxTokens] = useState<number>(8192);
  const [apiKey, setApiKey] = useState<string>('');
  const [showApiKey, setShowApiKey] = useState<boolean>(false);

  // Chat conversation state
  const [turns, setTurns] = useState<PlaygroundChatTurn[]>([]);
  const [inputPrompt, setInputPrompt] = useState<string>('');
  const [systemInstruction, setSystemInstruction] = useState<string>('');
  const [isSystemOpen, setIsSystemOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(() =>
    getInitialPlaygroundSettingsOpen()
  );
  const [isStreaming, setIsStreaming] = useState<boolean>(false);

  // UI feedback states
  const [copiedCurl, setCopiedCurl] = useState<boolean>(false);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const effectiveModel = isCustomModel ? customModelName.trim() || 'gemini-pro-latest' : model;

  const currentRunSettings: PlaygroundRunSettings = {
    protocol,
    model: effectiveModel,
    temperature,
    maxTokens,
    stream,
    thinkingEnabled,
    systemInstruction,
    apiKey,
    adminKey,
  };

  // Scroll to bottom during streaming or when new turns added
  useEffect(() => {
    if (isStreaming || turns.length > 0) {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [turns, isStreaming]);

  // Handle model change
  const handleSelectModel = (selected: string) => {
    setIsCustomModel(false);
    setModel(selected);
  };

  const handleSelectCustomModel = () => {
    setIsCustomModel(true);
    if (!customModelName && model) {
      setCustomModelName(model);
    }
  };

  // Stop active generation
  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsStreaming(false);
    }
  };

  // Clear all turns
  const handleClearChat = () => {
    if (isStreaming) {
      handleStop();
    }
    setTurns([]);
  };

  // Copy cURL command
  const handleCopyCurl = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8787';
    const curl = buildPlaygroundCurlCommand(origin, turns, currentRunSettings);
    navigator.clipboard.writeText(curl);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 2000);
  };

  // Copy individual turn content
  const handleCopyTurn = (turnId: string, content: string) => {
    navigator.clipboard.writeText(content);
    setCopiedTurnId(turnId);
    setTimeout(() => setCopiedTurnId(null), 2000);
  };

  // Delete a turn
  const handleDeleteTurn = (turnId: string) => {
    if (isStreaming) return;
    setTurns((prev) => prev.filter((t) => t.id !== turnId));
  };

  // Execute or send prompt
  const handleSend = async (overrideBaseTurns?: PlaygroundChatTurn[]) => {
    if (isStreaming) return;

    let baseTurns = overrideBaseTurns ?? turns;

    if (!overrideBaseTurns) {
      const trimmed = inputPrompt.trim();
      if (!trimmed) return;

      const userTurn: PlaygroundChatTurn = {
        id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        role: 'user',
        content: trimmed,
        timestamp: Date.now(),
      };
      baseTurns = [...turns, userTurn];
      setInputPrompt('');
    }

    const assistantTurnId = `asst-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const assistantTurn: PlaygroundChatTurn = {
      id: assistantTurnId,
      role: 'assistant',
      content: '',
      thinking: '',
      timestamp: Date.now(),
    };

    setTurns([...baseTurns, assistantTurn]);
    setIsStreaming(true);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    const req = buildPlaygroundRequest(baseTurns, currentRunSettings);
    const startTime = Date.now();

    try {
      const res = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: abortController.signal,
      });

      const latencyMs = Date.now() - startTime;
      const statusCode = res.status;

      if (!res.ok) {
        const errText = await res.text();
        setTurns((prev) =>
          prev.map((t) =>
            t.id === assistantTurnId
              ? {
                  ...t,
                  content: `HTTP ${res.status}: ${errText}`,
                  isError: true,
                  latencyMs,
                  statusCode,
                }
              : t
          )
        );
        setIsStreaming(false);
        return;
      }

      // Non-streaming response
      if (!stream) {
        const json = await res.json();
        const extracted = extractNonStreamResult(json, protocol);
        setTurns((prev) =>
          prev.map((t) =>
            t.id === assistantTurnId
              ? {
                  ...t,
                  content: extracted.text,
                  thinking: extracted.thinking || undefined,
                  inputTokens: extracted.inputTokens,
                  outputTokens: extracted.outputTokens,
                  latencyMs,
                  statusCode,
                }
              : t
          )
        );
        setIsStreaming(false);
        return;
      }

      // Streaming response
      if (!res.body) {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === assistantTurnId
              ? {
                  ...t,
                  content: 'Error: No response body received from server.',
                  isError: true,
                  latencyMs,
                  statusCode,
                }
              : t
          )
        );
        setIsStreaming(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let accumulatedText = '';
      let accumulatedThinking = '';
      let totalInputTokens: number | undefined;
      let totalOutputTokens: number | undefined;
      let sseBuffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        sseBuffer += chunk;

        const lines = sseBuffer.split(/\r?\n/);
        sseBuffer = lines.pop() ?? '';

        let updated = false;
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':')) continue;

          const delta = extractSseDataDelta(trimmed, protocol);
          if (delta.textDelta) {
            accumulatedText += delta.textDelta;
            updated = true;
          }
          if (delta.thinkingDelta) {
            accumulatedThinking += delta.thinkingDelta;
            updated = true;
          }
          if (delta.inputTokens !== undefined) {
            totalInputTokens = delta.inputTokens;
            updated = true;
          }
          if (delta.outputTokens !== undefined) {
            totalOutputTokens = delta.outputTokens;
            updated = true;
          }
        }

        if (updated) {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId
                ? {
                    ...t,
                    content: accumulatedText,
                    thinking: accumulatedThinking || undefined,
                    inputTokens: totalInputTokens,
                    outputTokens: totalOutputTokens,
                    latencyMs: Date.now() - startTime,
                    statusCode,
                  }
                : t
            )
          );
        }
      }

      // Final trailing chunk
      if (sseBuffer.trim() && !sseBuffer.trim().startsWith(':')) {
        const delta = extractSseDataDelta(sseBuffer.trim(), protocol);
        if (delta.textDelta) accumulatedText += delta.textDelta;
        if (delta.thinkingDelta) accumulatedThinking += delta.thinkingDelta;
        if (delta.inputTokens !== undefined) totalInputTokens = delta.inputTokens;
        if (delta.outputTokens !== undefined) totalOutputTokens = delta.outputTokens;
      }

      setTurns((prev) =>
        prev.map((t) =>
          t.id === assistantTurnId
            ? {
                ...t,
                content: accumulatedText,
                thinking: accumulatedThinking || undefined,
                inputTokens: totalInputTokens,
                outputTokens: totalOutputTokens,
                latencyMs: Date.now() - startTime,
                statusCode,
              }
            : t
        )
      );
    } catch (err: any) {
      if (err.name === 'AbortError') {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === assistantTurnId
              ? {
                  ...t,
                  latencyMs: Date.now() - startTime,
                }
              : t
          )
        );
      } else {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === assistantTurnId
              ? {
                  ...t,
                  content: `Error: ${err.message || String(err)}`,
                  isError: true,
                  latencyMs: Date.now() - startTime,
                }
              : t
          )
        );
      }
    } finally {
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  };

  // Regenerate last assistant turn
  const handleRegenerate = (asstIndex: number) => {
    if (isStreaming) return;
    const baseTurns = turns.slice(0, asstIndex);
    handleSend(baseTurns);
  };

  // Keyboard shortcut in composer
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  // Starter prompts
  const starterPrompts = [
    {
      title: '绝句创作',
      prompt: t('playground.starterPoem', '写一首关于边缘计算和分布式网关的五言绝句。'),
    },
    {
      title: '代码生成',
      prompt: t(
        'playground.starterCode',
        '用 TypeScript 实现一个支持重试与指数退避的 fetchWithRetry 包装器。'
      ),
    },
    {
      title: '架构对比',
      prompt: t(
        'playground.starterAnalysis',
        '分析 Google Gemini 与 Claude 在思维链推理及代码生成上的架构差异与权衡。'
      ),
    },
  ];

  return (
    <div className="relative flex-1 flex flex-row h-full min-h-0 bg-[var(--bg-canvas)] overflow-hidden rounded-xl border border-[var(--border-subtle)] shadow-sm">
      {/* Main Chat Column */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--bg-surface)]">
        {/* Top Header Bar */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] select-none shrink-0">
          <div className="flex items-center space-x-2 min-w-0">
            {/* Model Badge */}
            <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-mono text-xs font-medium border border-indigo-500/20 truncate">
              <Sparkles className="w-3.5 h-3.5 shrink-0 text-indigo-500" />
              <span className="truncate">{effectiveModel}</span>
            </div>

            {/* Protocol Badge */}
            <div className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono uppercase bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-[var(--border-subtle)]">
              {protocol === 'gemini' ? 'Gemini /v1beta' : 'Claude /v1'}
            </div>

            {/* System Instructions Toggle */}
            <button
              onClick={() => setIsSystemOpen(!isSystemOpen)}
              className={`flex items-center space-x-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors border ${
                systemInstruction.trim() || isSystemOpen
                  ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                  : 'bg-black/[0.03] dark:bg-white/[0.04] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
              }`}
              title={t('playground.systemInstructions', 'System Instructions')}
            >
              <span>{t('playground.systemInstructions', 'System Instructions')}</span>
              {systemInstruction.trim() && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
              )}
              {isSystemOpen ? (
                <ChevronDown className="w-3.5 h-3.5 shrink-0 ml-0.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 shrink-0 ml-0.5" />
              )}
            </button>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center space-x-1.5 shrink-0">
            {/* Get Code (cURL) */}
            <button
              onClick={handleCopyCurl}
              className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-black/[0.03] dark:bg-white/[0.04] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] border border-[var(--border-subtle)] transition-colors active:scale-95"
              title="Get Code (cURL)"
            >
              {copiedCurl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400 font-mono text-[11px]">
                    {t('playground.copied', 'Copied!')}
                  </span>
                </>
              ) : (
                <>
                  <Code2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>{t('playground.getCode', 'Get Code')}</span>
                </>
              )}
            </button>

            {/* Clear Chat */}
            {turns.length > 0 && (
              <button
                onClick={handleClearChat}
                className="flex items-center space-x-1 px-2.5 py-1 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-500/10 hover:bg-rose-500/15 border border-rose-500/20 transition-colors active:scale-95"
                title={t('playground.clearChat', 'Clear Chat')}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('playground.clearChat', 'Clear Chat')}</span>
              </button>
            )}

            {/* Toggle Run Settings Sidebar */}
            <button
              onClick={() => setIsSettingsOpen(!isSettingsOpen)}
              className={`p-1.5 rounded-lg border transition-colors ${
                isSettingsOpen
                  ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30'
                  : 'bg-black/[0.03] dark:bg-white/[0.04] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
              }`}
              title={t('playground.runSettings', 'Run Settings')}
            >
              <Sliders className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Collapsible System Instructions Bar */}
        {isSystemOpen && (
          <div className="p-3 border-b border-[var(--border-subtle)] bg-amber-500/[0.03] dark:bg-amber-500/[0.02] shrink-0 transition-all">
            <div className="flex items-center justify-between mb-1.5 text-xs text-amber-800 dark:text-amber-300 font-medium">
              <span className="flex items-center space-x-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                <span>{t('playground.systemInstructions', 'System Instructions')}</span>
              </span>
              <button
                onClick={() => setIsSystemOpen(false)}
                className="text-amber-700/60 dark:text-amber-400/60 hover:text-amber-900 dark:hover:text-amber-200 text-[11px]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <textarea
              value={systemInstruction}
              onChange={(e) => setSystemInstruction(e.target.value)}
              placeholder={t(
                'playground.systemInstructionsPlaceholder',
                'Optional system instructions to direct model behavior...'
              )}
              rows={2}
              className="w-full text-xs font-mono rounded-lg border border-amber-500/25 bg-[var(--bg-surface)] p-2.5 text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-amber-500 focus:border-amber-500 resize-none transition-all leading-relaxed"
            />
          </div>
        )}

        {/* Chat Stream Canvas */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-5 min-h-0">
          {turns.length === 0 ? (
            /* Empty State Canvas */
            <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto px-4 py-8 select-none">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-3 shadow-inner">
                <Sparkles className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-1">
                {t('playground.aiStudioTitle', 'AI Studio Chat Workbench')}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] max-w-md mb-6 leading-relaxed">
                {t(
                  'playground.aiStudioSubtitle',
                  'Google AI Studio style interactive multi-turn chat and prototyping workbench'
                )}
              </p>

              {/* Model quick select pills */}
              <div className="flex flex-wrap items-center justify-center gap-2 mb-6">
                {PLAYGROUND_DEFAULT_MODELS.map((m) => (
                  <button
                    key={m}
                    onClick={() => handleSelectModel(m)}
                    className={`px-3 py-1.5 rounded-full text-xs font-mono font-medium border transition-all ${
                      model === m && !isCustomModel
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                        : 'bg-[var(--bg-surface-sub)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-indigo-500/40 hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              {/* Clickable Starter Prompts */}
              <div className="w-full grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-left">
                {starterPrompts.map((s, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      setInputPrompt(s.prompt);
                      textareaRef.current?.focus();
                    }}
                    className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] hover:border-indigo-500/30 hover:bg-indigo-500/[0.04] transition-all group cursor-pointer text-left flex flex-col justify-between"
                  >
                    <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 mb-1">
                      {s.title}
                    </span>
                    <span className="text-xs text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] line-clamp-3 leading-relaxed">
                      {s.prompt}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Multi-turn Chat Conversation */
            <>
              {turns.map((turn, index) => {
                const isUser = turn.role === 'user';
                const isLastAssistant =
                  !isUser &&
                  (index === turns.length - 1 ||
                    (index === turns.length - 2 && turns[turns.length - 1].role === 'user'));

                return (
                  <div
                    key={turn.id}
                    className={`flex flex-col rounded-xl p-4 transition-all border ${
                      isUser
                        ? 'bg-black/[0.02] dark:bg-white/[0.02] border-[var(--border-subtle)] ml-auto max-w-3xl w-full'
                        : turn.isError
                          ? 'bg-rose-500/[0.04] dark:bg-rose-500/[0.06] border-rose-500/30 w-full'
                          : 'bg-[var(--bg-surface-sub)] border-[var(--border-subtle)] w-full'
                    }`}
                  >
                    {/* Turn Header */}
                    <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--border-subtle)]/60 text-xs">
                      <div className="flex items-center space-x-2">
                        <div
                          className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                            isUser
                              ? 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                              : 'bg-indigo-500 text-white'
                          }`}
                        >
                          {isUser ? (
                            <User className="w-3.5 h-3.5" />
                          ) : (
                            <Bot className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <span className="font-semibold text-[var(--text-primary)]">
                          {isUser
                            ? t('playground.userRole', 'User')
                            : t('playground.modelRole', 'Model')}
                        </span>
                      </div>

                      {/* Badges & Actions */}
                      <div className="flex items-center space-x-2">
                        {/* Token usage badge */}
                        {(turn.inputTokens !== undefined || turn.outputTokens !== undefined) && (
                          <span className="text-[10px] font-mono text-[var(--text-muted)] bg-black/[0.04] dark:bg-white/[0.05] px-2 py-0.5 rounded">
                            {turn.inputTokens ?? 0} in / {turn.outputTokens ?? 0} out
                          </span>
                        )}

                        {/* Latency badge */}
                        {turn.latencyMs !== undefined && (
                          <span className="flex items-center space-x-1 text-[10px] font-mono text-[var(--text-muted)] bg-black/[0.04] dark:bg-white/[0.05] px-2 py-0.5 rounded">
                            <Clock className="w-3 h-3 text-slate-400" />
                            <span>{turn.latencyMs}ms</span>
                          </span>
                        )}

                        {/* Status code badge */}
                        {turn.statusCode !== undefined && (
                          <span
                            className={`text-[10px] font-mono font-medium px-1.5 py-0.5 rounded ${
                              turn.statusCode >= 200 && turn.statusCode < 300
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                            }`}
                          >
                            {turn.statusCode}
                          </span>
                        )}

                        {/* Copy button */}
                        <button
                          onClick={() => handleCopyTurn(turn.id, turn.content)}
                          className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.05] transition-colors"
                          title={t('playground.copyTurn', 'Copy')}
                        >
                          {copiedTurnId === turn.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {/* Regenerate button (Assistant only) */}
                        {!isUser && isLastAssistant && !isStreaming && (
                          <button
                            onClick={() => handleRegenerate(index)}
                            className="p-1 rounded text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-black/[0.05] dark:hover:bg-white/[0.05] transition-colors"
                            title={t('playground.regenerate', 'Regenerate')}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* Delete turn button */}
                        {!isStreaming && (
                          <button
                            onClick={() => handleDeleteTurn(turn.id)}
                            className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-black/[0.05] dark:hover:bg-white/[0.05] transition-colors"
                            title={t('playground.deleteTurn', 'Delete')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Turn Body */}
                    <div className="text-xs leading-relaxed break-words min-w-0">
                      {/* Collapsible Thinking Block */}
                      {turn.thinking ? (
                        <div className="mb-2">
                          <ThinkingBlock thinking={turn.thinking} defaultExpanded={false} />
                        </div>
                      ) : null}

                      {/* Content Markdown / Error */}
                      {turn.isError ? (
                        <div className="flex items-start space-x-2 text-rose-600 dark:text-rose-400 font-mono text-xs p-2 rounded bg-rose-500/10 border border-rose-500/20 whitespace-pre-wrap break-all">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{turn.content}</span>
                        </div>
                      ) : turn.content ? (
                        <MarkdownContent content={turn.content} />
                      ) : isStreaming && index === turns.length - 1 ? (
                        <div className="flex items-center space-x-2 py-2 text-slate-400 text-xs font-mono">
                          <span className="w-2 h-2 rounded-full bg-indigo-500 animate-ping shrink-0" />
                          <span>{t('playground.sending', 'Generating response...')}</span>
                        </div>
                      ) : (
                        <span className="text-slate-400 italic text-xs">
                          {t('playground.noContent', 'No content')}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              <div ref={chatBottomRef} />
            </>
          )}
        </div>

        {/* Bottom Prompt Composer */}
        <div className="p-3 sm:p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]/50 shrink-0">
          <div className="flex flex-col bg-[var(--bg-surface)] rounded-xl border border-[var(--border-subtle)] shadow-xs focus-within:border-indigo-500/50 focus-within:ring-1 focus-within:ring-indigo-500/30 transition-all">
            <textarea
              ref={textareaRef}
              value={inputPrompt}
              onChange={(e) => setInputPrompt(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t(
                'playground.promptPlaceholder',
                'Type your message... (Shift + Enter for new line, Enter to send)'
              )}
              rows={2}
              className="w-full text-xs p-3 bg-transparent text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none resize-none min-h-[64px] max-h-48 leading-relaxed font-sans"
            />

            <div className="flex items-center justify-between px-3 py-2 border-t border-[var(--border-subtle)]/40 bg-[var(--bg-surface-sub)]/30 rounded-b-xl select-none">
              <span className="text-[11px] text-[var(--text-muted)] font-mono hidden sm:inline">
                Shift + Enter for newline
              </span>

              <div className="flex items-center space-x-2 ml-auto">
                {isStreaming ? (
                  <button
                    onClick={handleStop}
                    className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 transition-colors shadow-sm active:scale-95"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>{t('playground.stop', 'Stop')}</span>
                  </button>
                ) : (
                  <button
                    onClick={() => handleSend()}
                    disabled={!inputPrompt.trim()}
                    className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm active:scale-95"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t('playground.run', 'Run')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Run Settings Sidebar / Mobile Overlay Drawer */}
      {isSettingsOpen && (
        <>
          {/* Mobile-only backdrop */}
          <div
            className="fixed inset-0 top-12 bg-black/40 backdrop-blur-[1px] z-20 md:hidden"
            onClick={() => setIsSettingsOpen(false)}
          />

          <div className="fixed right-0 top-12 bottom-0 z-30 w-72 max-w-[85vw] shadow-2xl md:static md:w-80 md:shadow-none md:z-auto border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col shrink-0 h-full overflow-y-auto select-none">
            {/* Sidebar Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-sub)]">
              <div className="flex items-center space-x-2">
                <SlidersHorizontal className="w-4 h-4 text-indigo-500" />
                <span className="font-semibold text-xs text-[var(--text-primary)]">
                  {t('playground.runSettings', 'Run Settings')}
                </span>
              </div>
              <button
                onClick={() => setIsSettingsOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                title="Close settings"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-5 flex-1 overflow-y-auto">
              {/* Model Selection */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-2">
                  {t('playground.model', 'Model')}
                </label>
                <div className="space-y-1.5 mb-2">
                  {PLAYGROUND_DEFAULT_MODELS.map((m) => (
                    <button
                      key={m}
                      onClick={() => handleSelectModel(m)}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs font-mono transition-all border flex items-center justify-between ${
                        model === m && !isCustomModel
                          ? 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/40 font-medium'
                          : 'bg-[var(--bg-surface-sub)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-indigo-500/30'
                      }`}
                    >
                      <span>{m}</span>
                      {model === m && !isCustomModel && (
                        <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0 ml-1.5" />
                      )}
                    </button>
                  ))}

                  {/* Custom Model Card */}
                  <button
                    onClick={handleSelectCustomModel}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs font-mono transition-all border flex items-center justify-between ${
                      isCustomModel
                        ? 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/40 font-medium'
                        : 'bg-[var(--bg-surface-sub)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-indigo-500/30'
                    }`}
                  >
                    <span>{t('playground.customModel', 'Custom Model')}</span>
                    {isCustomModel && (
                      <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0 ml-1.5" />
                    )}
                  </button>
                </div>

                {isCustomModel && (
                  <input
                    type="text"
                    value={customModelName}
                    onChange={(e) => setCustomModelName(e.target.value)}
                    placeholder={t(
                      'playground.customModelPlaceholder',
                      'Enter model ID, e.g. gemini-2.5-pro'
                    )}
                    className="w-full text-xs font-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] px-3 py-2 text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                )}
              </div>

              {/* Protocol Switcher */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-2">
                  {t('playground.protocol', 'API Protocol')}
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[var(--bg-surface-sub)] border border-[var(--border-subtle)]">
                  <button
                    onClick={() => setProtocol('gemini')}
                    className={`py-1.5 px-2 rounded-md text-xs font-mono font-medium transition-all ${
                      protocol === 'gemini'
                        ? 'bg-[var(--bg-surface)] text-indigo-600 dark:text-indigo-400 shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Gemini /v1beta
                  </button>
                  <button
                    onClick={() => setProtocol('claude')}
                    className={`py-1.5 px-2 rounded-md text-xs font-mono font-medium transition-all ${
                      protocol === 'claude'
                        ? 'bg-[var(--bg-surface)] text-indigo-600 dark:text-indigo-400 shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Claude /v1
                  </button>
                </div>
              </div>

              {/* Thinking Mode Toggle */}
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center space-x-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      <span>{t('playground.thinkingMode', 'Thinking Mode')}</span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {t('playground.thinkingModeDesc', 'Include chain-of-thought reasoning')}
                    </div>
                  </div>
                  <button
                    onClick={() => setThinkingEnabled(!thinkingEnabled)}
                    className={`w-10 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 ease-in-out shrink-0 ${
                      thinkingEnabled ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <div
                      className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ease-in-out ${
                        thinkingEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Stream Toggle */}
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      {t('playground.streaming', 'Streaming')}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {t('playground.streamingDesc', 'Real-time SSE token stream')}
                    </div>
                  </div>
                  <button
                    onClick={() => setStream(!stream)}
                    className={`w-10 h-5 flex items-center rounded-full p-0.5 transition-colors duration-200 ease-in-out shrink-0 ${
                      stream ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <div
                      className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ease-in-out ${
                        stream ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Temperature Slider */}
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">
                    {t('playground.temperature', 'Temperature')}
                  </label>
                  <span className="text-xs font-mono font-medium text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 px-1.5 py-0.5 rounded">
                    {temperature.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="2"
                  step="0.1"
                  value={temperature}
                  onChange={(e) => setTemperature(parseFloat(e.target.value))}
                  className="w-full accent-indigo-600 cursor-pointer h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg"
                />
                <div className="flex justify-between text-[10px] text-[var(--text-muted)] font-mono mt-1">
                  <span>0.0 (Precise)</span>
                  <span>1.0</span>
                  <span>2.0 (Creative)</span>
                </div>
              </div>

              {/* Max Output Tokens */}
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">
                    {t('playground.maxTokens', 'Max Output Tokens')}
                  </label>
                  <span className="text-xs font-mono font-medium text-indigo-600 dark:text-indigo-400">
                    {maxTokens}
                  </span>
                </div>
                <input
                  type="number"
                  min="256"
                  max="65536"
                  step="256"
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(parseInt(e.target.value, 10) || 8192)}
                  className="w-full text-xs font-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] px-3 py-2 text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              {/* Custom API Key */}
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">
                    {t('playground.customApiKey', 'Custom API Key')}
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowApiKey(!showApiKey)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs"
                  >
                    {showApiKey ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={t(
                      'playground.customApiKeyPlaceholder',
                      'Leave empty to use admin key or pool'
                    )}
                    className="w-full text-xs font-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-sub)] px-3 py-2 text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <p className="text-[10px] text-[var(--text-muted)] mt-1 leading-relaxed">
                  {t(
                    'playground.customApiKeyDesc',
                    'Optional override. Falls back to configured admin secret or upstream pool.'
                  )}
                </p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default PlaygroundView;
