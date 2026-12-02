import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Trash2,
  Check,
  AlertCircle,
  Palette,
  Sparkles,
  Layers,
  ArrowUpRight,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { resolveTintedTone } from '../theme/toneHelpers';
import { CustomWebAppItem } from '../types/customWebApps';
import {
  normalizeWebAppUrl,
  saveCustomWebApp,
  deleteCustomWebApp,
} from '../utils/customWebAppsStorage';
import { normalizeFaviconTargetUrl } from '../utils/discoverFaviconHelper';
import ExternalAppFavicon from './ExternalAppFavicon';
import ConfirmDialog from './ConfirmDialog';

export interface CustomWebAppModalProps {
  isOpen: boolean;
  appToEdit?: CustomWebAppItem | null;
  adminKey?: string;
  onClose: () => void;
  onSave: (savedApp: CustomWebAppItem) => void;
  onDelete?: (appId: string) => void;
}

const THEME_COLORS = [
  { label: 'Orange / Amber', value: 'from-orange-500 to-amber-600', dot: 'bg-orange-500' },
  { label: 'Blue / Cyan', value: 'from-blue-500 to-cyan-600', dot: 'bg-blue-500' },
  { label: 'Emerald / Teal', value: 'from-emerald-500 to-teal-600', dot: 'bg-emerald-500' },
  { label: 'Violet / Purple', value: 'from-violet-500 to-purple-600', dot: 'bg-purple-500' },
  { label: 'Rose / Pink', value: 'from-rose-500 to-pink-600', dot: 'bg-rose-500' },
  { label: 'Teal / Emerald', value: 'from-teal-500 to-emerald-600', dot: 'bg-teal-500' },
];

