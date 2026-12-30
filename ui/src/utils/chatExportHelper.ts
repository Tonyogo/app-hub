import { formatFileSize, type PlaygroundAttachment } from './fileAttachmentHelper';
import { formatThinkingLevelLabel } from './modelHelpers';
import type {
  PlaygroundChatSession,
  PlaygroundChatTurn,
  GroundingMetadata,
} from './playgroundChatHelper';
import type {
  GroupChatSession,
  GroupChatMessage,
  GroupAgentMember,
  GroupOrchestrationMode,
} from './agentGroupChatHelper';

export type ChatExportFormat = 'markdown' | 'json';

export interface ChatExportLabels {
  userRole?: string;
  modelRole?: string;
  systemInstruction?: string;
  thinkingProcess?: string;
  attachments?: string;
  searchSources?: string;
  searchQueries?: string;
  roundtableTopic?: string;
  participants?: string;
  orchestrationMode?: string;
  modeAuditSynthesis?: string;
  modePhasedDebate?: string;
  phaseAudit?: string;
  phaseRebuttal?: string;
  phaseSynthesis?: string;
  summaryBadge?: string;
  consensusBadge?: string;
  passedBadge?: string;
  nextMentionPrefix?: string;
  modelLabel?: string;
  exportedAtLabel?: string;
  temperatureLabel?: string;
  maxTokensLabel?: string;
  thinkingLabel?: string;
  searchLabel?: string;
  maxAutoRoundsLabel?: string;
  enabledLabel?: string;
  disabledLabel?: string;
  standbyLabel?: string;
  errorLabel?: string;
  untitledPlayground?: string;
  untitledRoundtable?: string;
}

const DEFAULT_LABELS: Required<ChatExportLabels> = {
  userRole: 'User',
  modelRole: 'Model',
  systemInstruction: 'System Instruction',
  thinkingProcess: 'Thinking Process',
  attachments: 'Attachments',
  searchSources: 'Search Sources',
  searchQueries: 'Search Queries',
  roundtableTopic: 'Roundtable Topic',
  participants: 'Participants',
  orchestrationMode: 'Orchestration Mode',
  modeAuditSynthesis: 'Audit & Verdict',
  modePhasedDebate: 'Phased Debate',
  phaseAudit: 'Parallel Audit',
  phaseRebuttal: 'Cross-Review',
  phaseSynthesis: 'Final Verdict',
  summaryBadge: 'Roundtable Summary',
  consensusBadge: 'Consensus Reached',
  passedBadge: 'Passed',
  nextMentionPrefix: 'Invited',
  modelLabel: 'Model',
  exportedAtLabel: 'Exported At',
  temperatureLabel: 'Temperature',
  maxTokensLabel: 'Max Tokens',
  thinkingLabel: 'Thinking',
  searchLabel: 'Web Search',
  maxAutoRoundsLabel: 'Max Auto Rounds',
  enabledLabel: 'On',
  disabledLabel: 'Off',
  standbyLabel: 'Standby',
  errorLabel: 'Error',
  untitledPlayground: 'Playground Chat',
  untitledRoundtable: 'Agent Roundtable',
};

function mergeLabels(labels?: ChatExportLabels): Required<ChatExportLabels> {
  if (!labels) return DEFAULT_LABELS;
  return {
    ...DEFAULT_LABELS,
    ...Object.fromEntries(
      Object.entries(labels).filter(([, value]) => typeof value === 'string' && value.length > 0)
    ),
  } as Required<ChatExportLabels>;
}

