import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ListTodo, Plus, Check, RefreshCw, Trash2, X } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { useToast } from './ToastContext';
import {
  MAX_TODO_TEXT_LENGTH,
  applyOptimisticToggle,
  countPendingTodos,
  createOptimisticTodo,
  formatTodoBadge,
  formatTodoTimestamp,
  isTempTodoId,
  normalizeTodoItems,
  sortTodos,
  type TodoItem,
} from '../utils/todoHelpers';

export interface HeaderTodosProps {
  adminKey?: string;
  refreshTrigger?: number;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideMobileTrigger?: boolean;
  onPendingCountChange?: (pendingCount: number) => void;
}

interface MutationOptions {
  optimisticUpdate: (current: ReadonlyArray<TodoItem>) => TodoItem[];
  request: (headers: Record<string, string>) => Promise<Response>;
  fallbackError: string;
  onFailure?: () => void;
}

async function extractErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body: unknown = await res.json();
    if (body && typeof body === 'object' && 'error' in body) {
      const errorField = (body as { error: unknown }).error;
      if (typeof errorField === 'string' && errorField.trim()) {
        return errorField.trim();
      }
    }
  } catch {
    // Fall back to localized error message
  }
  return fallback;
}

export const HeaderTodos: React.FC<HeaderTodosProps> = ({
  adminKey,
  refreshTrigger,
  open,
  onOpenChange,
  hideMobileTrigger = false,
  onPendingCountChange,
}) => {
  const { t } = useTranslation();
  const { error: showError } = useToast();
  const [internalOpen, setInternalOpen] = useState<boolean>(false);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : internalOpen;
  const setIsOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)): void => {
      const resolved = typeof next === 'function' ? next(isOpen) : next;
      if (!isControlled) {
        setInternalOpen(resolved);
      }
      onOpenChange?.(resolved);
    },
    [isControlled, isOpen, onOpenChange]
  );

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [inputValue, setInputValue] = useState<string>('');

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const todosRef = useRef<TodoItem[]>([]);
  const inputValueRef = useRef<string>('');
  const mutationChainRef = useRef<Promise<void>>(Promise.resolve());
  const mutationSeqRef = useRef<number>(0);
  const activeMutationsRef = useRef<number>(0);
  const needsResyncRef = useRef<boolean>(false);

  todosRef.current = todos;
  inputValueRef.current = inputValue;

  const commitTodos = useCallback((next: TodoItem[]): void => {
    todosRef.current = next;
    setTodos(next);
  }, []);

  const buildHeaders = useCallback(
    (withJson: boolean = false): Record<string, string> => {
      const headers: Record<string, string> = {};
      if (withJson) {
        headers['Content-Type'] = 'application/json';
      }
      if (adminKey) {
        headers['x-admin-key'] = adminKey;
      }
      return headers;
    },
    [adminKey]
  );

  const fetchTodos = useCallback(
    async (showErrorToast: boolean = false): Promise<void> => {
      const seq = mutationSeqRef.current;
      setIsLoading(true);
      try {
        const res = await fetch('/api/admin/todos', { headers: buildHeaders(false) });
        if (!res.ok) {
          if (showErrorToast) {
            const msg = await extractErrorMessage(res, t('todos.errorLoad', '加载待办失败'));
            showError(msg);
          }
          return;
        }
        const data: unknown = await res.json();
        if (seq !== mutationSeqRef.current || activeMutationsRef.current > 0) {
          return;
        }
        if (data && typeof data === 'object' && 'todos' in data) {
          const normalized = normalizeTodoItems((data as { todos: unknown }).todos);
          commitTodos(normalized);
        }
      } catch {
        if (showErrorToast) {
          showError(t('todos.errorLoad', '加载待办失败'));
        }
      } finally {
        setIsLoading(false);
      }
    },
    [buildHeaders, commitTodos, t, showError]
  );

  const enqueueMutation = useCallback(
    (options: MutationOptions): void => {
      mutationSeqRef.current += 1;
      activeMutationsRef.current += 1;
      const mySeq = mutationSeqRef.current;
      const snapshot = todosRef.current;
      const optimistic = options.optimisticUpdate(snapshot);
      commitTodos(optimistic);

      const run = async (): Promise<void> => {
        try {
          const res = await options.request(buildHeaders(true));
          if (!res.ok) {
            const errMsg = await extractErrorMessage(res, options.fallbackError);
            showError(errMsg);
            options.onFailure?.();
            if (mySeq === mutationSeqRef.current) {
              commitTodos(snapshot);
            } else {
              needsResyncRef.current = true;
            }
            return;
          }

          const data: unknown = await res.json();
          if (
            mySeq === mutationSeqRef.current &&
            data &&
            typeof data === 'object' &&
            'todos' in data
          ) {
            commitTodos(normalizeTodoItems((data as { todos: unknown }).todos));
          }
        } catch {
          showError(options.fallbackError);
          options.onFailure?.();
          if (mySeq === mutationSeqRef.current) {
            commitTodos(snapshot);
          } else {
            needsResyncRef.current = true;
          }
        } finally {
          activeMutationsRef.current = Math.max(0, activeMutationsRef.current - 1);
          if (activeMutationsRef.current === 0 && needsResyncRef.current) {
            needsResyncRef.current = false;
            void fetchTodos(false);
          }
        }
      };

      mutationChainRef.current = mutationChainRef.current.then(run, run);
    },
    [buildHeaders, commitTodos, fetchTodos, showError]
  );

  // Fetch on mount, adminKey change, and external refreshTrigger
  useEffect(() => {
    void fetchTodos(false);
  }, [fetchTodos, refreshTrigger]);

  // Fetch and auto-focus (desktop only) when popover opens
  useEffect(() => {
    if (!isOpen) return;
    void fetchTodos(false);
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(min-width: 768px)').matches
    ) {
      inputRef.current?.focus();
    }
  }, [isOpen, fetchTodos]);

  // Click outside and escape key handling
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, setIsOpen]);

  const pendingCount = countPendingTodos(todos);
  const badgeText = formatTodoBadge(pendingCount);
  const pendingTodos = todos.filter((item) => !item.completed);
  const completedTodos = todos.filter((item) => item.completed);
  const completedCount = completedTodos.length;

  useEffect(() => {
    onPendingCountChange?.(pendingCount);
  }, [pendingCount, onPendingCountChange]);

  const handleToggleOpen = (): void => {
    setIsOpen((prev) => !prev);
  };

  const handleAddSubmit = (e: React.FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed) return;

    const draftText = trimmed.slice(0, MAX_TODO_TEXT_LENGTH);
    const optimisticItem = createOptimisticTodo(draftText);
    setInputValue('');
    inputValueRef.current = '';

    enqueueMutation({
      optimisticUpdate: (current) => sortTodos([optimisticItem, ...current]),
      request: (headers) =>
        fetch('/api/admin/todos', {
          method: 'POST',
          headers,
          body: JSON.stringify({ text: draftText }),
        }),
      fallbackError: t('todos.errorAdd', '添加待办失败，已撤回'),
      onFailure: () => {
        if (inputValueRef.current === '') {
          setInputValue(draftText);
          inputValueRef.current = draftText;
        }
      },
    });
  };

  const handleToggleItem = (item: TodoItem): void => {
    if (isTempTodoId(item.id)) return;
    const nextCompleted = !item.completed;

    enqueueMutation({
      optimisticUpdate: (current) => applyOptimisticToggle(current, item.id, nextCompleted),
      request: (headers) =>
        fetch(`/api/admin/todos/${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ completed: nextCompleted }),
        }),
      fallbackError: t('todos.errorToggle', '更新待办状态失败，已恢复'),
    });
  };

  const handleDeleteItem = (item: TodoItem): void => {
    if (isTempTodoId(item.id)) return;

    enqueueMutation({
      optimisticUpdate: (current) => current.filter((entry) => entry.id !== item.id),
      request: (headers) =>
        fetch(`/api/admin/todos/${encodeURIComponent(item.id)}`, {
          method: 'DELETE',
          headers,
        }),
      fallbackError: t('todos.errorDelete', '删除待办失败，已恢复'),
    });
  };

  const handleClearCompleted = (): void => {
    if (completedCount === 0) return;

    enqueueMutation({
      optimisticUpdate: (current) => current.filter((entry) => !entry.completed),
      request: (headers) =>
        fetch('/api/admin/todos?scope=completed', {
          method: 'DELETE',
          headers,
        }),
      fallbackError: t('todos.errorClear', '清空已完成待办失败，已恢复'),
    });
  };

  const renderTodoRow = (item: TodoItem): React.ReactElement => {
    const isPendingSync = isTempTodoId(item.id);
    const displayTime = formatTodoTimestamp(
      item.completed ? (item.completedAt ?? item.createdAt) : item.createdAt
    );

    return (
      <div
        key={item.id}
        className={`p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] hover:border-[var(--border-hover)] transition-colors group ${
          isPendingSync ? 'opacity-80' : ''
        }`}
      >
        <div className="flex items-start gap-2">
          <button
            type="button"
            data-testid={`header-todo-toggle-${item.id}`}
            disabled={isPendingSync}
            aria-pressed={item.completed}
            aria-label={
              item.completed
                ? t('todos.markIncomplete', '标记为未完成')
                : t('todos.markComplete', '标记为已完成')
            }
            onClick={() => handleToggleItem(item)}
            className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              item.completed
                ? 'bg-emerald-600 border-emerald-600 text-white'
                : 'border-[var(--border-hover)] hover:border-[var(--accent-fill)] bg-[var(--bg-surface)]'
            }`}
          >
            {item.completed && <Check className="w-3 h-3 stroke-[2.75]" />}
          </button>

          <div className="min-w-0 flex-1">
            <p
              className={`text-xs break-words leading-relaxed select-text ${
                item.completed
                  ? 'line-through text-[var(--text-muted)]'
                  : 'text-[var(--text-primary)]'
              }`}
            >
              {item.text}
            </p>
            {displayTime && (
              <span className="inline-block mt-0.5 text-[10px] text-[var(--text-secondary)] font-mono tabular-nums">
                {displayTime}
              </span>
            )}
          </div>

          <button
            type="button"
            data-testid={`header-todo-delete-${item.id}`}
            disabled={isPendingSync}
            onClick={() => handleDeleteItem(item)}
            title={t('todos.delete', '删除待办')}
            aria-label={t('todos.delete', '删除待办')}
            className="p-1 rounded text-[var(--text-muted)] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-all shrink-0 opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className={`relative text-left shrink-0 ${
        hideMobileTrigger && !isOpen ? 'hidden md:inline-block' : 'inline-block'
      }`}
    >
      {/* Trigger Button */}
      <button
        type="button"
        data-testid="header-todos-trigger"
        onClick={handleToggleOpen}
        title={t('todos.title', '待办事项')}
        aria-label={t('todos.title', '待办事项')}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={`relative ui-header-icon h-8 w-8 text-xs cursor-pointer ${
          hideMobileTrigger ? 'hidden md:inline-flex' : ''
        } ${isOpen ? 'ui-header-icon-active' : ''}`}
      >
        <ListTodo className="w-4 h-4 shrink-0" />
        {pendingCount > 0 && (
          <span
            data-testid="header-todos-badge"
            className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-0.5 rounded-full bg-rose-600 text-white font-mono text-[9px] font-bold flex items-center justify-center leading-none pointer-events-none"
          >
            {badgeText}
          </span>
        )}
      </button>

      {/* Click outside backdrop for mobile */}
      {isOpen && (
        <div
          className="fixed inset-0 top-12 md:top-[52px] ui-mobile-below-header bg-black/40 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none z-40"
          onClick={() => setIsOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Popover Panel */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="header-todos-popover"
          className="fixed inset-x-3 top-14 ui-mobile-popover-top sm:absolute sm:right-0 sm:left-auto sm:top-full mt-0 sm:mt-2 w-auto sm:w-96 ui-popover p-3 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans flex flex-col space-y-2.5"
        >
          {/* Header Row */}
          <div className="flex items-center justify-between gap-1.5 pb-2 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-1.5 min-w-0">
              <ListTodo className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {t('todos.title', '待办事项')}
              </span>
              <span className="text-[10px] text-[var(--text-secondary)] font-mono tabular-nums">
                {t('todos.pendingCount', '待办 {count}').replace('{count}', String(pendingCount))}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {completedCount > 0 && (
                <button
                  type="button"
                  data-testid="header-todos-clear-completed"
                  onClick={handleClearCompleted}
                  className="text-[11px] text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 px-1.5 py-0.5 rounded transition-colors flex items-center gap-1 cursor-pointer"
                  title={t('todos.clearCompleted', '清空已完成')}
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{t('todos.clearCompleted', '清空已完成')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void fetchTodos(true)}
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                title={t('todos.refresh', '刷新待办')}
                aria-label={t('todos.refresh', '刷新待办')}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-[var(--accent-text)]' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                aria-label={t('nav.close', '关闭')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Quick-Add Form */}
          <form onSubmit={handleAddSubmit} className="flex items-center gap-1.5">
            <input
              ref={inputRef}
              type="text"
              data-testid="header-todos-input"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              maxLength={MAX_TODO_TEXT_LENGTH}
              placeholder={t('todos.placeholder', '添加待办事项...')}
              className="flex-1 min-w-0 ui-input px-2.5 py-1.5 text-[16px] sm:text-xs"
            />
            <button
              type="submit"
              data-testid="header-todos-add-btn"
              disabled={!inputValue.trim()}
              title={t('todos.add', '添加')}
              aria-label={t('todos.add', '添加')}
              className="h-8 w-8 sm:h-7 sm:w-7 rounded-lg ui-btn-primary disabled:opacity-40 flex items-center justify-center shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          </form>

          {/* Checklist Content */}
          <div className="max-h-80 sm:max-h-96 overflow-y-auto space-y-1.5 pr-0.5">
            {todos.length === 0 ? (
              <div className="py-8 flex flex-col items-center justify-center text-center space-y-1.5 text-[var(--text-secondary)]">
                <ListTodo className="w-8 h-8 stroke-1 text-[var(--text-muted)] opacity-60" />
                <p className="text-xs">{t('todos.empty', '暂无待办事项')}</p>
              </div>
            ) : (
              <>
                {pendingTodos.map((item) => renderTodoRow(item))}
                {completedCount > 0 && (
                  <div className="pt-1.5 space-y-1.5">
                    <div className="flex items-center gap-2 px-1">
                      <span className="h-px flex-1 bg-[var(--border-subtle)]" />
                      <span className="text-[10px] font-medium text-[var(--text-secondary)] font-mono tabular-nums">
                        {t('todos.completedSection', '已完成 ({count})').replace(
                          '{count}',
                          String(completedCount)
                        )}
                      </span>
                      <span className="h-px flex-1 bg-[var(--border-subtle)]" />
                    </div>
                    {completedTodos.map((item) => renderTodoRow(item))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
