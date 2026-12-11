import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  sanitizeExportFilename,
  formatPlaygroundSessionAsMarkdown,
  formatPlaygroundSessionAsJson,
  formatGroupChatSessionAsMarkdown,
  formatGroupChatSessionAsJson,
} from '../ui/src/utils/chatExportHelper';
import type { PlaygroundChatSession } from '../ui/src/utils/playgroundChatHelper';
import type { GroupChatSession } from '../ui/src/utils/agentGroupChatHelper';
import { en } from '../ui/src/i18n/locales/en';
import { zh } from '../ui/src/i18n/locales/zh';

describe('chatExportHelper', () => {
  const fixedDate = new Date(2026, 11, 8, 15, 40, 5); // 2026-12-08 15:40:05 local

  describe('sanitizeExportFilename', () => {
    it('sanitizes unsafe filename characters and appends timestamp and extension', () => {
      const name = sanitizeExportFilename('Architecture: /Review? *2026*', 'chat', 'md', fixedDate);
      expect(name).toBe('Architecture-Review-2026_20261208-1540.md');
    });

    it('preserves CJK characters and falls back when title is empty or punctuation-only', () => {
      expect(sanitizeExportFilename('边缘网关架构讨论', 'chat', '.json', fixedDate)).toBe(
        '边缘网关架构讨论_20261208-1540.json'
      );
      expect(sanitizeExportFilename('   ///   ', 'playground-chat', 'md', fixedDate)).toBe(
        'playground-chat_20261208-1540.md'
      );
    });
  });

  describe('Playground export formatting', () => {
    const sampleSession: PlaygroundChatSession = {
      id: 'pg-1',
      title: 'Edge Gateway Design',
      isCustomTitle: true,
      createdAt: fixedDate.getTime() - 60_000,
      updatedAt: fixedDate.getTime(),
      protocol: 'gemini',
      searchEnabled: true,
      model: 'gemini-4-latest',
      isCustomModel: true,
      customModelName: 'gemini-4-hydrogen-high',
      temperature: 0.7,
      maxTokens: 8192,
      stream: true,
      thinkingEnabled: true,
      systemInstruction: 'You are a distributed systems architect.',
      turns: [
        {
          id: 'u1',
          role: 'user',
          content: 'Review this config snippet.',
          timestamp: fixedDate.getTime() - 30_000,
          attachments: [
            {
              id: 'att-img',
              name: 'diagram.png',
              size: 2048,
              type: 'image/png',
              category: 'image',
              base64Data: 'AAAA_VERY_LONG_BASE64_IMAGE_PAYLOAD',
              dataUrl: 'data:image/png;base64,AAAA_VERY_LONG_BASE64_IMAGE_PAYLOAD',
            },
            {
              id: 'att-txt',
              name: 'wrangler.toml',
              size: 128,
              type: 'text/plain',
              category: 'text',
              textContent: 'name = "app-hub"',
            },
          ],
        },
        {
          id: 'a1',
          role: 'assistant',
          content: 'Looks solid. Consider setting explicit KV TTLs.',
          thinking: 'Check KV caching and isolate lifecycle constraints.',
          latencyMs: 1450,
          inputTokens: 120,
          outputTokens: 45,
          timestamp: fixedDate.getTime() - 10_000,
          groundingMetadata: {
            webSearchQueries: ['cloudflare workers kv ttl'],
            groundingChunks: [
              {
                web: {
                  title: 'Cloudflare KV Docs',
                  uri: 'https://developers.cloudflare.com/kv/',
                },
              },
            ],
          },
        },
        {
          id: 'a2',
          role: 'assistant',
          content: 'Upstream timeout',
          isError: true,
          timestamp: fixedDate.getTime(),
        },
      ],
    };

    it('formats Playground session as Markdown with metadata, system prompt, attachments, thinking, and grounding', () => {
      const md = formatPlaygroundSessionAsMarkdown(sampleSession, { exportedAt: fixedDate });

      expect(md).toContain('# Edge Gateway Design');
      expect(md).toContain('`gemini-4-hydrogen-high`');
      expect(md).toContain('On (High)');
      expect(md).toContain('## System Instruction');
      expect(md).toContain('You are a distributed systems architect.');
      expect(md).toContain('`diagram.png` (image, 2.0 KB)');
      expect(md).toContain('name = "app-hub"');
      expect(md).not.toContain('AAAA_VERY_LONG_BASE64_IMAGE_PAYLOAD');
      expect(md).toContain('<summary>Thinking Process</summary>');
      expect(md).toContain('Check KV caching and isolate lifecycle constraints.');
      expect(md).toContain('1.45s · 120 in / 45 out tokens');
      expect(md).toContain('`cloudflare workers kv ttl`');
      expect(md).toContain('[Cloudflare KV Docs](https://developers.cloudflare.com/kv/)');
      expect(md).toContain('### Model [Error]');

      const xhighMd = formatPlaygroundSessionAsMarkdown(
        { ...sampleSession, thinkingLevel: 'xhigh' },
        { exportedAt: fixedDate }
      );
      expect(xhighMd).toContain('On (XHigh)');
    });

    it('formats Playground session as JSON and strips binary image blobs', () => {
      const jsonStr = formatPlaygroundSessionAsJson(sampleSession, { exportedAt: fixedDate });
      const parsed = JSON.parse(jsonStr) as {
        exportVersion: number;
        app: string;
        exportedAt: string;
        session: PlaygroundChatSession & {
          effectiveModel: string;
          turns: Array<{
            attachments?: Array<{
              name: string;
              base64Data?: string;
              dataUrl?: string;
              textContent?: string;
              omittedBinaryData?: boolean;
            }>;
          }>;
        };
      };

      expect(parsed.exportVersion).toBe(1);
      expect(parsed.app).toBe('playground');
      expect(parsed.exportedAt).toBe(fixedDate.toISOString());
      expect(parsed.session.effectiveModel).toBe('gemini-4-hydrogen-high');

      const imgAtt = parsed.session.turns[0].attachments?.[0];
      expect(imgAtt?.name).toBe('diagram.png');
      expect(imgAtt?.base64Data).toBeUndefined();
      expect(imgAtt?.dataUrl).toBeUndefined();
      expect(imgAtt?.omittedBinaryData).toBe(true);

      const txtAtt = parsed.session.turns[0].attachments?.[1];
      expect(txtAtt?.textContent).toBe('name = "app-hub"');
      expect(txtAtt?.omittedBinaryData).toBeUndefined();
    });
  });

  describe('Agent Roundtable export formatting', () => {
    const sampleGroupSession: GroupChatSession = {
      id: 'gc-1',
      title: '架构评审圆桌',
      templateId: 'tech_review',
      orchestrationMode: 'audit_synthesis',
      synthesizerAgentId: 'arch',
      topic: '评估边缘网关多节点健康检查策略',
      maxAutoRounds: 2,
      maxTokens: 4096,
      createdAt: fixedDate.getTime() - 120_000,
      updatedAt: fixedDate.getTime(),
      members: [
        {
          id: 'pm',
          name: '产品经理',
          roleTitle: '需求与体验',
          avatarColor: 'from-amber-500 to-orange-600',
          systemPrompt: 'Focus on UX.',
          model: 'gemini-flash-latest',
          thinkingEnabled: false,
          searchEnabled: true,
          temperature: 0.7,
          enabled: true,
        },
        {
          id: 'arch',
          name: '首席架构师',
          roleTitle: '高可用与容灾',
          avatarColor: 'from-blue-500 to-cyan-600',
          systemPrompt: 'Focus on resilience.',
          model: 'gemini-4-latest',
          thinkingEnabled: true,
          searchEnabled: false,
          temperature: 0.5,
          enabled: true,
        },
        {
          id: 'observer',
          name: '安全顾问',
          roleTitle: '合规审查',
          avatarColor: 'from-emerald-500 to-teal-600',
          systemPrompt: 'Observe only.',
          model: 'gemini-flash-lite-latest',
          thinkingEnabled: false,
          temperature: 0.3,
          enabled: false,
        },
      ],
      messages: [
        {
          id: 'm1',
          senderType: 'user',
          senderName: '主持人',
          content: '请各位针对 3 振熔断机制发表看法。',
          timestamp: fixedDate.getTime() - 90_000,
        },
        {
          id: 'm2',
          senderType: 'agent',
          agentId: 'pm',
          senderName: '产品经理',
          senderRole: '需求与体验',
          model: 'gemini-flash-latest',
          phase: 'audit',
          batchId: 'batch_1',
          content: '建议熔断触发后给出明确恢复倒计时提示。',
          nextAgentMention: '首席架构师',
          latencyMs: 920,
          inputTokens: 200,
          outputTokens: 60,
          timestamp: fixedDate.getTime() - 60_000,
        },
        {
          id: 'm3',
          senderType: 'agent',
          agentId: 'arch',
          senderName: '首席架构师',
          senderRole: '高可用与容灾',
          model: 'gemini-4-latest',
          phase: 'synthesis',
          reachedConsensus: true,
          thinking: 'Evaluate half-open probe concurrency risk.',
          content: '采用 180 秒冷却窗口与单次半开探测。',
          groundingMetadata: {
            webSearchQueries: ['circuit breaker half open pattern'],
            groundingChunks: [
              {
                web: {
                  title: 'Circuit Breaker Pattern',
                  uri: 'https://martinfowler.com/bliki/CircuitBreaker.html',
                },
              },
            ],
          },
          timestamp: fixedDate.getTime() - 20_000,
        },
      ],
    };

    it('formats Agent Roundtable session as Markdown with topic, participants, phases, badges, and thinking', () => {
      const md = formatGroupChatSessionAsMarkdown(sampleGroupSession, {
        exportedAt: fixedDate,
        labels: {
          roundtableTopic: '圆桌议题',
          participants: '参会成员',
          orchestrationMode: '编排模式',
          modeAuditSynthesis: '分工收口',
          phaseAudit: '并行盲审',
          phaseSynthesis: '终审收口',
          consensusBadge: '达成共识',
          nextMentionPrefix: '点名邀请',
          standbyLabel: '旁听',
          thinkingProcess: '思考过程',
        },
      });

      expect(md).toContain('# 架构评审圆桌');
      expect(md).toContain('**编排模式**: 分工收口');
      expect(md).toContain('## 圆桌议题');
      expect(md).toContain('评估边缘网关多节点健康检查策略');
      expect(md).toContain('## 参会成员');
      expect(md).toContain('**安全顾问** (合规审查) — `gemini-flash-lite-latest` · 旁听');
      expect(md).toContain('**首席架构师** (高可用与容灾) — `gemini-4-latest` · Thinking (High)');
      expect(md).toContain('### 主持人 ·');
      expect(md).toContain('### 产品经理 · 需求与体验 ·');
      expect(md).toContain('并行盲审 | 点名邀请 @首席架构师');
      expect(md).toContain('终审收口 | 达成共识');
      expect(md).toContain('<summary>思考过程</summary>');
      expect(md).toContain('Evaluate half-open probe concurrency risk.');
      expect(md).toContain(
        '[Circuit Breaker Pattern](https://martinfowler.com/bliki/CircuitBreaker.html)'
      );
    });

    it('formats Agent Roundtable session as valid JSON', () => {
      const jsonStr = formatGroupChatSessionAsJson(sampleGroupSession, { exportedAt: fixedDate });
      const parsed = JSON.parse(jsonStr) as {
        exportVersion: number;
        app: string;
        exportedAt: string;
        session: GroupChatSession;
      };

      expect(parsed.exportVersion).toBe(1);
      expect(parsed.app).toBe('agentGroupChat');
      expect(parsed.exportedAt).toBe(fixedDate.toISOString());
      expect(parsed.session.id).toBe('gc-1');
      expect(parsed.session.messages).toHaveLength(3);
      expect(parsed.session.members).toHaveLength(3);
    });
  });

  describe('UI wiring & i18n parity', () => {
    it('wires ChatExportMenu in both PlaygroundView and AgentGroupChatView mobile and desktop headers', () => {
      const playgroundSrc = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/PlaygroundView.tsx'),
        'utf-8'
      );
      const playgroundHeaderSrc = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/chat/PlaygroundHeader.tsx'),
        'utf-8'
      );
      const groupChatSrc = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/AgentGroupChatView.tsx'),
        'utf-8'
      );
      const exportMenuSrc = fs.readFileSync(
        path.resolve(__dirname, '../ui/src/components/chat/ChatExportMenu.tsx'),
        'utf-8'
      );

      expect(playgroundSrc).toContain('<PlaygroundHeader');
      expect(playgroundHeaderSrc).toContain('playground-export-mobile-btn');
      expect(playgroundHeaderSrc).toContain('playground-export-desktop-btn');
      expect(groupChatSrc).toContain('groupchat-export-mobile-btn');
      expect(groupChatSrc).toContain('groupchat-export-desktop-btn');

      expect(exportMenuSrc).toContain('ui-popover');
      expect(exportMenuSrc).toContain('ui-header-icon');
      expect(exportMenuSrc).not.toMatch(/\b(bg|text|border)-slate-\d+/);
      expect(exportMenuSrc).not.toContain('text-zinc-400');
    });

    it('maintains identical chatExport translation keys across en and zh locales', () => {
      expect(Object.keys(zh.chatExport).sort()).toEqual(Object.keys(en.chatExport).sort());
    });
  });
});
