import defaultConfigJson from '../../../config/defaultConfig.json';

export type ConfigTabId = 'upstream' | 'mappings' | 'instructions' | 'general';
export type LegacyConfigTabId = ConfigTabId | 'security';

export const CONFIG_TAB_ORDER: readonly ConfigTabId[] = [
  'upstream',
  'mappings',
  'instructions',
  'general',
];

export const DEFAULT_PLAYGROUND_MODELS: readonly string[] = Array.isArray(
  defaultConfigJson.playgroundModels
)
  ? Object.freeze([...defaultConfigJson.playgroundModels])
  : Object.freeze([
      'gemini-flash-lite-latest',
      'gemini-flash-latest',
      'gemini-pro-latest',
      'gemini-4-latest',
    ]);

export interface TimeZoneOption {
  value: string;
  label: string;
  badge?: string;
}

export const COMMON_TIMEZONE_OPTIONS: ReadonlyArray<TimeZoneOption> = Object.freeze([
  {
    value: 'Asia/Shanghai',
    label: 'Asia/Shanghai (CST, UTC+8)',
    badge: 'UTC+8',
  },
  {
    value: 'UTC',
    label: 'UTC (Coordinated Universal Time)',
    badge: 'UTC',
  },
  {
    value: 'Asia/Tokyo',
    label: 'Asia/Tokyo (JST, UTC+9)',
    badge: 'UTC+9',
  },
  {
    value: 'Asia/Singapore',
    label: 'Asia/Singapore (SGT, UTC+8)',
    badge: 'UTC+8',
  },
  {
    value: 'America/Los_Angeles',
    label: 'America/Los_Angeles (PT, UTC-8/-7)',
    badge: 'UTC-8',
  },
  {
    value: 'America/New_York',
    label: 'America/New_York (ET, UTC-5/-4)',
    badge: 'UTC-5',
  },
  {
    value: 'Europe/London',
    label: 'Europe/London (GMT/BST, UTC+0/+1)',
    badge: 'UTC+0',
  },
  {
    value: 'Europe/Berlin',
    label: 'Europe/Berlin (CET/CEST, UTC+1/+2)',
    badge: 'UTC+1',
  },
]);

/**
 * Resolves any raw tab string into one of the 4 supported ConfigTabIds.
 * Automatically maps legacy 'security' tab to 'general'.
 * Defaults empty, invalid, or undefined values to 'upstream'.
 */
export function resolveConfigTab(rawTab?: string | null): ConfigTabId {
  if (!rawTab) {
    return 'upstream';
  }
  const normalized = rawTab.trim().toLowerCase();
  if (normalized === 'security') {
    return 'general';
  }
  if (CONFIG_TAB_ORDER.includes(normalized as ConfigTabId)) {
    return normalized as ConfigTabId;
  }
  return 'upstream';
}

/**
 * Parses comma or newline separated tag inputs, trims whitespace,
 * filters empty strings, and deduplicates against current items.
 */
export function parseTagItemsInput(
  currentItems: ReadonlyArray<string>,
  rawInput: string
): string[] {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return [...currentItems];
  }
  const parts = trimmed
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const result: string[] = [...currentItems];
  for (const item of parts) {
    if (!result.includes(item)) {
      result.push(item);
    }
  }
  return result;
}

/**
 * Removes a tag item from a list case-insensitively.
 */
export function removeTagItemCaseInsensitive(
  currentItems: ReadonlyArray<string>,
  itemToRemove: string
): string[] {
  const target = itemToRemove.trim().toLowerCase();
  return currentItems.filter((item) => item.toLowerCase() !== target);
}

export type UpdateMode = 'binary' | 'container' | 'development';

export type UpdateStage =
  | 'checking'
  | 'downloading'
  | 'verifying'
  | 'patching'
  | 'extracting'
  | 'replacing'
  | 'restarting'
  | 'failed';

export type UpdateMethod = 'delta' | 'full';

export interface UpdateProgress {
  stage: UpdateStage;
  bytesDone: number;
  bytesTotal: number;
  from?: string;
  to?: string;
  method?: UpdateMethod;
}

export interface UpdateStatus {
  current: string;
  mode: UpdateMode;
  latest?: string;
  available: boolean;
  url?: string;
  notes?: string;
  publishedAt?: string;
  checkedAt?: string;
  error?: string;
  rateLimited?: boolean;
  retryAt?: string;
  updating: boolean;
  progress?: UpdateProgress;
}

/**
 * Formats a byte count into human-readable units (B, KB, MB, GB).
 */
export function formatUpdateBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  mdash: '—',
  ndash: '–',
  hellip: '…',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
};

function decodeHtmlEntitiesOnce(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return full;
        }
      }
      return full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return full;
        }
      }
      return full;
    }
    const lower = entity.toLowerCase();
    return lower in NAMED_HTML_ENTITIES ? NAMED_HTML_ENTITIES[lower] : full;
  });
}

/**
 * Safely converts Atom/GitHub release HTML into plain text without DOM HTML injection.
 */
export function stripHtmlToText(html: string): string {
  if (!html || typeof html !== 'string') {
    return '';
  }

  let text = html.replace(/\r\n?/g, '\n');

  // Remove script/style blocks entirely before stripping tags
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  // Preserve basic structure as line breaks and list bullets
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<hr\s*\/?>/gi, '\n---\n');
  text = text.replace(/<li\b[^>]*>/gi, '\n• ');
  text = text.replace(/<\/(p|div|h[1-6]|ul|ol|pre|blockquote|tr|table)>/gi, '\n\n');
  text = text.replace(/<\/t[dh]>/gi, ' ');

  // Strip all remaining HTML tags
  text = text.replace(/<[^>]+>/g, '');

  // Single-pass entity decoding (safe against double-unescaping)
  text = decodeHtmlEntitiesOnce(text);

  // Clean up whitespace while keeping intentional paragraph breaks
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n');
  text = text.replace(/\n{3,}/g, '\n\n');

  return text.trim();
}
