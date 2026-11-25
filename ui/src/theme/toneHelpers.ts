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
      'bg-indigo-500/10 dark:bg-indigo-500/15 border border-indigo-500/25 dark:border-indigo-400/25 text-indigo-700 dark:text-indigo-300',
    swatch:
      'bg-indigo-500/15 dark:bg-indigo-500/20 border border-indigo-500/35 text-indigo-700 dark:text-indigo-300',
    dot: 'bg-indigo-600 dark:bg-indigo-400',
  },
  blue: {
    key: 'blue',
    container:
      'bg-blue-500/10 dark:bg-blue-500/15 border border-blue-500/25 dark:border-blue-400/25 text-blue-700 dark:text-blue-300',
    swatch:
      'bg-blue-500/15 dark:bg-blue-500/20 border border-blue-500/35 text-blue-700 dark:text-blue-300',
    dot: 'bg-blue-600 dark:bg-blue-400',
  },
  cyan: {
    key: 'cyan',
    container:
      'bg-cyan-500/10 dark:bg-cyan-500/15 border border-cyan-500/25 dark:border-cyan-400/25 text-cyan-700 dark:text-cyan-300',
    swatch:
      'bg-cyan-500/15 dark:bg-cyan-500/20 border border-cyan-500/35 text-cyan-700 dark:text-cyan-300',
    dot: 'bg-cyan-600 dark:bg-cyan-400',
  },
  emerald: {
    key: 'emerald',
    container:
      'bg-emerald-500/10 dark:bg-emerald-500/15 border border-emerald-500/25 dark:border-emerald-400/25 text-emerald-700 dark:text-emerald-300',
    swatch:
      'bg-emerald-500/15 dark:bg-emerald-500/20 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-600 dark:bg-emerald-400',
  },
  teal: {
    key: 'teal',
    container:
      'bg-teal-500/10 dark:bg-teal-500/15 border border-teal-500/25 dark:border-teal-400/25 text-teal-700 dark:text-teal-300',
    swatch:
      'bg-teal-500/15 dark:bg-teal-500/20 border border-teal-500/35 text-teal-700 dark:text-teal-300',
    dot: 'bg-teal-600 dark:bg-teal-400',
  },
  amber: {
    key: 'amber',
    container:
      'bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/25 dark:border-amber-400/25 text-amber-700 dark:text-amber-300',
    swatch:
      'bg-amber-500/15 dark:bg-amber-500/20 border border-amber-500/35 text-amber-700 dark:text-amber-300',
    dot: 'bg-amber-600 dark:bg-amber-400',
  },
  violet: {
    key: 'violet',
    container:
      'bg-violet-500/10 dark:bg-violet-500/15 border border-violet-500/25 dark:border-violet-400/25 text-violet-700 dark:text-violet-300',
    swatch:
      'bg-violet-500/15 dark:bg-violet-500/20 border border-violet-500/35 text-violet-700 dark:text-violet-300',
    dot: 'bg-violet-600 dark:bg-violet-400',
  },
  rose: {
    key: 'rose',
    container:
      'bg-rose-500/10 dark:bg-rose-500/15 border border-rose-500/25 dark:border-rose-400/25 text-rose-700 dark:text-rose-300',
    swatch:
      'bg-rose-500/15 dark:bg-rose-500/20 border border-rose-500/35 text-rose-700 dark:text-rose-300',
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
  if (typeof rawColor !== 'string') return 'indigo';
  const normalized = rawColor.trim().toLowerCase();
  if (!normalized) return 'indigo';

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

  return 'indigo';
}

export function resolveTintedTone(rawColor?: string): TintedToneClasses {
  return TINTED_TONE_MAP[normalizeTintedToneKey(rawColor)];
}
