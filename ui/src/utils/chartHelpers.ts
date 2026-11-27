/**
 * Formats uptime seconds into a human-readable duration string (e.g. "3d 14h 22m" or "42m 10s").
 */
export function formatUptime(seconds: number): string {
  if (!seconds || seconds <= 0) return '0s';
  const sec = Math.floor(seconds);
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;

  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${remSec}s`;
  }
  return `${remSec}s`;
}

/**
 * Calculates and formats throughput in requests per second.
 */
export function formatThroughput(totalRequests: number, range: number | 'today'): string {
  if (!totalRequests || totalRequests <= 0) return '0.00 req/s';
  // If range is 'today', estimate based on elapsed hours today (minimum 1 hour, max 24)
  let hours = typeof range === 'number' ? range : 24;
  if (range === 'today') {
    const now = new Date();
    const pstDate = new Date(now.getTime() - 8 * 3600 * 1000);
    hours = Math.max(1, pstDate.getUTCHours() + pstDate.getUTCMinutes() / 60);
  }
  const totalSeconds = hours * 3600;
  const qps = totalRequests / totalSeconds;
  return `${qps.toFixed(2)} req/s`;
}

export interface Point {
  x: number;
  y: number;
}

const fmt = (n: number): string => {
  const rounded = Number(n.toFixed(1));
  return rounded.toString();
};

/**
 * Generates a smooth cubic Bezier curve SVG path through a series of 2D points.
 */
export function getBezierSplinePath(points: Point[]): string {
  if (!points || points.length === 0) return '';
  if (points.length === 1) return `M ${fmt(points[0].x)},${fmt(points[0].y)}`;

  let d = `M ${fmt(points[0].x)},${fmt(points[0].y)}`;

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i === 0 ? 0 : i - 1];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2 < points.length ? i + 2 : i + 1];

    // Smooth control points using Catmull-Rom to Cubic Bezier conversion factor (1/6)
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;

    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${fmt(cp1x)},${fmt(cp1y)} ${fmt(cp2x)},${fmt(cp2y)} ${fmt(p2.x)},${fmt(p2.y)}`;
  }

  return d;
}

/**
 * Generates a closed area SVG path below the smooth Bezier curve anchored at yBase.
 */
export function getBezierAreaPath(points: Point[], yBase: number): string {
  if (!points || points.length === 0) return '';
  const curvePath = getBezierSplinePath(points);
  const first = points[0];
  const last = points[points.length - 1];
  return `${curvePath} L ${fmt(last.x)},${fmt(yBase)} L ${fmt(first.x)},${fmt(yBase)} Z`;
}

/**
 * Splits a nullable point series into contiguous runs of >= 2 points and generates
 * smooth Bezier spline SVG paths so missing/zero-request intervals break cleanly.
 */
export function getSegmentedBezierPaths(points: ReadonlyArray<Point | null>): string[] {
  const paths: string[] = [];
  let currentRun: Point[] = [];

  for (const pt of points) {
    if (pt !== null) {
      currentRun.push(pt);
    } else {
      if (currentRun.length >= 2) {
        paths.push(getBezierSplinePath(currentRun));
      }
      currentRun = [];
    }
  }
  if (currentRun.length >= 2) {
    paths.push(getBezierSplinePath(currentRun));
  }
  return paths;
}

/**
 * Splits a nullable point series into contiguous runs of >= 2 points and generates
 * closed area SVG paths anchored at yBase.
 */
export function getSegmentedBezierAreaPaths(
  points: ReadonlyArray<Point | null>,
  yBase: number
): string[] {
  const paths: string[] = [];
  let currentRun: Point[] = [];

  for (const pt of points) {
    if (pt !== null) {
      currentRun.push(pt);
    } else {
      if (currentRun.length >= 2) {
        paths.push(getBezierAreaPath(currentRun, yBase));
      }
      currentRun = [];
    }
  }
  if (currentRun.length >= 2) {
    paths.push(getBezierAreaPath(currentRun, yBase));
  }
  return paths;
}

export interface StackedSegment {
  model: string;
  count: number;
  y: number;
  height: number;
}

