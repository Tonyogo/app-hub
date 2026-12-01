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
