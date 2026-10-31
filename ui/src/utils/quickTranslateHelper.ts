import type { SelectOptionItem } from './logPayloadHelpers';
import { PLAYGROUND_DEFAULT_MODELS, PLAYGROUND_CUSTOM_MODEL_VALUE } from './playgroundChatHelper';

export { PLAYGROUND_CUSTOM_MODEL_VALUE as QUICK_TRANSLATE_CUSTOM_MODEL_VALUE };

export type TranslationDirection = 'zh-to-en' | 'to-zh';
export type QuickTranslateDirectionMode = 'auto' | TranslationDirection;

export interface QuickTranslateModelLabels {
  liteBadge: string;
  liteDesc: string;
  flashBadge: string;
  flashDesc: string;
  proBadge: string;
  proDesc: string;
  customLabel: string;
  customDesc: string;
}

export function buildQuickTranslateModelOptions(
  models: ReadonlyArray<string>,
  labels: QuickTranslateModelLabels
): SelectOptionItem[] {
  const items: SelectOptionItem[] = models.map((m) => {
    const shortLabel = m.replace(/-latest$/i, '');
    if (m === 'gemini-flash-lite-latest') {
      return {
        value: m,
        label: shortLabel,
        badge: labels.liteBadge,
        description: labels.liteDesc,
      };
    }
    if (m === 'gemini-flash-latest') {
      return {
        value: m,
        label: shortLabel,
        badge: labels.flashBadge,
        description: labels.flashDesc,
      };
    }
    if (m === 'gemini-pro-latest') {
      return {
        value: m,
        label: shortLabel,
        badge: labels.proBadge,
        description: labels.proDesc,
      };
    }
    return {
      value: m,
      label: shortLabel,
    };
  });

  items.push({
    value: PLAYGROUND_CUSTOM_MODEL_VALUE,
    label: labels.customLabel,
    description: labels.customDesc,
  });

  return items;
}

export interface QuickTranslatePreferences {
  model: string;
  autoCopy: boolean;
  directionMode: QuickTranslateDirectionMode;
}

export interface QuickTranslateRequestSpec {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  body: Record<string, unknown>;
  effectiveDirection: TranslationDirection;
}

export const QUICK_TRANSLATE_PREFS_STORAGE_KEY = 'app_hub_quick_translate_prefs_v1';

export function detectTranslationDirection(text: string): TranslationDirection {
  const trimmed = text.trim();
  if (!trimmed) {
    return 'to-zh';
  }
  const nonWhitespace = text.replace(/\s+/g, '');
  if (!nonWhitespace) {
    return 'to-zh';
  }
  const cjkMatches = nonWhitespace.match(/[\u4e00-\u9fff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const ratio = cjkCount / nonWhitespace.length;
  if (cjkCount >= 2 || (cjkCount >= 1 && ratio >= 0.1)) {
    return 'zh-to-en';
  }
  return 'to-zh';
}

export function resolveEffectiveDirection(
  text: string,
  mode: QuickTranslateDirectionMode
): TranslationDirection {
  if (mode === 'auto') {
    return detectTranslationDirection(text);
  }
  return mode;
}

export function flipTranslationDirection(direction: TranslationDirection): TranslationDirection {
  return direction === 'zh-to-en' ? 'to-zh' : 'zh-to-en';
}

export function shouldAutoTranslateClipboard(params: {
  clipboardText: string;
  currentSource: string;
  currentTranslation: string;
  lastTranslatedOutput: string;
}): boolean {
  const clip = params.clipboardText.trim();
  if (!clip) {
    return false;
  }
  const lastOut = params.lastTranslatedOutput.trim();
  if (lastOut && clip === lastOut) {
    return false;
  }
  const currSrc = params.currentSource.trim();
  const currTrans = params.currentTranslation.trim();
  if (currSrc && clip === currSrc && currTrans.length > 0) {
    return false;
  }
  return true;
}

export function buildQuickTranslateRequest(params: {
  text: string;
  model: string;
  directionMode: QuickTranslateDirectionMode;
  adminKey?: string;
}): QuickTranslateRequestSpec {
  const effectiveModel =
    params.model.trim() || PLAYGROUND_DEFAULT_MODELS[0] || 'gemini-flash-lite-latest';
  const effectiveDirection = resolveEffectiveDirection(params.text, params.directionMode);

  const url = `/v1beta/models/${effectiveModel}:streamGenerateContent?alt=sse`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (params.adminKey?.trim()) {
    headers['x-admin-key'] = params.adminKey.trim();
    headers['x-goog-api-key'] = params.adminKey.trim();
  }

  const systemInstructionText =
    effectiveDirection === 'to-zh'
      ? "Translate the user's input into natural, accurate Simplified Chinese. Preserve all Markdown formatting, technical terms, code blocks, and placeholders. Output ONLY the translated text without explanations or introductory remarks."
      : "Translate the user's input into natural, idiomatic English. Preserve all Markdown formatting, technical terms, code blocks, and placeholders. Output ONLY the translated text without explanations or introductory remarks.";

  const body: Record<string, unknown> = {
    contents: [
      {
        role: 'user',
        parts: [{ text: params.text }],
      },
    ],
    systemInstruction: {
      parts: [{ text: systemInstructionText }],
    },
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 4096,
    },
  };

  return {
    url,
    method: 'POST',
    headers,
    body,
    effectiveDirection,
  };
}

export function loadQuickTranslatePreferences(storage?: {
  getItem(key: string): string | null;
}): QuickTranslatePreferences {
  const defaultModel = PLAYGROUND_DEFAULT_MODELS[0] || 'gemini-flash-lite-latest';
  const defaults: QuickTranslatePreferences = {
    model: defaultModel,
    autoCopy: true,
    directionMode: 'auto',
  };

  const targetStorage =
    storage ??
    (typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis as unknown as { localStorage?: { getItem(k: string): string | null } })
          .localStorage
      : undefined);
  if (!targetStorage) {
    return defaults;
  }

  try {
    const raw = targetStorage.getItem(QUICK_TRANSLATE_PREFS_STORAGE_KEY);
    if (!raw) {
      return defaults;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return defaults;
    }
    const candidate = parsed as Record<string, unknown>;

    const model =
      typeof candidate.model === 'string' && candidate.model.trim().length > 0
        ? candidate.model.trim()
        : defaultModel;

    const autoCopy = typeof candidate.autoCopy === 'boolean' ? candidate.autoCopy : true;

    const directionMode: QuickTranslateDirectionMode =
      candidate.directionMode === 'zh-to-en' ||
      candidate.directionMode === 'to-zh' ||
      candidate.directionMode === 'auto'
        ? candidate.directionMode
        : 'auto';

    return {
      model,
      autoCopy,
      directionMode,
    };
  } catch {
    return defaults;
  }
}

export function saveQuickTranslatePreferences(
  prefs: QuickTranslatePreferences,
  storage?: { setItem(key: string, value: string): void }
): void {
  const targetStorage =
    storage ??
    (typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis as unknown as { localStorage?: { setItem(key: string, value: string): void } })
          .localStorage
      : undefined);
  if (!targetStorage) {
    return;
  }

  try {
    targetStorage.setItem(QUICK_TRANSLATE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage write errors (e.g. storage disabled or quota exceeded)
  }
}