export const CustomWebAppModal: React.FC<CustomWebAppModalProps> = ({
  isOpen,
  appToEdit,
  adminKey,
  onClose,
  onSave,
  onDelete,
}) => {
  const { t } = useTranslation();

  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('from-orange-500 to-amber-600');
  const [useGateway, setUseGateway] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);

  useEffect(() => {
    if (isOpen) {
      if (appToEdit) {
        setName(appToEdit.name);
        setUrl(appToEdit.url);
        setPreviewUrl(normalizeFaviconTargetUrl(appToEdit.url) ?? undefined);
        setDescription(appToEdit.description || '');
        setColor(appToEdit.color || 'from-orange-500 to-amber-600');
        setUseGateway(Boolean(appToEdit.useGateway));
      } else {
        setName('');
        setUrl('');
        setPreviewUrl(undefined);
        setDescription('');
        setColor('from-orange-500 to-amber-600');
        setUseGateway(false);
      }
      setError(null);
      document.body.style.overflow = 'hidden';
    } else {
      setPreviewUrl(undefined);
      document.body.style.overflow = '';
    }

    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen, appToEdit]);

  useEffect(() => {
    if (!isOpen) return;
    const normalized = normalizeFaviconTargetUrl(url) ?? undefined;
    if (!normalized) {
      setPreviewUrl(undefined);
      return;
    }
    const initialNormalized = appToEdit
      ? (normalizeFaviconTargetUrl(appToEdit.url) ?? undefined)
      : undefined;
    if (normalized === initialNormalized) {
      setPreviewUrl(normalized);
      return;
    }
    const timer = window.setTimeout(() => {
      setPreviewUrl(normalized);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [isOpen, url, appToEdit]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t('discover.appName', '应用名称') + ' 不能为空');
      return;
    }

    let normalizedUrl = '';
    try {
      normalizedUrl = normalizeWebAppUrl(url);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '无效的 URL 地址');
      return;
    }

    try {
      const effectiveKey =
        adminKey ||
        (typeof localStorage !== 'undefined' ? localStorage.getItem('adminKey') || '' : '');
      const saved = saveCustomWebApp(
        {
          id: appToEdit ? appToEdit.id : undefined,
          name: trimmedName,
          url: normalizedUrl,
          description: description.trim() || undefined,
          icon: appToEdit?.icon || 'Globe',
          color,
          useGateway,
          createdAt: appToEdit?.createdAt,
        },
        effectiveKey,
        { skipRemoteSync: true }
      );

      onSave(saved);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '保存失败');
    }
  };

  const handleDelete = () => {
    if (!appToEdit) return;
    setIsDeleteConfirmOpen(true);
  };

  const executeDelete = () => {
    if (!appToEdit) return;
    const effectiveKey =
      adminKey ||
      (typeof localStorage !== 'undefined' ? localStorage.getItem('adminKey') || '' : '');
    deleteCustomWebApp(appToEdit.id, effectiveKey, { skipRemoteSync: true });
    if (onDelete) {
      onDelete(appToEdit.id);
    }
    setIsDeleteConfirmOpen(false);
    onClose();
  };

  const modalContent = (
    <div
      data-modal-layer="custom-webapp"
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-zinc-950/35 dark:bg-black/60 backdrop-blur-xl animate-in fade-in duration-200"
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-lg ui-card ui-modal-shell overflow-hidden flex flex-col max-h-[88dvh] animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center space-x-2.5">
            <div
              className={`w-8 h-8 rounded-xl ${resolveTintedTone(color).container} flex items-center justify-center shadow-2xs`}
            >
              <ExternalAppFavicon
                url={previewUrl}
                name={name.trim() || t('discover.customAppsTitle', '自定义应用')}
                adminKey={adminKey}
                sizeClass="w-4 h-4"
              />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-semibold text-[var(--text-primary)]">
                {appToEdit
                  ? t('discover.editCustomApp', '编辑应用')
                  : t('discover.addCustomApp', '添加 Web 应用')}
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                {t('discover.customAppsSubtitle', '快捷访问内网或外部 Web 页面')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body + Pinned Footer */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="p-5 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
            {error && (
              <div className="flex items-center space-x-2 p-3 text-xs ui-badge-danger rounded-xl">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* App Name */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--text-primary)] flex items-center justify-between">
                <span>{t('discover.appName', '应用名称')} *</span>
              </label>
              <input
                type="text"
                data-testid="app-name-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('discover.appNamePlaceholder', '如 Ubuntu Web UI')}
                className="w-full ui-input px-3.5 py-2.5 text-xs sm:text-sm"
                autoFocus
              />
            </div>

            {/* Target URL */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--text-primary)] flex items-center justify-between">
                <span>{t('discover.appUrl', '目标链接 (URL)')} *</span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  支持 http / https，自动补全协议
                </span>
              </label>
              <input
                type="text"
                data-testid="app-url-input"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={t('discover.appUrlPlaceholder', '如 https://ubuntu.yatao.cc.cd/ui/')}
                className="w-full ui-input px-3.5 py-2.5 text-xs sm:text-sm font-mono"
              />
            </div>

            {/* App Description */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--text-primary)] flex items-center justify-between">
                <span>{t('discover.appDesc', '应用说明')}</span>
                <span className="text-[10px] text-[var(--text-muted)]">选填</span>
              </label>
              <input
                type="text"
                data-testid="app-desc-input"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t(
                  'discover.appDescPlaceholder',
                  '简要介绍该应用，留空时卡片默认显示域名'
                )}
                className="w-full ui-input px-3.5 py-2.5 text-xs sm:text-sm"
              />
            </div>

            {/* Theme Color Picker */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--text-primary)]">
                {t('discover.colorTheme', '主题配色')}
              </label>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {THEME_COLORS.map((item) => {
                  const isSelected = color === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setColor(item.value)}
                      className={`h-9 rounded-xl ${resolveTintedTone(item.value).swatch} flex items-center justify-center transition-all cursor-pointer ${
                        isSelected
                          ? 'ring-2 ring-offset-2 ring-blue-500 scale-105 shadow-md'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                      title={item.label}
                    >
                      {isSelected ? (
                        <Check className="w-4 h-4" />
                      ) : (
                        <span
                          className={`w-2 h-2 rounded-full ${resolveTintedTone(item.value).dot}`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SSO Auth Pass-Through Toggle */}
            <div className="p-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] dark:bg-[var(--bg-surface-sub)] flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="app-sso-toggle"
                  className="text-xs font-medium text-[var(--text-primary)] block cursor-pointer"
                >
                  {t('discover.useGatewayLabel', '透传系统认证凭证 (免登接入)')}
                </label>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-relaxed">
                  {t(
                    'discover.useGatewayDesc',
                    '开启后通过 URL Hash 与安全 postMessage 自动向子应用同步当前管理员密钥'
                  )}
                </p>
              </div>
              <button
                id="app-sso-toggle"
                type="button"
                role="switch"
                data-testid="app-sso-toggle"
                aria-checked={useGateway}
                onClick={() => setUseGateway((prev) => !prev)}
                className="shrink-0 cursor-pointer focus:outline-none p-1"
              >
                <div
                  className={`w-9 h-5 rounded-full transition-colors relative ${
                    useGateway ? 'bg-[var(--accent-fill)]' : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                >
                  <div
                    className={`w-4 h-4 rounded-full bg-white shadow-sm absolute top-0.5 transition-transform ${
                      useGateway ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </div>
              </button>
            </div>
          </div>

          {/* Modal Actions (Pinned Footer) */}
          <div className="flex items-center justify-between px-5 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
            {appToEdit && onDelete ? (
              <button
                type="button"
                data-testid="app-delete-btn"
                onClick={handleDelete}
                className="px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 rounded-xl flex items-center space-x-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t('discover.deleteCustomApp', '删除应用')}</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center space-x-2">
              <button type="button" onClick={onClose} className="px-4 py-2 ui-btn-secondary">
                {t('common.cancel', '取消')}
              </button>
              <button
                type="submit"
                data-testid="app-submit-btn"
                className="px-4 py-2 ui-btn-primary flex items-center space-x-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t('config.save', '保存')}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  return (
    <>
      {typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent}
      <ConfirmDialog
        isOpen={isDeleteConfirmOpen}
        tone="danger"
        title={t('discover.deleteCustomApp', '删除应用')}
        message={t('discover.confirmDeleteApp', '确定要删除该应用吗？')}
        confirmLabel={t('discover.deleteCustomApp', '删除应用')}
        onCancel={() => setIsDeleteConfirmOpen(false)}
        onConfirm={executeDelete}
      />
    </>
  );
};

export default CustomWebAppModal;
