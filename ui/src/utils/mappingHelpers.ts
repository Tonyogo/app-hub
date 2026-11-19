export type MappingEffortLevel = 'low' | 'medium' | 'high' | 'xhigh';

export interface MappingEntry {
  id: string;
  source: string;
  target: string;
  strategy?: string;
}

/**
 * Detects whether the targets in a mapping target string uniformly have a -low, -medium, -high, or -xhigh suffix.
 * Returns the detected level, or null if suffixes are absent, non-uniform, or target is empty.
 */
export function detectTargetEffortSuffix(target: string): MappingEffortLevel | null {
  const trimmed = typeof target === 'string' ? target.trim() : '';
  if (!trimmed) return null;

  const parts = trimmed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  let commonLevel: MappingEffortLevel | null = null;

  for (const part of parts) {
    const match = part.match(/^(.+)-(low|medium|xhigh|high)$/i);
    if (!match || match[1].trim().length === 0) {
      return null;
    }
    const level = match[2].toLowerCase() as MappingEffortLevel;
    if (commonLevel === null) {
      commonLevel = level;
    } else if (commonLevel !== level) {
      return null;
    }
  }

  return commonLevel;
}

/**
 * Toggles a -low, -medium, -high, or -xhigh suffix on a single or comma-separated target string.
 * If the current detected uniform level equals the clicked level, strips the suffix (toggles off).
 * Otherwise, replaces or appends the suffix across all target models.
 */
export function toggleTargetEffortSuffix(target: string, level: MappingEffortLevel): string {
  const trimmed = typeof target === 'string' ? target.trim() : '';
  if (!trimmed) return '';

  const parts = trimmed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return '';

  const activeLevel = detectTargetEffortSuffix(target);
  const shouldToggleOff = activeLevel === level;

  const updatedParts = parts.map((part) => {
    const match = part.match(/^(.+)-(low|medium|xhigh|high)$/i);
    const base = match && match[1].trim().length > 0 ? match[1].trim() : part.trim();
    if (shouldToggleOff) {
      return base;
    }
    return `${base}-${level}`;
  });

  return updatedParts.join(', ');
}

export function parseMappingsObjectToEntries(mappings: Record<string, unknown>): MappingEntry[] {
  if (!mappings || typeof mappings !== 'object') return [];
  return Object.entries(mappings).map(([source, val]) => {
    if (Array.isArray(val)) {
      return {
        id: Math.random().toString(36).substring(2, 9),
        source,
        target: val.map((s) => String(s)).join(', '),
        strategy: '',
      };
    }
    if (val && typeof val === 'object') {
      const valObj = val as Record<string, unknown>;
      if ('targets' in valObj && Array.isArray(valObj.targets)) {
        return {
          id: Math.random().toString(36).substring(2, 9),
          source,
          target: valObj.targets.map((s) => String(s)).join(', '),
          strategy: typeof valObj.strategy === 'string' ? valObj.strategy : '',
        };
      }
      if ('target' in valObj) {
        return {
          id: Math.random().toString(36).substring(2, 9),
          source,
          target: String(valObj.target || ''),
          strategy: typeof valObj.strategy === 'string' ? valObj.strategy : '',
        };
      }
    }
    return {
      id: Math.random().toString(36).substring(2, 9),
      source,
      target: String(val || ''),
      strategy: '',
    };
  });
}

export function serializeEntriesToMappingsObject(
  entries: MappingEntry[]
): Record<string, string | string[]> {
  const obj: Record<string, string | string[]> = {};
  for (const e of entries) {
    const sourceTrimmed = e.source.trim();
    if (sourceTrimmed) {
      const targetTrimmed = e.target.trim();
      if (targetTrimmed.includes(',')) {
        const parts = targetTrimmed
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (parts.length > 1) {
          obj[sourceTrimmed] = parts;
        } else if (parts.length === 1) {
          obj[sourceTrimmed] = parts[0];
        } else {
          obj[sourceTrimmed] = '';
        }
      } else {
        obj[sourceTrimmed] = targetTrimmed;
      }
    }
  }
  return obj;
}