function padTwo(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Formats a Date into `YYYY-MM-DD HH:mm:ss` using local calendar fields.
 */
export function formatExportTimestamp(timestampMs: number): string {
  const date = Number.isFinite(timestampMs) ? new Date(timestampMs) : new Date();
  const y = date.getFullYear();
  const m = padTwo(date.getMonth() + 1);
  const d = padTwo(date.getDate());
  const hh = padTwo(date.getHours());
  const mm = padTwo(date.getMinutes());
  const ss = padTwo(date.getSeconds());
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

/**
 * Formats a Date into `YYYYMMDD-HHmm` for export filenames.
 */
export function formatExportFilenameTimestamp(date: Date = new Date()): string {
  return `${date.getFullYear()}${padTwo(date.getMonth() + 1)}${padTwo(date.getDate())}-${padTwo(
    date.getHours()
  )}${padTwo(date.getMinutes())}`;
}

/**
 * Sanitizes a session title into a safe download filename with timestamp and extension.
 */
export function sanitizeExportFilename(
  title: string,
  fallback: string,
  extension: string,
  date: Date = new Date()
): string {
  const cleanExt = extension.replace(/^\.+/, '').toLowerCase() || 'txt';
  const rawBase = (title || '').trim() || fallback;
  const sanitizedBase = rawBase
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 64);

  const finalBase = sanitizedBase || fallback;
  const stamp = formatExportFilenameTimestamp(date);
  return `${finalBase}_${stamp}.${cleanExt}`;
}

function formatGroundingMarkdown(
  grounding: GroundingMetadata | undefined,
  labels: Required<ChatExportLabels>
): string[] {
  if (!grounding) return [];
  const lines: string[] = [];
  const queries = (grounding.webSearchQueries || []).filter((q) => q.trim().length > 0);
  const chunks = (grounding.groundingChunks || []).filter((c) => c.web?.uri);

  if (queries.length > 0) {
    lines.push(
      `> **${labels.searchQueries}**: ${queries.map((q) => `\`${q.replace(/`/g, "'")}\``).join(', ')}`
    );
  }
  if (chunks.length > 0) {
    lines.push(`**${labels.searchSources}:**`);
    for (const chunk of chunks) {
      const uri = chunk.web?.uri || '';
      const title = (chunk.web?.title || uri).replace(/\[|\]/g, '');
      lines.push(`- [${title}](${uri})`);
    }
  }
  return lines;
}

function formatAttachmentMarkdown(
  attachments: ReadonlyArray<PlaygroundAttachment> | undefined,
  labels: Required<ChatExportLabels>
): string[] {
  if (!attachments || attachments.length === 0) return [];
  const lines: string[] = [`**${labels.attachments}:**`];
  for (const att of attachments) {
    lines.push(`- \`${att.name}\` (${att.category}, ${formatFileSize(att.size)})`);
    if (att.category === 'text' && att.textContent && att.textContent.trim().length > 0) {
      const safeFence = att.textContent.includes('```') ? '~~~~' : '```';
      lines.push('');
      lines.push(`<details>`);
      lines.push(`<summary>${att.name}</summary>`);
      lines.push('');
      lines.push(safeFence);
      lines.push(att.textContent.trimEnd());
      lines.push(safeFence);
      lines.push('');
      lines.push('</details>');
    }
  }
  return lines;
}

function formatThinkingMarkdown(
  thinking: string | undefined,
  labels: Required<ChatExportLabels>
): string[] {
  if (!thinking || thinking.trim().length === 0) return [];
  return [
    '<details>',
    `<summary>${labels.thinkingProcess}</summary>`,
    '',
    thinking.trim(),
    '',
    '</details>',
  ];
}

