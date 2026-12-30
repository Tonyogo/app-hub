import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Braces, ListTree, Plus, RotateCcw, Trash2, Wand2, X } from 'lucide-react';
import { useTranslation } from '../../i18n/LanguageContext';
import {
  DEFAULT_RESPONSE_SCHEMA,
  parseSimpleSchemaFields,
  serializeSimpleSchemaFields,
  validateJsonSchemaText,
  type PlaygroundSchemaField,
  type PlaygroundSchemaFieldType,
} from '../../utils/playgroundChatHelper';

export interface PlaygroundSchemaModalProps {
  isOpen: boolean;
  onClose: () => void;
  value: string;
  onChange: (value: string) => void;
}

type SchemaEditorTab = 'visual' | 'json';

const FIELD_TYPES: ReadonlyArray<PlaygroundSchemaFieldType> = [
  'string',
  'number',
  'integer',
  'boolean',
  'array',
  'object',
];

const ARRAY_ITEM_TYPES: ReadonlyArray<Exclude<PlaygroundSchemaFieldType, 'array'>> = [
  'string',
  'number',
  'integer',
  'boolean',
  'object',
];

function createFieldId(): string {
  return `field-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const PlaygroundSchemaModal: React.FC<PlaygroundSchemaModalProps> = ({
  isOpen,
  onClose,
  value,
  onChange,
}) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<SchemaEditorTab>('visual');
  const [draft, setDraft] = useState(value);
  const [fields, setFields] = useState<PlaygroundSchemaField[]>([]);
  const [isComplex, setIsComplex] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const initial = value;
    setDraft(initial);
    const parsed = parseSimpleSchemaFields(initial);
    setIsComplex(parsed.isComplex);
    setFields(parsed.fields);
    setActiveTab(parsed.isComplex ? 'json' : 'visual');
    // Only resync when modal transitions to open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const validation = useMemo(() => validateJsonSchemaText(draft), [draft]);

  if (!isOpen) return null;

  const commitDraft = (nextText: string) => {
    setDraft(nextText);
    onChange(nextText);
  };

  const commitFields = (nextFields: PlaygroundSchemaField[]) => {
    setFields(nextFields);
    if (isComplex) return;
    const serialized = serializeSimpleSchemaFields(nextFields);
    commitDraft(serialized);
  };

  const handleSwitchTab = (tab: SchemaEditorTab) => {
    if (tab === 'visual') {
      const parsed = parseSimpleSchemaFields(draft);
      setIsComplex(parsed.isComplex);
      setFields(parsed.fields);
    }
    setActiveTab(tab);
  };

  const handleAddField = () => {
    if (isComplex) return;
    const existingNames = new Set(fields.map((f) => f.name));
    let idx = fields.length + 1;
    let candidate = `field_${idx}`;
    while (existingNames.has(candidate)) {
      idx += 1;
      candidate = `field_${idx}`;
    }
    commitFields([
      ...fields,
      {
        id: createFieldId(),
        name: candidate,
        type: 'string',
        description: '',
        required: true,
      },
    ]);
  };

  const handleUpdateField = (id: string, patch: Partial<PlaygroundSchemaField>) => {
    if (isComplex) return;
    const next = fields.map((field) => {
      if (field.id !== id) return field;
      const updated: PlaygroundSchemaField = { ...field, ...patch };
      if (patch.type === 'array' && !updated.itemsType) {
        updated.itemsType = 'string';
      } else if (patch.type && patch.type !== 'array') {
        delete updated.itemsType;
      }
      return updated;
    });
    commitFields(next);
  };

  const handleRemoveField = (id: string) => {
    if (isComplex) return;
    commitFields(fields.filter((f) => f.id !== id));
  };

  const handleFormatJson = () => {
    if (!validation.ok || !('schema' in validation) || !validation.schema) return;
    commitDraft(JSON.stringify(validation.schema, null, 2));
  };

  const handleResetSchema = () => {
    const nextText = DEFAULT_RESPONSE_SCHEMA;
    const parsed = parseSimpleSchemaFields(nextText);
    setIsComplex(parsed.isComplex);
    setFields(parsed.fields);
    commitDraft(nextText);
  };

  const content = (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/35 dark:bg-black/60 backdrop-blur-xl flex items-center justify-center p-3 sm:p-4 select-none animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('playground.schemaModalTitle', 'Structured Output Schema')}
        className="w-full max-w-3xl ui-card ui-modal-shell overflow-hidden flex flex-col max-h-[88dvh] animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Braces className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <span className="font-semibold text-sm text-[var(--text-primary)] truncate">
              {t('playground.schemaModalTitle', 'Structured Output Schema')}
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

        {/* Mode Tabs */}
        <div className="flex items-center justify-between gap-2 px-4 pt-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center gap-3" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'visual'}
              onClick={() => handleSwitchTab('visual')}
              className={`ui-tab-underline ${activeTab === 'visual' ? 'ui-tab-underline-active' : ''}`}
            >
              <ListTree className="w-3.5 h-3.5" />
              <span>{t('playground.schemaVisualTab', 'Visual Fields')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'json'}
              onClick={() => handleSwitchTab('json')}
              className={`ui-tab-underline ${activeTab === 'json' ? 'ui-tab-underline-active' : ''}`}
            >
              <Braces className="w-3.5 h-3.5" />
              <span>{t('playground.schemaJsonTab', 'Raw JSON')}</span>
            </button>
          </div>

          {!validation.ok && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium ui-badge-danger mb-1.5">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span className="truncate max-w-[180px] sm:max-w-xs">
                {t('playground.schemaInvalidJson', 'Invalid JSON schema')}
              </span>
            </span>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain min-h-[260px] p-4 bg-[var(--bg-canvas)] flex flex-col gap-3">
          {activeTab === 'visual' ? (
            isComplex ? (
              <div className="rounded-xl p-4 ui-badge-warning flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p className="text-xs leading-relaxed">
                    {t(
                      'playground.schemaComplexHint',
                      'This schema contains advanced or nested JSON Schema keywords (e.g. $ref, oneOf, enum, or nested objects). Edit it in the Raw JSON tab to avoid losing structure.'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSwitchTab('json')}
                  className="ui-btn-secondary px-3 py-1.5 text-xs shrink-0 cursor-pointer"
                >
                  {t('playground.schemaJsonTab', 'Raw JSON')}
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {fields.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-10 text-center text-xs text-[var(--text-muted)]">
                    {t('playground.schemaEmptyFields', 'No fields defined yet. Add a field to build your schema.')}
                  </div>
                ) : (
                  fields.map((field) => (
                    <div
                      key={field.id}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2.5"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          value={field.name}
                          onChange={(e) => handleUpdateField(field.id, { name: e.target.value })}
                          placeholder={t('playground.schemaFieldName', 'Field name')}
                          aria-label={t('playground.schemaFieldName', 'Field name')}
                          className="sm:col-span-5 ui-input py-1.5 text-base md:text-xs select-text"
                        />

                        <select
                          value={field.type}
                          onChange={(e) =>
                            handleUpdateField(field.id, {
                              type: e.target.value as PlaygroundSchemaFieldType,
                            })
                          }
                          aria-label={t('playground.schemaFieldType', 'Field type')}
                          className="sm:col-span-3 ui-input py-1.5 text-base md:text-xs font-sans cursor-pointer"
                        >
                          {FIELD_TYPES.map((ft) => (
                            <option key={ft} value={ft}>
                              {ft}
                            </option>
                          ))}
                        </select>

                        {field.type === 'array' ? (
                          <select
                            value={field.itemsType || 'string'}
                            onChange={(e) =>
                              handleUpdateField(field.id, {
                                itemsType: e.target.value as Exclude<
                                  PlaygroundSchemaFieldType,
                                  'array'
                                >,
                              })
                            }
                            aria-label="Array item type"
                            className="sm:col-span-3 ui-input py-1.5 text-base md:text-xs font-sans cursor-pointer"
                          >
                            {ARRAY_ITEM_TYPES.map((itemType) => (
                              <option key={itemType} value={itemType}>
                                {itemType}[]
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="hidden sm:block sm:col-span-3" />
                        )}

                        <div className="sm:col-span-1 flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() => handleRemoveField(field.id)}
                            aria-label="Remove field"
                            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <input
                          type="text"
                          value={field.description || ''}
                          onChange={(e) =>
                            handleUpdateField(field.id, { description: e.target.value })
                          }
                          placeholder={t('playground.schemaFieldDesc', 'Description (optional)')}
                          aria-label={t('playground.schemaFieldDesc', 'Description (optional)')}
                          className="flex-1 ui-input py-1.5 text-base md:text-xs font-sans select-text"
                        />

                        <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] shrink-0 cursor-pointer px-1">
                          <input
                            type="checkbox"
                            checked={Boolean(field.required)}
                            onChange={(e) =>
                              handleUpdateField(field.id, { required: e.target.checked })
                            }
                            className="rounded border-[var(--border-input)] text-blue-600 focus:ring-blue-500/30 cursor-pointer"
                          />
                          <span>{t('playground.schemaFieldRequired', 'Required')}</span>
                        </label>
                      </div>
                    </div>
                  ))
                )}

                <button
                  type="button"
                  onClick={handleAddField}
                  className="ui-btn-secondary w-full flex items-center justify-center gap-1.5 py-2 text-xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('playground.schemaAddField', 'Add Field')}</span>
                </button>
              </div>
            )
          ) : (
            <div className="flex-1 flex flex-col gap-2.5 min-h-[260px]">
              {!validation.ok && (
                <div className="rounded-lg px-3 py-2 text-xs ui-badge-danger flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-all">
                    {t('playground.schemaInvalidJson', 'Invalid JSON schema')}
                    {'error' in validation && validation.error ? `: ${validation.error}` : ''}
                  </span>
                </div>
              )}

              <textarea
                value={draft}
                onChange={(e) => {
                  const nextText = e.target.value;
                  commitDraft(nextText);
                  const parsed = parseSimpleSchemaFields(nextText);
                  setIsComplex(parsed.isComplex);
                  setFields(parsed.fields);
                }}
                spellCheck={false}
                aria-label={t('playground.schemaJsonTab', 'Raw JSON')}
                className="w-full flex-1 min-h-[240px] text-base md:text-xs font-mono rounded-xl border border-[var(--border-input)] bg-[var(--bg-input)] px-3.5 py-3 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-fill)] focus:ring-2 focus:ring-blue-500/20 resize-y leading-relaxed select-text"
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center gap-2">
            {activeTab === 'json' && (
              <button
                type="button"
                disabled={!validation.ok}
                onClick={handleFormatJson}
                className="ui-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>{t('playground.schemaFormatBtn', 'Format')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleResetSchema}
              className="ui-btn-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t('playground.schemaResetBtn', 'Reset')}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="ui-btn-primary px-4 py-1.5 text-xs cursor-pointer"
          >
            {t('playground.closeSettings', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