export interface NiceTicksResult {
  max: number;
  ticks: number[];
}

/**
 * Computes human-readable axis ceiling and evenly spaced ticks for SVG charts.
 */
export function computeNiceTicks(
  maxValue: number,
  targetIntervals: number = 4,
  minCeiling: number = 4
): NiceTicksResult {
  const safeIntervals =
    Number.isFinite(targetIntervals) && targetIntervals >= 1 ? Math.round(targetIntervals) : 4;
  const safeMin = Number.isFinite(minCeiling) && minCeiling > 0 ? minCeiling : 4;
  const effectiveMax =
    Number.isFinite(maxValue) && maxValue > 0 ? Math.max(maxValue, safeMin) : safeMin;

  const rawStep = effectiveMax / safeIntervals;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;
  const stepFactors = [1, 2, 2.5, 5, 10];
  const factor = stepFactors.find((m) => m >= normalized - 1e-12) ?? 10;
  const step = Number((factor * magnitude).toPrecision(12));
  const stepCount = Math.max(1, Math.ceil(Number((effectiveMax / step).toPrecision(12))));
  const max = Number((stepCount * step).toPrecision(12));

  const ticks: number[] = [];
  for (let i = 0; i <= stepCount; i++) {
    ticks.push(Number((i * step).toPrecision(12)));
  }

  return { max, ticks };
}

/**
 * Calculates stacked bar segment offsets and heights for a single time bucket.
 * Base line defaults to y = 140 (legacy fixed canvas) or accepts dynamic yMax.
 * Segments are stacked from bottom (highest y) upwards (decreasing y), optionally separated
 * by a surface-colored gap so adjacent hues remain cleanly distinguishable.
 */
export function getStackedBarSegments<T>(
  point: T,
  allModels: string[],
  getModelCount: (point: T, model: string) => number,
  yMax: number,
  plottingHeight: number = 105,
  baseY: number = 140,
  segmentGap: number = 0
): StackedSegment[] {
  const activeEntries: Array<{ model: string; count: number }> = [];
  let totalActiveCount = 0;
  for (const model of allModels) {
    const count = getModelCount(point, model);
    if (count > 0) {
      activeEntries.push({ model, count });
      totalActiveCount += count;
    }
  }

  if (activeEntries.length === 0) return [];

  const scale = yMax > 0 ? plottingHeight / yMax : 0;

  if (segmentGap <= 0 || activeEntries.length === 1 || scale <= 0) {
    const segments: StackedSegment[] = [];
    let accumulatedCount = 0;

    for (const entry of activeEntries) {
      const segmentHeight = scale > 0 ? Math.max(1, entry.count * scale) : 0;
      const bottomY = baseY - accumulatedCount * scale;
      const topY = bottomY - segmentHeight;

      segments.push({
        model: entry.model,
        count: entry.count,
        y: topY,
        height: segmentHeight,
      });

      accumulatedCount += entry.count;
    }

    return segments;
  }

  const totalActiveHeight = totalActiveCount * scale;
  const maxGapSpace = Math.max(0, totalActiveHeight - activeEntries.length);
  const effectiveGap = Math.min(segmentGap, maxGapSpace / (activeEntries.length - 1));
  const remainingHeight = Math.max(
    activeEntries.length,
    totalActiveHeight - effectiveGap * (activeEntries.length - 1)
  );

  const rawHeights = activeEntries.map(
    (entry) => (entry.count / totalActiveCount) * remainingHeight
  );
  const finalHeights = rawHeights.map((h) => Math.max(1, h));
  const excess = finalHeights.reduce((sum, h) => sum + h, 0) - remainingHeight;
  if (excess > 0.01) {
    let maxIdx = 0;
    for (let i = 1; i < finalHeights.length; i++) {
      if (finalHeights[i] > finalHeights[maxIdx]) maxIdx = i;
    }
    if (finalHeights[maxIdx] - excess >= 1) {
      finalHeights[maxIdx] -= excess;
    }
  }

  const segments: StackedSegment[] = [];
  let cursorY = baseY;
  for (let i = 0; i < activeEntries.length; i++) {
    const h = finalHeights[i];
    const topY = cursorY - h;
    segments.push({
      model: activeEntries[i].model,
      count: activeEntries[i].count,
      y: topY,
      height: h,
    });
    cursorY = topY - effectiveGap;
  }

  return segments;
}