function formatMetricsBadge(item: {
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
}): string | null {
  const parts: string[] = [];
  if (typeof item.latencyMs === 'number' && item.latencyMs > 0) {
    parts.push(`${(item.latencyMs / 1000).toFixed(2)}s`);
  }
  if (typeof item.inputTokens === 'number' || typeof item.outputTokens === 'number') {
    const inTok = item.inputTokens ?? 0;
    const outTok = item.outputTokens ?? 0;
    parts.push(`${inTok} in / ${outTok} out tokens`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function resolvePlaygroundEffectiveModel(
  session: PlaygroundChatSession,
  overrideModel?: string
): string {
  if (overrideModel && overrideModel.trim()) {
    return overrideModel.trim();
  }
  if (session.isCustomModel && session.customModelName.trim()) {
    return session.customModelName.trim();
  }
  return session.model || 'gemini-flash-lite-latest';
}

function sanitizePlaygroundAttachmentForJson(
  att: PlaygroundAttachment
): Omit<PlaygroundAttachment, 'base64Data' | 'dataUrl'> & { omittedBinaryData?: boolean } {
  const hasBinary = Boolean(att.base64Data || att.dataUrl);
  const { base64Data: _b, dataUrl: _d, ...rest } = att;
  return hasBinary ? { ...rest, omittedBinaryData: true } : rest;
}

function formatPlaygroundTurnMarkdown(
  turn: PlaygroundChatTurn,
  labels: Required<ChatExportLabels>
): string {
  const roleLabel = turn.role === 'user' ? labels.userRole : labels.modelRole;
  const timeStr = formatExportTimestamp(turn.timestamp);
  const headerSuffix = turn.isError ? ` [${labels.errorLabel}]` : '';

  const blocks: string[] = [`### ${roleLabel}${headerSuffix} · ${timeStr}`];

  const metrics = formatMetricsBadge(turn);
  if (metrics) {
    blocks.push(`> ${metrics}`);
  }

  const attLines = formatAttachmentMarkdown(turn.attachments, labels);
  if (attLines.length > 0) {
    blocks.push(attLines.join('\n'));
  }

  const thinkingLines = formatThinkingMarkdown(turn.thinking, labels);
  if (thinkingLines.length > 0) {
    blocks.push(thinkingLines.join('\n'));
  }

  if (turn.content && turn.content.trim().length > 0) {
    blocks.push(turn.content.trim());
  }

  const groundingLines = formatGroundingMarkdown(turn.groundingMetadata, labels);
  if (groundingLines.length > 0) {
    blocks.push(groundingLines.join('\n'));
  }

  return blocks.join('\n\n');
}

/**
 * Formats a Playground chat session into a clean, readable Markdown document.
 */
export function formatPlaygroundSessionAsMarkdown(
  session: PlaygroundChatSession,
  options?: {
    labels?: ChatExportLabels;
    exportedAt?: Date;
    effectiveModel?: string;
  }
): string {
  const labels = mergeLabels(options?.labels);
  const exportedAt = options?.exportedAt ?? new Date();
  const title = session.title.trim() || labels.untitledPlayground;
  const effectiveModel = resolvePlaygroundEffectiveModel(session, options?.effectiveModel);

  const lines: string[] = [`# ${title}`, ''];

  lines.push(`- **${labels.exportedAtLabel}**: ${formatExportTimestamp(exportedAt.getTime())}`);
  lines.push(`- **${labels.modelLabel}**: \`${effectiveModel}\``);
  const thinkingSummary = session.thinkingEnabled
    ? `${labels.enabledLabel} (${formatThinkingLevelLabel(session.thinkingLevel)})`
    : labels.disabledLabel;
  lines.push(
    `- **${labels.temperatureLabel}**: ${session.temperature} | **${labels.maxTokensLabel}**: ${session.maxTokens} | **${labels.thinkingLabel}**: ${thinkingSummary} | **${labels.searchLabel}**: ${session.searchEnabled ? labels.enabledLabel : labels.disabledLabel}`
  );

  if (session.systemInstruction && session.systemInstruction.trim().length > 0) {
    lines.push('');
    lines.push(`## ${labels.systemInstruction}`);
    lines.push('');
    lines.push(session.systemInstruction.trim());
  }

  if (session.turns.length > 0) {
    lines.push('');
    lines.push('---');
    for (const turn of session.turns) {
      lines.push('');
      lines.push(formatPlaygroundTurnMarkdown(turn, labels));
      lines.push('');
      lines.push('---');
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * Serializes a Playground chat session into structured JSON, omitting large binary blobs.
 */
export function formatPlaygroundSessionAsJson(
  session: PlaygroundChatSession,
  options?: {
    exportedAt?: Date;
    effectiveModel?: string;
  }
): string {
  const exportedAt = options?.exportedAt ?? new Date();
  const effectiveModel = resolvePlaygroundEffectiveModel(session, options?.effectiveModel);

  const sanitizedSession = {
    ...session,
    effectiveModel,
    turns: session.turns.map((turn) => {
      if (!turn.attachments || turn.attachments.length === 0) {
        return turn;
      }
      return {
        ...turn,
        attachments: turn.attachments.map(sanitizePlaygroundAttachmentForJson),
      };
    }),
  };

  return JSON.stringify(
    {
      exportVersion: 1,
      app: 'playground',
      exportedAt: exportedAt.toISOString(),
      session: sanitizedSession,
    },
    null,
    2
  );
}

function resolveGroupOrchestrationLabel(
  mode: GroupOrchestrationMode | undefined,
  labels: Required<ChatExportLabels>
): string {
  return mode === 'audit_synthesis' ? labels.modeAuditSynthesis : labels.modePhasedDebate;
}

function formatGroupMemberLine(
  member: GroupAgentMember,
  labels: Required<ChatExportLabels>
): string {
  const flags: string[] = [`\`${member.model}\``];
  if (member.thinkingEnabled) {
    flags.push(`${labels.thinkingLabel} (${formatThinkingLevelLabel(member.thinkingLevel)})`);
  }
  if (member.searchEnabled) flags.push(labels.searchLabel);
  if (!member.enabled) flags.push(labels.standbyLabel);
  const rolePart = member.roleTitle ? ` (${member.roleTitle})` : '';
  return `- **${member.name}**${rolePart} — ${flags.join(' · ')}`;
}

function formatGroupMessageBadges(
  msg: GroupChatMessage,
  labels: Required<ChatExportLabels>
): string[] {
  const badges: string[] = [];
  if (msg.model) {
    badges.push(`${labels.modelLabel}: \`${msg.model}\``);
  }
  if (msg.isSummary) {
    badges.push(labels.summaryBadge);
  } else if (msg.phase === 'audit') {
    badges.push(labels.phaseAudit);
  } else if (msg.phase === 'rebuttal') {
    badges.push(labels.phaseRebuttal);
  } else if (msg.phase === 'synthesis') {
    badges.push(labels.phaseSynthesis);
  }
  if (msg.reachedConsensus) {
    badges.push(labels.consensusBadge);
  }
  if (msg.passed) {
    badges.push(labels.passedBadge);
  }
  if (msg.nextAgentMention) {
    badges.push(`${labels.nextMentionPrefix} @${msg.nextAgentMention}`);
  }
  const metrics = formatMetricsBadge(msg);
  if (metrics) {
    badges.push(metrics);
  }
  return badges;
}

function formatGroupMessageMarkdown(
  msg: GroupChatMessage,
  labels: Required<ChatExportLabels>
): string {
  const timeStr = formatExportTimestamp(msg.timestamp);
  const roleSuffix = msg.senderType === 'agent' && msg.senderRole ? ` · ${msg.senderRole}` : '';
  const errorSuffix = msg.isError ? ` [${labels.errorLabel}]` : '';
  const blocks: string[] = [`### ${msg.senderName}${roleSuffix}${errorSuffix} · ${timeStr}`];

  const metaBadges = formatGroupMessageBadges(msg, labels);
  if (metaBadges.length > 0) {
    blocks.push(`> ${metaBadges.join(' | ')}`);
  }

  const attLines = formatAttachmentMarkdown(msg.attachments, labels);
  if (attLines.length > 0) {
    blocks.push(attLines.join('\n'));
  }

  const thinkingLines = formatThinkingMarkdown(msg.thinking, labels);
  if (thinkingLines.length > 0) {
    blocks.push(thinkingLines.join('\n'));
  }

  if (msg.content && msg.content.trim().length > 0) {
    blocks.push(msg.content.trim());
  }

  const groundingLines = formatGroundingMarkdown(msg.groundingMetadata, labels);
  if (groundingLines.length > 0) {
    blocks.push(groundingLines.join('\n'));
  }

  return blocks.join('\n\n');
}

/**
 * Formats an Agent Roundtable group chat session into a structured Markdown transcript.
 */
export function formatGroupChatSessionAsMarkdown(
  session: GroupChatSession,
  options?: {
    labels?: ChatExportLabels;
    exportedAt?: Date;
  }
): string {
  const labels = mergeLabels(options?.labels);
  const exportedAt = options?.exportedAt ?? new Date();
  const title = session.title.trim() || labels.untitledRoundtable;

  const lines: string[] = [`# ${title}`, ''];
  lines.push(`- **${labels.exportedAtLabel}**: ${formatExportTimestamp(exportedAt.getTime())}`);
  lines.push(
    `- **${labels.orchestrationMode}**: ${resolveGroupOrchestrationLabel(
      session.orchestrationMode,
      labels
    )} | **${labels.maxAutoRoundsLabel}**: ${session.maxAutoRounds}`
  );

  if (session.topic && session.topic.trim().length > 0) {
    lines.push('');
    lines.push(`## ${labels.roundtableTopic}`);
    lines.push('');
    lines.push(session.topic.trim());
  }

  if (session.members.length > 0) {
    lines.push('');
    lines.push(`## ${labels.participants}`);
    lines.push('');
    for (const member of session.members) {
      lines.push(formatGroupMemberLine(member, labels));
    }
  }

  if (session.messages.length > 0) {
    lines.push('');
    lines.push('---');
    for (const msg of session.messages) {
      lines.push('');
      lines.push(formatGroupMessageMarkdown(msg, labels));
      lines.push('');
      lines.push('---');
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * Serializes an Agent Roundtable group chat session into structured JSON.
 */
export function formatGroupChatSessionAsJson(
  session: GroupChatSession,
  options?: {
    exportedAt?: Date;
  }
): string {
  const exportedAt = options?.exportedAt ?? new Date();
  const sanitizedSession = {
    ...session,
    messages: session.messages.map((msg) => {
      if (!msg.attachments || msg.attachments.length === 0) {
        return msg;
      }
      return {
        ...msg,
        attachments: msg.attachments.map(sanitizePlaygroundAttachmentForJson),
      };
    }),
  };
  return JSON.stringify(
    {
      exportVersion: 1,
      app: 'agentGroupChat',
      exportedAt: exportedAt.toISOString(),
      session: sanitizedSession,
    },
    null,
    2
  );
}

interface ExportAnchorElementLike {
  href: string;
  download: string;
  style: { display: string };
  click: () => void;
}

interface ExportTextareaElementLike {
  value: string;
  style: { position: string; opacity: string };
  setAttribute: (name: string, value: string) => void;
  select: () => void;
}

interface ExportDocumentLike {
  createElement: (tag: string) => ExportAnchorElementLike | ExportTextareaElementLike;
  body?: {
    appendChild: (node: ExportAnchorElementLike | ExportTextareaElementLike) => void;
    removeChild: (node: ExportAnchorElementLike | ExportTextareaElementLike) => void;
  } | null;
  execCommand?: (command: string) => boolean;
}

interface ExportUrlLike {
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
}

interface ExportNavigatorLike {
  clipboard?: {
    writeText?: (text: string) => Promise<void>;
  };
}

/**
 * Triggers a browser file download for text-based content (Markdown / JSON).
 */
export function triggerTextFileDownload(
  content: string,
  filename: string,
  mimeType: string = 'text/plain;charset=utf-8'
): void {
  const globalScope = globalThis as unknown as {
    document?: ExportDocumentLike;
    URL?: ExportUrlLike;
  };
  const doc = globalScope.document;
  const urlApi = globalScope.URL;
  if (!doc || !doc.body || !urlApi?.createObjectURL || typeof Blob === 'undefined') return;

  const blob = new Blob([content], { type: mimeType });
  const url = urlApi.createObjectURL(blob);
  const anchor = doc.createElement('a') as ExportAnchorElementLike;
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  doc.body.appendChild(anchor);
  anchor.click();
  doc.body.removeChild(anchor);
  setTimeout(() => {
    urlApi.revokeObjectURL?.(url);
  }, 1000);
}

/**
 * Copies text to clipboard using the Clipboard API with a hidden textarea fallback.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  const globalScope = globalThis as unknown as {
    document?: ExportDocumentLike;
    navigator?: ExportNavigatorLike;
  };
  const nav = globalScope.navigator;
  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy execCommand fallback
    }
  }

  const doc = globalScope.document;
  if (!doc || !doc.body || typeof doc.execCommand !== 'function') return false;
  try {
    const textarea = doc.createElement('textarea') as ExportTextareaElementLike;
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    doc.body.appendChild(textarea);
    textarea.select();
    const ok = doc.execCommand('copy');
    doc.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
