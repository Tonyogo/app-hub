import React, { useState } from 'react';
import { User, Sparkles, Copy, Check, FileText, Image as ImageIcon, Shield } from 'lucide-react';
import MarkdownContent from './MarkdownContent';
import ThinkingBlock from './ThinkingBlock';
import ToolCallCard from './ToolCallCard';
import { useTranslation } from '../../i18n/LanguageContext';

export interface ParsedBlock {
  type: 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'image' | 'document' | 'unknown';
  text?: string;
  thinking?: string;
  toolName?: string;
  toolId?: string;
  toolInput?: any;
  toolResult?: any;
  isError?: boolean;
  mediaType?: string;
  data?: string;
  url?: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  blocks: ParsedBlock[];
  raw?: any;
}

export default function MessageBubble({ message }: { message: ChatMessage }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const isUser = message.role === 'user';
  const isSystem = message.role === 'system';
  const isRightAligned = isUser || isSystem;

  const extractPlainText = () => {
    return message.blocks
      .map((b) => {
        if (b.type === 'text') return b.text;
        if (b.type === 'thinking') {
          return typeof b.thinking === 'string' && b.thinking.trim()
            ? `[Thinking: ${b.thinking}]`
            : '';
        }
        if (b.type === 'tool_use')
          return `[Tool Use: ${b.toolName} - ${JSON.stringify(b.toolInput)}]`;
        if (b.type === 'tool_result')
          return `[Tool Result: ${b.toolName || b.toolId} - ${JSON.stringify(b.toolResult)}]`;
        return '';
      })
      .filter(Boolean)
      .join('\n\n');
  };

  const handleCopyMessage = () => {
    const text = extractPlainText();
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className={`flex flex-col mb-5 w-full min-w-0 group ${isRightAligned ? 'items-end' : 'items-start'}`}
    >
      {/* Role Header */}
      <div
        className={`flex items-center space-x-2 text-xs font-mono select-none mb-1.5 ${
          isRightAligned ? 'flex-row-reverse space-x-reverse' : ''
        }`}
      >
        <div
          className={`w-6 h-6 rounded-lg flex items-center justify-center border shadow-xs ${
            isRightAligned
              ? 'bg-[var(--accent-soft-bg)] border-[var(--accent-soft-border)] text-[var(--accent-text)]'
              : 'bg-purple-50 dark:bg-purple-500/15 border-purple-200 dark:border-purple-500/30 text-purple-700 dark:text-purple-400'
          }`}
        >
          {isSystem ? (
            <Shield className="w-3.5 h-3.5" />
          ) : isUser ? (
            <User className="w-3.5 h-3.5" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
        </div>
        <span
          className={`font-semibold tracking-wide ${isRightAligned ? 'text-[var(--accent-text)]' : 'text-purple-700 dark:text-purple-300'}`}
        >
          {isSystem
            ? t('logs.system', 'System')
            : isUser
              ? t('logs.user', 'User')
              : t('logs.assistant', 'Claude Assistant')}
        </span>

        <button
          onClick={handleCopyMessage}
          className="opacity-70 md:opacity-0 md:group-hover:opacity-100 transition-opacity text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 rounded-md hover:bg-[var(--bg-surface-hover)]"
          title={t('logs.copyMessage', 'Copy message')}
        >
          {copied ? (
            <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
        </button>
      </div>

      {/* Bubble Container */}
      <div
        className={`rounded-2xl p-4 sm:p-5 border transition-all min-w-0 ${
          isRightAligned
            ? 'w-fit max-w-[92%] sm:max-w-[85%] bg-blue-50 dark:bg-blue-950/35 border-blue-200 dark:border-blue-500/25 rounded-tr-sm text-[var(--text-primary)] shadow-xs selection:bg-blue-600 selection:text-white'
            : 'w-full bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--border-hover)] rounded-tl-sm text-[var(--text-primary)] shadow-xs'
        }`}
      >
        <div className="space-y-3 min-w-0">
          {message.blocks.map((block, idx) => {
            switch (block.type) {
              case 'thinking':
                return (
                  <ThinkingBlock
                    key={idx}
                    thinking={typeof block.thinking === 'string' ? block.thinking : ''}
                  />
                );

              case 'text':
                return <MarkdownContent key={idx} content={block.text || ''} />;

              case 'tool_use':
                return (
                  <ToolCallCard
                    key={idx}
                    type="call"
                    name={block.toolName || 'tool'}
                    id={block.toolId}
                    content={block.toolInput}
                  />
                );

              case 'tool_result':
                return (
                  <ToolCallCard
                    key={idx}
                    type="result"
                    name={block.toolName || block.toolId || 'tool_result'}
                    id={block.toolId}
                    content={block.toolResult}
                    isError={block.isError}
                  />
                );

              case 'image':
                return (
                  <div
                    key={idx}
                    className="my-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] p-2 inline-block"
                  >
                    <div className="flex items-center space-x-1.5 text-[10px] text-[var(--text-secondary)] font-mono mb-1.5">
                      <ImageIcon className="w-3 h-3 text-[var(--accent-text)]" />
                      <span>Image ({block.mediaType || 'image'})</span>
                    </div>
                    {block.url ? (
                      <img
                        src={block.url}
                        alt="Attachment"
                        className="max-w-md max-h-80 rounded-lg object-contain"
                      />
                    ) : block.data ? (
                      <img
                        src={`data:${block.mediaType || 'image/jpeg'};base64,${block.data}`}
                        alt="Attachment"
                        className="max-w-md max-h-80 rounded-lg object-contain"
                      />
                    ) : null}
                  </div>
                );

              case 'document':
                return (
                  <div
                    key={idx}
                    className="my-2 p-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] flex items-center space-x-2 text-xs font-mono text-[var(--code-text)]"
                  >
                    <FileText className="w-4 h-4 text-purple-500 dark:text-purple-400" />
                    <span>Document Attachment ({block.mediaType || 'application/pdf'})</span>
                  </div>
                );

              default:
                return (
                  <div
                    key={idx}
                    className="text-xs font-mono text-[var(--code-text)] bg-[var(--code-bg)] border border-[var(--border-subtle)] p-2 rounded-lg w-full min-w-0"
                  >
                    <pre className="overflow-x-auto overscroll-x-contain m-0">
                      {JSON.stringify(block, null, 2)}
                    </pre>
                  </div>
                );
            }
          })}
        </div>
      </div>
    </div>
  );
}
