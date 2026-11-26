export type TintedToneKey =
  'indigo' | 'blue' | 'cyan' | 'emerald' | 'teal' | 'amber' | 'violet' | 'rose';

export interface TintedToneClasses {
  key: TintedToneKey;
  container: string;
  swatch: string;
  dot: string;
}

const TINTED_TONE_MAP: Readonly<Record<TintedToneKey, TintedToneClasses>> = {
  indigo: {
    key: 'indigo',
    container:
      'bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/90 dark:border-indigo-400/25 text-indigo-700 dark:text-indigo-300',
    swatch:
      'bg-indigo-50 dark:bg-indigo-500/20 border border-indigo-300/90 dark:border-indigo-400/35 text-indigo-700 dark:text-indigo-300',
    dot: 'bg-indigo-600 dark:bg-indigo-400',
  },
  blue: {
    key: 'blue',
    container:
      'bg-blue-50 dark:bg-blue-500/15 border border-blue-200/90 dark:border-blue-400/25 text-blue-700 dark:text-blue-300',
    swatch:
      'bg-blue-50 dark:bg-blue-500/20 border border-blue-300/90 dark:border-blue-400/35 text-blue-700 dark:text-blue-300',
    dot: 'bg-blue-600 dark:bg-blue-400',
  },
  cyan: {
    key: 'cyan',
    container:
      'bg-cyan-50 dark:bg-cyan-500/15 border border-cyan-200/90 dark:border-cyan-400/25 text-cyan-700 dark:text-cyan-300',
    swatch:
      'bg-cyan-50 dark:bg-cyan-500/20 border border-cyan-300/90 dark:border-cyan-400/35 text-cyan-700 dark:text-cyan-300',
    dot: 'bg-cyan-600 dark:bg-cyan-400',
  },
  emerald: {
    key: 'emerald',
    container:
      'bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/90 dark:border-emerald-400/25 text-emerald-700 dark:text-emerald-300',
    swatch:
      'bg-emerald-50 dark:bg-emerald-500/20 border border-emerald-300/90 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-600 dark:bg-emerald-400',
  },
  teal: {
    key: 'teal',
    container:
      'bg-teal-50 dark:bg-teal-500/15 border border-teal-200/90 dark:border-teal-400/25 text-teal-700 dark:text-teal-300',
    swatch:
      'bg-teal-50 dark:bg-teal-500/20 border border-teal-300/90 dark:border-teal-400/35 text-teal-700 dark:text-teal-300',
    dot: 'bg-teal-600 dark:bg-teal-400',
  },
  amber: {
    key: 'amber',
    container:
      'bg-amber-50 dark:bg-amber-500/15 border border-amber-200/90 dark:border-amber-400/25 text-amber-700 dark:text-amber-300',
    swatch:
      'bg-amber-50 dark:bg-amber-500/20 border border-amber-300/90 dark:border-amber-400/35 text-amber-700 dark:text-amber-300',
    dot: 'bg-amber-600 dark:bg-amber-400',
  },
  violet: {
    key: 'violet',
    container:
      'bg-violet-50 dark:bg-violet-500/15 border border-violet-200/90 dark:border-violet-400/25 text-violet-700 dark:text-violet-300',
    swatch:
      'bg-violet-50 dark:bg-violet-500/20 border border-violet-300/90 dark:border-violet-400/35 text-violet-700 dark:text-violet-300',
    dot: 'bg-violet-600 dark:bg-violet-400',
  },
  rose: {
    key: 'rose',
    container:
      'bg-rose-50 dark:bg-rose-500/15 border border-rose-200/90 dark:border-rose-400/25 text-rose-700 dark:text-rose-300',
    swatch:
      'bg-rose-50 dark:bg-rose-500/20 border border-rose-300/90 dark:border-rose-400/35 text-rose-700 dark:text-rose-300',
    dot: 'bg-rose-600 dark:bg-rose-400',
  },
};

function mapKeywordToToneKey(keyword: string): TintedToneKey | null {
  switch (keyword) {
    case 'indigo':
      return 'indigo';
    case 'blue':
    case 'sky':
      return 'blue';
    case 'cyan':
      return 'cyan';
    case 'emerald':
    case 'green':
      return 'emerald';
    case 'teal':
      return 'teal';
    case 'amber':
    case 'orange':
    case 'yellow':
      return 'amber';
    case 'violet':
    case 'purple':
    case 'fuchsia':
      return 'violet';
    case 'rose':
    case 'pink':
    case 'red':
      return 'rose';
    default:
      return null;
  }
}

export function normalizeTintedToneKey(rawColor?: string): TintedToneKey {
  if (typeof rawColor !== 'string') return 'blue';
  const normalized = rawColor.trim().toLowerCase();
  if (!normalized) return 'blue';

  // Prefer the leading `from-<hue>` token for legacy Tailwind gradients (e.g. `from-emerald-500 to-teal-600`)
  const fromMatch = normalized.match(/\bfrom-([a-z]+)(?:-\d+)?\b/);
  if (fromMatch) {
    const mapped = mapKeywordToToneKey(fromMatch[1]);
    if (mapped) return mapped;
  }

  // Fallback to exact key or known hue keyword inside the string
  const tokens = normalized.split(/[^a-z]+/).filter(Boolean);
  for (const token of tokens) {
    const mapped = mapKeywordToToneKey(token);
    if (mapped) return mapped;
  }

  return 'blue';
}

export function resolveTintedTone(rawColor?: string): TintedToneClasses {
  return TINTED_TONE_MAP[normalizeTintedToneKey(rawColor)];
}