export const DASHBOARD_MODEL_PALETTE: readonly string[] = [
  '#6366F1',
  '#0EA5E9',
  '#10B981',
  '#F59E0B',
  '#8B5CF6',
  '#14B8A6',
  '#F43F5E',
];

export const DASHBOARD_MODEL_PALETTES: Readonly<Record<'light' | 'dark', readonly string[]>> = {
  light: ['#2563EB', '#0891B2', '#059669', '#D97706', '#7C3AED', '#0D9488', '#E11D48'],
  dark: ['#60A5FA', '#22D3EE', '#34D399', '#FBBF24', '#A78BFA', '#2DD4BF', '#FB7185'],
};

export function getDashboardModelPalette(resolvedTheme: 'light' | 'dark'): readonly string[] {
  return resolvedTheme === 'light' ? DASHBOARD_MODEL_PALETTES.light : DASHBOARD_MODEL_PALETTES.dark;
}

export interface StackedHoverMarker {
  y: number;
  color: string;
}

/**
 * Resolves the hover marker dot position and color on a stacked bar or total volume bar.
 * Returns null when total <= 0 and segments are empty, or when the focused model is absent in the bucket.
 */
export function resolveStackedHoverMarker(
  segments: StackedSegment[],
  total: number,
  focusedModel: string | null,
  getYVolume: (value: number) => number,
  getModelColor: (model: string, index: number) => string,
  allModels: string[],
  defaultMarkerColor: string = '#6366F1'
): StackedHoverMarker | null {
  if (total <= 0 && segments.length === 0) {
    return null;
  }

  if (focusedModel !== null) {
    const seg = segments.find((s) => s.model === focusedModel);
    if (!seg) {
      return null;
    }
    const idx = allModels.indexOf(focusedModel);
    return {
      y: seg.y,
      color: getModelColor(focusedModel, idx >= 0 ? idx : 0),
    };
  }

  if (segments.length > 0) {
    return {
      y: segments[segments.length - 1].y,
      color: defaultMarkerColor,
    };
  }

  if (total > 0) {
    return {
      y: getYVolume(total),
      color: defaultMarkerColor,
    };
  }

  return null;
}

/**
 * Computes the horizontal center X coordinate for a bucket slot so sparse and dense series
 * are evenly distributed inside the plotting area without clipping against the Y axis.
 */
export function getSlotCenterX(
  index: number,
  count: number,
  paddingLeft: number,
  plottingWidth: number
): number {
  if (count <= 1) return paddingLeft + plottingWidth / 2;
  return paddingLeft + ((index + 0.5) / count) * plottingWidth;
}

/**
 * Resolves the hovered bucket index from an SVG X offset relative to paddingLeft.
 */
export function resolveHoveredSlotIndex(
  relativeX: number,
  count: number,
  plottingWidth: number
): number {
  if (count <= 1 || relativeX <= 0 || plottingWidth <= 0) return 0;
  if (relativeX >= plottingWidth) return count - 1;
  return Math.max(0, Math.min(count - 1, Math.floor((relativeX / plottingWidth) * count)));
}

/**
 * Computes an adaptive bar width that scales down smoothly for dense bucket counts and
 * narrow viewports while capping sparse bars so they remain well-proportioned.
 */
export function computeAdaptiveBarWidth(plottingWidth: number, count: number): number {
  const safeCount = Math.max(1, count);
  const safeWidth = Math.max(1, plottingWidth);
  const slotWidth = safeWidth / safeCount;
  const maxWidth = safeCount <= 10 ? 24 : safeCount <= 24 ? 20 : 16;

  if (slotWidth <= 3) {
    return Number(Math.max(1.5, slotWidth * 0.68).toFixed(2));
  }

  const gap = Math.max(1.5, slotWidth * 0.22);
  const raw = Math.min(slotWidth * 0.64, slotWidth - gap);
  return Number(Math.min(maxWidth, Math.max(2, raw)).toFixed(2));
}

