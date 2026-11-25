import React, { useState, useMemo, useRef } from 'react';
import {
  Shield,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  MessageSquare,
  AlertCircle,
  ChevronsUp,
  ChevronsDown,
} from 'lucide-react';
import MessageBubble, { ChatMessage, ParsedBlock } from './chat/MessageBubble';
import MarkdownContent from './chat/MarkdownContent';
import { useTranslation } from '../i18n/LanguageContext';
import { resolveConversationMessageRole } from '../utils/logPayloadHelpers';
import {
  parseContentToBlocks,
  parseGeminiPartsToBlocks,
  parseAssistantResponseToBlocks,
} from '../utils/conversationParserHelper';
export { parseContentToBlocks, parseGeminiPartsToBlocks, parseAssistantResponseToBlocks };

interface ConversationViewProps {
  log: any;
}

export default function ConversationView({ log }: ConversationViewProps) {
  const { t } = useTranslation();
  const [systemExpanded, setSystemExpanded] = useState(false);
  const [copiedSystem, setCopiedSystem] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const scrollToTop = () => {
    const scrollContainer = containerRef.current?.closest('.overflow-y-auto');
    if (scrollContainer) {
      scrollContainer.scrollTo({
        top: 0,
        behavior: 'smooth',
      });
    }
  };

  const scrollToBottom = () => {
    const scrollContainer = containerRef.current?.closest('.overflow-y-auto');
    if (scrollContainer) {
      scrollContainer.scrollTo({
        top: scrollContainer.scrollHeight,
        behavior: 'smooth',
      });
    }
  };

  // 解析并构建完整的对话消息流
  const { systemPrompt, conversationMessages } = useMemo(() => {
    if (!log) return { systemPrompt: '', conversationMessages: [] };

    const clientReq = log.clientRequest || {};
    const assistantRes = log.response;

    // 1. 提取 System Prompt (支持 Claude clientReq.system 或 Gemini clientReq.systemInstruction)
    let extractedSystem = '';
    if (clientReq.system) {
      if (typeof clientReq.system === 'string') {
        extractedSystem = clientReq.system;
      } else if (Array.isArray(clientReq.system)) {
        extractedSystem = clientReq.system
          .map((s: any) => (typeof s === 'string' ? s : s.text || ''))
          .join('\n\n');
      }
    } else if (clientReq.systemInstruction) {
      if (typeof clientReq.systemInstruction === 'string') {
        extractedSystem = clientReq.systemInstruction;
      } else if (
        clientReq.systemInstruction.parts &&
        Array.isArray(clientReq.systemInstruction.parts)
      ) {
        extractedSystem = clientReq.systemInstruction.parts
          .map((p: any) => p.text || '')
          .filter(Boolean)
          .join('\n\n');
      }
    }

    // 2. 解析客户端消息列表 (Claude client_req.messages 或 Gemini client_req.contents)
    const messages: ChatMessage[] = [];
    if (Array.isArray(clientReq.messages)) {
      clientReq.messages.forEach((msg: any) => {
        const role = resolveConversationMessageRole(msg.role);
        const blocks = parseContentToBlocks(msg.content);
        messages.push({ role, blocks, raw: msg });
      });
    } else if (Array.isArray(clientReq.contents)) {
      clientReq.contents.forEach((contentItem: any) => {
        const role = resolveConversationMessageRole(contentItem.role);
        const blocks = parseGeminiPartsToBlocks(contentItem.parts);
        messages.push({ role, blocks, raw: contentItem });
      });
    }

    // 3. 解析当前轮次助手的响应 (response / claude_res / gem_res) 并追加至末尾
    if (assistantRes) {
      const assistantBlocks = parseAssistantResponseToBlocks(assistantRes);
      if (assistantBlocks.length > 0) {
        messages.push({
          role: 'assistant',
          blocks: assistantBlocks,
          raw: assistantRes,
        });
      }
    }

    return { systemPrompt: extractedSystem, conversationMessages: messages };
  }, [log]);

  const handleCopySystem = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!systemPrompt) return;
    navigator.clipboard.writeText(systemPrompt);
    setCopiedSystem(true);
    setTimeout(() => setCopiedSystem(false), 2000);
  };

  if (!log) {
    return (
      <div className="flex flex-col items-center justify-center h-96 text-[var(--text-muted)] text-xs space-y-2 font-mono">
        <MessageSquare className="w-8 h-8 text-[var(--border-hover)]" />
        <span>
          {t('logs.selectPrompt', 'Select a log entry on the left to inspect conversation.')}
        </span>
      </div>
    );
  }

  if (conversationMessages.length === 0 && !systemPrompt) {
    return (
      <div className="flex flex-col items-center justify-center h-96 text-[var(--text-muted)] text-xs space-y-2 font-mono ui-card-sub rounded-2xl border border-[var(--border-subtle)] p-6">
        <AlertCircle className="w-8 h-8 text-amber-600/70 dark:text-amber-400/70" />
        <span className="text-[var(--text-primary)] font-semibold">
          {t('logs.noMessages', 'No conversation messages in this log.')}
        </span>
        <span className="text-[11px] text-[var(--text-secondary)] text-center max-w-sm">
          {t(
            'logs.noMessagesDesc',
            'This request might be a token count endpoint, models list, or did not supply standard conversation messages structure.'
          )}
        </span>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="flex flex-col space-y-4 pb-8 max-w-5xl mx-auto w-full min-w-0 relative"
    >
      {/* System Prompt Collapsible Card */}
      {systemPrompt && (
        <div className="rounded-2xl border border-indigo-200/80 dark:border-indigo-500/25 bg-indigo-50/40 dark:bg-indigo-950/15 overflow-hidden font-mono text-xs transition-all shadow-xs min-w-0">
          <div
            onClick={() => setSystemExpanded(!systemExpanded)}
            className="flex items-center justify-between px-3.5 py-2.5 bg-indigo-100/40 dark:bg-indigo-500/10 cursor-pointer hover:bg-indigo-100/70 dark:hover:bg-indigo-500/15 transition-colors select-none text-indigo-700 dark:text-indigo-300"
          >
            <div className="flex items-center space-x-2 min-w-0">
              {systemExpanded ? (
                <ChevronDown className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 shrink-0" />
              )}
              <Shield className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="font-semibold tracking-wide truncate">
                {t('logs.systemPrompt', 'System Prompt')}
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-200/50 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-200 border border-indigo-300/60 dark:border-indigo-500/30 font-mono shrink-0">
                {systemPrompt.length.toLocaleString()} chars
              </span>
            </div>

            <button
              onClick={handleCopySystem}
              className="flex items-center space-x-1 text-indigo-700/80 dark:text-indigo-300/80 hover:text-indigo-900 dark:hover:text-indigo-100 text-[10px] px-2 py-1 rounded-md bg-indigo-200/50 dark:bg-indigo-500/15 hover:bg-indigo-200/80 dark:hover:bg-indigo-500/25 transition-colors shrink-0 ml-2"
              title="Copy system prompt"
            >
              {copiedSystem ? (
                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>
                {copiedSystem ? t('logs.messageCopied', 'Copied!') : t('logs.copyMessage', 'Copy')}
              </span>
            </button>
          </div>

          {systemExpanded && (
            <div className="p-4 bg-[var(--code-bg)] border-t border-[var(--border-subtle)] text-[var(--code-text)] max-h-96 overflow-y-auto leading-relaxed min-w-0">
              <MarkdownContent content={systemPrompt} />
            </div>
          )}
        </div>
      )}

      {/* Messages Timeline */}
      <div className="space-y-4 pb-6 min-w-0 w-full">
        {conversationMessages.map((msg, idx) => (
          <MessageBubble key={idx} message={msg} />
        ))}
      </div>

      {/* Floating Scroll Navigation */}
      <div className="sticky bottom-4 self-end flex flex-col space-y-1.5 z-20 bg-[var(--bg-surface)]/85 backdrop-blur-xl p-1.5 rounded-2xl border border-[var(--border-subtle)] shadow-xl">
        <button
          onClick={scrollToTop}
          className="p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-all active:scale-95"
          title={t('logs.scrollToTop', '回到最前')}
        >
          <ChevronsUp className="w-4 h-4" />
        </button>
        <button
          onClick={scrollToBottom}
          className="p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-all active:scale-95"
          title={t('logs.scrollToBottom', '跳到最后')}
        >
          <ChevronsDown className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

// 辅助解析函数已迁移至 ../utils/conversationParserHelper 并在此模块头部统一导入与重导出
