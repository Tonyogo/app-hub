import React, { useState, useMemo, useEffect } from 'react';
import { ChevronRight, ChevronDown, Copy, Check, ChevronsUpDown } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';

export interface JsonTreeExpandCommand {
  action: 'expandAll' | 'collapseAll';
  version: number;
}

export interface JsonTreeViewProps {
  data: unknown;
  initialExpandedDepth?: number;
  hideHeader?: boolean;
  expandCommand?: JsonTreeExpandCommand;
}

interface JsonNodeProps {
  name?: string;
  value: unknown;
  depth?: number;
  isLast?: boolean;
  path?: string;
  expandedKeys: Set<string>;
  toggleKey: (path: string) => void;
}

export function JsonNode({
  name,
  value,
  depth = 0,
  isLast = true,
  path = '',
  expandedKeys,
  toggleKey,
}: JsonNodeProps) {
  const isObject = value !== null && typeof value === 'object';
  const isArray = Array.isArray(value);
  const isExpanded = expandedKeys.has(path);

  if (!isObject) {
    let valueColor = 'text-emerald-700 dark:text-emerald-400'; // string default
    let displayValue = JSON.stringify(value);

    if (typeof value === 'number') {
      valueColor = 'text-sky-700 dark:text-sky-400 font-semibold';
    } else if (typeof value === 'boolean') {
      valueColor = 'text-amber-700 dark:text-amber-400 font-semibold';
    } else if (value === null) {
      valueColor = 'text-[var(--text-muted)] italic';
      displayValue = 'null';
    } else if (value === undefined) {
      valueColor = 'text-[var(--text-muted)] italic';
      displayValue = 'undefined';
    }

    return (
      <div className="font-mono text-[11px] leading-relaxed flex items-center justify-between hover:bg-[var(--bg-surface-hover)] px-1.5 py-0.5 rounded transition-colors">
        <div className="flex items-start space-x-1.5 min-w-0 pr-2">
          {name && (
            <span className="text-indigo-700 dark:text-indigo-300 font-semibold shrink-0 select-none">
              "{name}":
            </span>
          )}
          <span className={`break-all ${valueColor}`}>{displayValue}</span>
          {!isLast && <span className="text-[var(--text-muted)] select-none">,</span>}
        </div>
      </div>
    );
  }

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  const itemCount = keys.length;
  const bracketOpen = isArray ? '[' : '{';
  const bracketClose = isArray ? ']' : '}';

  return (
    <div className="font-mono text-[11px] leading-relaxed">
      <div
        onClick={() => toggleKey(path)}
        className="flex items-center justify-between cursor-pointer hover:bg-[var(--bg-surface-hover)] px-1.5 py-0.5 rounded select-none transition-colors"
      >
        <div className="flex items-center space-x-1.5 min-w-0 pr-2">
          <span className="text-[var(--text-muted)] hover:text-[var(--text-primary)] w-3.5 h-3.5 flex items-center justify-center shrink-0 transition-transform">
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-[var(--accent-text)]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]" />
            )}
          </span>
          {name && (
            <span className="text-indigo-700 dark:text-indigo-300 font-semibold shrink-0">
              "{name}":
            </span>
          )}
          <span className="text-[var(--text-muted)] text-[10px]">
            {isArray ? `Array(${itemCount})` : `Object`}
          </span>
          {!isExpanded && (
            <span className="text-[var(--text-muted)] font-mono">
              {bracketOpen} ... {bracketClose}
              {!isLast && <span className="text-[var(--text-muted)]">,</span>}
            </span>
          )}
        </div>
      </div>

      {isExpanded && (
        <div className="pl-3.5 border-l border-indigo-500/20 ml-2 my-0.5 space-y-0.5">
          {keys.map((key, index) => {
            const childPath = path ? (isArray ? `${path}[${key}]` : `${path}.${key}`) : key;
            return (
              <JsonNode
                key={key}
                name={isArray ? undefined : key}
                value={record[key]}
                depth={depth + 1}
                isLast={index === keys.length - 1}
                path={childPath}
                expandedKeys={expandedKeys}
                toggleKey={toggleKey}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

// Collect all expandable object / array paths up to a given max depth
function collectPaths(
  obj: unknown,
  maxDepth: number,
  currentDepth = 0,
  currentPath = ''
): string[] {
  if (obj === null || typeof obj !== 'object' || currentDepth >= maxDepth) {
    return [];
  }
  const paths: string[] = [];
  if (currentPath !== '') {
    paths.push(currentPath);
  } else {
    paths.push('root');
  }

  const isArray = Array.isArray(obj);
  const record = obj as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const nextPath =
      currentPath === ''
        ? isArray
          ? `[${key}]`
          : key
        : isArray
          ? `${currentPath}[${key}]`
          : `${currentPath}.${key}`;
    paths.push(...collectPaths(record[key], maxDepth, currentDepth + 1, nextPath));
  }
  return paths;
}

export default function JsonTreeView({
  data,
  initialExpandedDepth = 1,
  hideHeader = false,
  expandCommand,
}: JsonTreeViewProps) {
  const { t } = useTranslation();
  // Compute initial paths based on initialExpandedDepth
  const defaultExpanded = useMemo(() => {
    const paths = collectPaths(data, initialExpandedDepth);
    return new Set(paths);
  }, [data, initialExpandedDepth]);

  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(defaultExpanded);
  const [copiedAll, setCopiedAll] = useState(false);

  // Sync state if data changes
  useEffect(() => {
    setExpandedKeys(new Set(collectPaths(data, initialExpandedDepth)));
  }, [data, initialExpandedDepth]);

  // Handle external expand/collapse commands
  useEffect(() => {
    if (!expandCommand || expandCommand.version === 0) return;
    if (expandCommand.action === 'expandAll') {
      setExpandedKeys(new Set(collectPaths(data, 50)));
    } else if (expandCommand.action === 'collapseAll') {
      setExpandedKeys(new Set());
    }
  }, [expandCommand, data]);

  if (data === undefined || data === null) {
    return <div className="text-[var(--text-muted)] text-xs italic font-mono p-3">null</div>;
  }

  const toggleKey = (path: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const handleExpandAll = () => {
    const allPaths = collectPaths(data, 50);
    setExpandedKeys(new Set(allPaths));
  };

  const handleCollapseAll = () => {
    setExpandedKeys(new Set());
  };

  const handleCopyAll = () => {
    try {
      navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1500);
    } catch {
      // fallback
    }
  };

  return (
    <div
      className={`h-full flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--code-bg)] ${
        hideHeader ? '' : 'rounded-xl border border-[var(--border-subtle)]'
      }`}
    >
      {/* Action Toolbar Header (only when hideHeader is false) */}
      {!hideHeader && (
        <div className="flex items-center justify-between px-3 py-1.5 bg-[var(--bg-surface-sub)] border-b border-[var(--border-subtle)] select-none text-[11px] shrink-0">
          <div className="flex items-center space-x-1.5 text-[var(--text-secondary)]">
            <ChevronsUpDown className="w-3.5 h-3.5 text-[var(--accent-text)]" />
            <span className="font-mono text-[10px] text-[var(--text-primary)] font-semibold">
              {t('logs.jsonInspector', 'JSON 检查器')}
            </span>
          </div>
          <div className="flex items-center space-x-1">
            <button
              onClick={handleExpandAll}
              className="px-2 py-0.5 rounded ui-btn-secondary text-[10px] transition-colors"
              title="Expand all nodes"
            >
              {t('logs.expandAll', '全部展开')}
            </button>
            <button
              onClick={handleCollapseAll}
              className="px-2 py-0.5 rounded ui-btn-secondary text-[10px] transition-colors"
              title="Collapse all nodes"
            >
              {t('logs.collapseAll', '全部折叠')}
            </button>
            <button
              onClick={handleCopyAll}
              className="px-2 py-0.5 rounded ui-btn-secondary text-[10px] flex items-center space-x-1 transition-colors ml-1"
              title="Copy full JSON"
            >
              {copiedAll ? (
                <>
                  <Check className="w-2.5 h-2.5 text-emerald-700 dark:text-emerald-400" />
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {t('logs.copied', '已复制')}
                  </span>
                </>
              ) : (
                <>
                  <Copy className="w-2.5 h-2.5" />
                  <span>{t('logs.copy', '复制 JSON')}</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* JSON Tree Viewport */}
      <div className="flex-1 min-h-0 overflow-auto p-3">
        <JsonNode
          value={data}
          depth={0}
          path="root"
          expandedKeys={expandedKeys}
          toggleKey={toggleKey}
        />
      </div>
    </div>
  );
}
