import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown, { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Copy, Check, Download, ChevronDown } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import { splitStableMarkdownBlocks } from '../../utils/markdownStreamHelper';

export interface MarkdownContentProps {
  content: string;
  className?: string;
  isStreaming?: boolean;
}

const REMARK_PLUGINS = [remarkGfm];

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="text-base font-bold text-[var(--text-primary)] tracking-tight mt-3 mb-1.5 first:mt-0 pb-1 border-b border-[var(--border-subtle)] break-words">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-sm font-bold text-[var(--text-primary)] tracking-tight mt-3 mb-1.5 first:mt-0 break-words">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-[13px] font-semibold text-[var(--text-primary)] mt-2.5 mb-1 first:mt-0 break-words">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="text-xs font-semibold text-[var(--text-primary)] mt-2 mb-1 first:mt-0 break-words">
      {children}
    </h4>
  ),
  hr: () => <hr className="my-3 border-t border-[var(--border-subtle)]" />,
  strong: ({ children }) => (
    <strong className="font-semibold text-[var(--text-primary)]">{children}</strong>
  ),
  p: ({ children }) => (
    <p className="mb-2 last:mb-0 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
      {children}
    </p>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-[var(--accent-text)] hover:underline underline-offset-2 break-all"
    >
      {children}
    </a>
  ),
  ul: ({ children }) => (
    <ul className="list-disc list-inside space-y-1 my-2 ml-1 text-[var(--text-secondary)] min-w-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal list-inside space-y-1 my-2 ml-1 text-[var(--text-secondary)] min-w-0">
      {children}
    </ol>
  ),
  li: ({ children }) => (
    <li className="leading-normal break-words [overflow-wrap:anywhere]">{children}</li>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-blue-500/50 pl-3 my-2 text-[var(--text-secondary)] italic bg-blue-500/5 dark:bg-blue-950/20 py-1 rounded-r break-words [overflow-wrap:anywhere]">
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto overscroll-x-contain my-2 rounded-lg border border-[var(--border-subtle)] w-full max-w-full">
      <table className="w-full text-left text-xs border-collapse">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="bg-[var(--bg-surface-sub)] px-3 py-1.5 font-semibold text-[var(--text-primary)] border-b border-[var(--border-subtle)]">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-1.5 border-b border-[var(--border-subtle)] text-[var(--text-secondary)] break-words">
      {children}
    </td>
  ),
  code: ({ node: _node, inline, className, children, ...props }: any) => {
    const match = /language-([\w+-]+)/.exec(className || '');
    const lang = match ? match[1] : '';
    const codeString = String(children).replace(/\n$/, '');

    if (!inline && (lang || codeString.includes('\n'))) {
      return <CodeBlock language={lang} code={codeString} />;
    }
    return (
      <code
        className="px-1.5 py-0.5 rounded bg-[var(--bg-surface-sub)] text-blue-700 dark:text-blue-300 font-mono text-[11px] border border-[var(--border-subtle)] break-all"
        {...props}
      >
        {children}
      </code>
    );
  },
};

const MemoizedMarkdownBlock = React.memo<{ block: string }>(({ block }) => (
  <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
    {block}
  </ReactMarkdown>
));

function MarkdownContentInner({
  content,
  className = '',
  isStreaming = false,
}: MarkdownContentProps) {
  if (!isStreaming) {
    return (
      <div
        className={`text-[var(--text-primary)] text-xs leading-relaxed space-y-2 break-words min-w-0 [overflow-wrap:anywhere] ${className}`}
      >
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
          {content}
        </ReactMarkdown>
      </div>
    );
  }

  const { stableBlocks, activeBlock } = splitStableMarkdownBlocks(content);

  return (
    <div
      className={`text-[var(--text-primary)] text-xs leading-relaxed space-y-2 break-words min-w-0 [overflow-wrap:anywhere] ${className}`}
    >
      {stableBlocks.map((block, idx) => (
        <MemoizedMarkdownBlock key={idx} block={block} />
      ))}
      {activeBlock && (
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
          {activeBlock}
        </ReactMarkdown>
      )}
      <span className="streaming-cursor" aria-hidden="true" />
    </div>
  );
}

const MarkdownContent = React.memo(MarkdownContentInner);
export default MarkdownContent;

const LANGUAGE_EXT_MAP: Record<string, string> = {
  js: 'js',
  javascript: 'js',
  mjs: 'mjs',
  cjs: 'cjs',
  jsx: 'jsx',
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  py: 'py',
  python: 'py',
  go: 'go',
  golang: 'go',
  rs: 'rs',
  rust: 'rs',
  java: 'java',
  kt: 'kt',
  kotlin: 'kt',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  h: 'h',
  hpp: 'hpp',
  cs: 'cs',
  csharp: 'cs',
  rb: 'rb',
  ruby: 'rb',
  php: 'php',
  swift: 'swift',
  sh: 'sh',
  shell: 'sh',
  bash: 'sh',
  zsh: 'zsh',
  json: 'json',
  yaml: 'yaml',
  yml: 'yml',
  toml: 'toml',
  xml: 'xml',
  html: 'html',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  md: 'md',
  markdown: 'md',
  graphql: 'graphql',
  gql: 'graphql',
  dockerfile: 'dockerfile',
  csv: 'csv',
  ini: 'ini',
  env: 'env',
  txt: 'txt',
  text: 'txt',
};

function CodeBlock({ language, code }: { language: string; code: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2000);
  };

  const handleDownload = () => {
    const normalizedLang = language.trim().toLowerCase();
    const ext = LANGUAGE_EXT_MAP[normalizedLang] || 'txt';
    const filename = `snippet.${ext}`;
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  return (
    <div className="my-2.5 rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-[var(--code-bg)] font-mono text-xs shadow-sm dark:shadow-md w-full min-w-0">
      <div
        className={`flex items-center justify-between gap-2 px-3 py-1.5 bg-[var(--bg-surface-sub)] text-[11px] text-[var(--text-secondary)] ${
          collapsed ? '' : 'border-b border-[var(--border-subtle)]'
        }`}
      >
        <span className="font-semibold text-[var(--accent-text)] truncate">
          {language || 'code'}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors px-1.5 py-0.5 rounded"
            title={t('playground.downloadCodeBlock', 'Download')}
            aria-label={t('playground.downloadCodeBlock', 'Download')}
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors px-1.5 py-0.5 rounded"
            title="Copy code"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                <span className="text-emerald-700 dark:text-emerald-400 text-[10px]">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span className="text-[10px]">Copy</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-expanded={!collapsed}
            className="flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors p-0.5 rounded"
            title={
              collapsed
                ? t('playground.expandCodeBlock', 'Expand code')
                : t('playground.collapseCodeBlock', 'Collapse code')
            }
            aria-label={
              collapsed
                ? t('playground.expandCodeBlock', 'Expand code')
                : t('playground.collapseCodeBlock', 'Collapse code')
            }
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                collapsed ? '-rotate-90' : ''
              }`}
            />
          </button>
        </div>
      </div>
      {!collapsed && (
        <div className="p-3 overflow-x-auto overscroll-x-contain text-[11px] font-mono text-[var(--code-text)] leading-relaxed">
          <pre className="m-0 whitespace-pre">
            <code>{code}</code>
          </pre>
        </div>
      )}
    </div>
  );
}