/**
 * Computes evenly spaced X-axis tick indices based on available plotting width without overlap.
 */
export function computeXAxisLabelIndices(
  count: number,
  plottingWidth: number,
  minLabelSpacingPx: number = 58
): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];

  const safeWidth = Math.max(1, plottingWidth);
  const safeSpacing = Math.max(24, minLabelSpacingPx);
  const maxLabels = Math.max(2, Math.min(8, Math.floor(safeWidth / safeSpacing)));

  if (count <= maxLabels) {
    return Array.from({ length: count }, (_, i) => i);
  }

  const step = Math.max(1, Math.ceil((count - 1) / (maxLabels - 1)));
  const indices: number[] = [];
  for (let i = 0; i < count; i += step) {
    indices.push(i);
  }

  const lastIdx = indices[indices.length - 1];
  if (lastIdx !== count - 1) {
    const slotWidth = safeWidth / count;
    if (indices.length > 1 && (count - 1 - lastIdx) * slotWidth < safeSpacing * 0.72) {
      indices.pop();
    }
    indices.push(count - 1);
  }

  return indices;
}

/**
 * Formats a bucket timestamp into a clear interval range string for chart tooltips.
 */
export function formatBucketRangeLabel(bucketTime: string, bucketMinutes?: number): string {
  if (!bucketTime || !bucketMinutes || bucketMinutes <= 1) {
    return bucketTime;
  }

  const trimmed = bucketTime.trim();
  const spaceIdx = trimmed.lastIndexOf(' ');
  const datePart = spaceIdx >= 0 ? trimmed.slice(0, spaceIdx) : '';
  const timePart = spaceIdx >= 0 ? trimmed.slice(spaceIdx + 1) : trimmed;
  const match = /^(\d{2}):(\d{2})$/.exec(timePart);
  if (!match) return bucketTime;

  const startHours = parseInt(match[1], 10);
  const startMins = parseInt(match[2], 10);
  const endTotalMins = (startHours * 60 + startMins + bucketMinutes) % (24 * 60);
  const endHours = String(Math.floor(endTotalMins / 60)).padStart(2, '0');
  const endMins = String(endTotalMins % 60).padStart(2, '0');
  const prefix = datePart ? `${datePart} ` : '';
  return `${prefix}${timePart}–${endHours}:${endMins}`;
}

/**
 * Formats Y-axis volume ticks compactly from 1,000 upwards (e.g. 1K, 1.2K, 1.5M).
 */
export function formatCompactCount(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${Number((value / 1_000_000).toFixed(1))}M`;
  }
  if (abs >= 1_000) {
    return `${Number((value / 1_000).toFixed(1))}K`;
  }
  return Number.isInteger(value) ? value.toString() : Number(value.toFixed(1)).toString();
}

/**
 * Formats Y-axis latency ticks cleanly in ms or s (for >= 1000ms).
 */
export function formatLatencyTick(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms';
  if (ms >= 1000) {
    return `${Number((ms / 1000).toFixed(1))}s`;
  }
  return `${Math.round(ms)}ms`;
}

/**
 * Formats X-axis tick labels, annotating MM-DD on day boundaries in multi-day ranges.
 */
export function formatXAxisTimeLabel(
  rawTime: string,
  prevShownRawTime: string | null,
  isMultiDay: boolean
): string {
  const trimmed = (rawTime || '').trim();
  const spaceIdx = trimmed.indexOf(' ');
  if (spaceIdx < 0) return trimmed;

  const datePart = trimmed.slice(0, spaceIdx);
  const timePart = trimmed.slice(spaceIdx + 1);
  if (!isMultiDay) return timePart;

  const prevDate =
    prevShownRawTime && prevShownRawTime.includes(' ') ? prevShownRawTime.split(' ')[0] : null;
  if (prevDate !== datePart) {
    const mmdd = datePart.length >= 10 ? datePart.slice(5, 10) : datePart;
    return `${mmdd} ${timePart}`;
  }
  return timePart;
}
