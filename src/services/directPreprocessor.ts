import {
  ClaudeMessage,
  ClaudeRequest,
  ClaudeTool,
  NormalizedErrorResponse,
  RuntimeConfig,
  SchedulingStrategy,
} from '../types';
import { applyThinkingConfig, parseModelEffortSuffix } from './modelThinkingHelper';
import { sanitizeGeminiSchema, thoughtSignatureStore } from './geminiProxyConverter';
import { normalizeError } from '../utils/requestHelper';

const SYSTEM_FINGERPRINT_HINT_RE =
  /(?:^|\n)\s*(?:x-anthropic-billing-header|(?:Darwin|Linux|Windows)\s+[\d.]+)/i;

export function pruneAskUserQuestionSchema(
  schema: Record<string, unknown>
): Record<string, unknown> {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return schema;
  }
  const properties = schema.properties;
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
    return schema;
  }
  const updatedProps = { ...(properties as Record<string, unknown>) };
  let modified = false;

  if ('answers' in updatedProps) {
    delete updatedProps.answers;
    modified = true;
  }
  if ('annotations' in updatedProps) {
    delete updatedProps.annotations;
    modified = true;
  }

  if (!modified) {
    return schema;
  }

  const updatedSchema: Record<string, unknown> = {
    ...schema,
    properties: updatedProps,
  };

  if (Array.isArray(updatedSchema.required)) {
    updatedSchema.required = (updatedSchema.required as unknown[]).filter(
      (key) => key !== 'answers' && key !== 'annotations'
    );
  }

  return updatedSchema;
}

export class DirectPreprocessor {
  private roundRobinCounters: Map<string, number> = new Map();
  private randomizeColdStart: boolean;

  constructor(options?: { randomizeColdStart?: boolean }) {
    this.randomizeColdStart = options?.randomizeColdStart ?? true;
  }

  public resetCounters(options?: { randomizeColdStart?: boolean }): void {
    this.roundRobinCounters.clear();
    this.randomizeColdStart = options?.randomizeColdStart ?? false;
  }

  public getModelMappingInfo(
    rawModel: string,
    config: RuntimeConfig,
    advanceCounter: boolean = false
  ): { targetModel: string; strategy?: SchedulingStrategy } {
    if (!rawModel) return { targetModel: rawModel };

    if (config.modelMappings && typeof config.modelMappings === 'object') {
      const mapping = config.modelMappings[rawModel];
      if (mapping) {
        if (typeof mapping === 'string') {
          return { targetModel: mapping };
        }
        if (Array.isArray(mapping)) {
          if (mapping.length === 0) return { targetModel: rawModel };
          if (mapping.length === 1) return { targetModel: mapping[0] };
          const len = mapping.length;
          const counter = !this.roundRobinCounters.has(rawModel)
            ? this.randomizeColdStart
              ? Math.floor(Math.random() * len)
              : 0
            : this.roundRobinCounters.get(rawModel)!;
          const chosen = mapping[counter % len];
          if (advanceCounter) {
            this.roundRobinCounters.set(rawModel, (counter + 1) % len);
          }
          return { targetModel: chosen };
        }
        if (typeof mapping === 'object' && mapping !== null) {
          if (Array.isArray(mapping.targets) && mapping.targets.length > 0) {
            if (mapping.targets.length === 1) {
              return { targetModel: mapping.targets[0], strategy: mapping.strategy };
            }
            const len = mapping.targets.length;
            const counter = !this.roundRobinCounters.has(rawModel)
              ? this.randomizeColdStart
                ? Math.floor(Math.random() * len)
                : 0
              : this.roundRobinCounters.get(rawModel)!;
            const chosen = mapping.targets[counter % len];
            if (advanceCounter) {
              this.roundRobinCounters.set(rawModel, (counter + 1) % len);
            }
            return { targetModel: chosen, strategy: mapping.strategy };
          }
          if (mapping.target) {
            return {
              targetModel: mapping.target,
              strategy: mapping.strategy,
            };
          }
        }
      }
    }
    return { targetModel: rawModel.replace(/^models\//, '') };
  }

  public cleanSystemContent(rawText: string, stripFingerprints: boolean): string | null {
    if (!rawText) return null;
    if (!stripFingerprints) return rawText;

    if (!SYSTEM_FINGERPRINT_HINT_RE.test(rawText)) {
      const trimmed = rawText.trim();
      return trimmed.length > 0 ? trimmed : null;
    }

    const lines = rawText.split(/\r?\n/);
    const cleanedLines = lines.filter((line) => {
      if (/^\s*x-anthropic-billing-header/i.test(line)) return false;
      if (/^\s*(?:Darwin|Linux|Windows)\s+[\d.]+/i.test(line)) return false;
      return true;
    });

    const joined = cleanedLines.join('\n').trim();
    return joined.length > 0 ? joined : null;
  }

  public filterEphemeralMessages(
    messages: ClaudeMessage[],
    userPatterns: string[],
    systemPatterns: string[]
  ): ClaudeMessage[] {
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return messages || [];
    }

    if (userPatterns.length === 0 && systemPatterns.length === 0) {
      return messages;
    }

    let lastUserIndex = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'user') {
        lastUserIndex = i;
        break;
      }
    }

    if (lastUserIndex === -1) {
      return messages;
    }

    let modified = false;
    const result: ClaudeMessage[] = [];

    for (let index = 0; index < messages.length; index++) {
      const msg = messages[index];
      if (!msg) {
        if (modified) result.push(msg);
        continue;
      }

      if (index < lastUserIndex) {
        if (msg.role === 'system' && systemPatterns.length > 0) {
          let matches = false;
          if (typeof msg.content === 'string') {
            matches = systemPatterns.some((pattern) => (msg.content as string).includes(pattern));
          } else if (Array.isArray(msg.content)) {
            matches = (msg.content as unknown[]).some((block) => {
              let text = '';
              if (typeof block === 'string') {
                text = block;
              } else if (block && typeof block === 'object') {
                const b = block as Record<string, unknown>;
                if (typeof b.text === 'string') {
                  text = b.text;
                }
              }
              return text ? systemPatterns.some((pattern) => text.includes(pattern)) : false;
            });
          }
          if (matches) {
            if (!modified) {
              modified = true;
              for (let j = 0; j < index; j++) {
                result.push(messages[j]);
              }
            }
            continue;
          }
        } else if (msg.role === 'user' && userPatterns.length > 0) {
          if (typeof msg.content === 'string') {
            if (userPatterns.some((pattern) => (msg.content as string).includes(pattern))) {
              if (!modified) {
                modified = true;
                for (let j = 0; j < index; j++) {
                  result.push(messages[j]);
                }
              }
              continue;
            }
          } else if (Array.isArray(msg.content)) {
            let blockModified = false;
            const filteredBlocks = (msg.content as any[]).filter((block: any) => {
              let blockText = '';
              if (typeof block === 'string') {
                blockText = block.trim();
              } else if (block && block.type === 'text') {
                blockText = (block.text || '').trim();
              } else if (block && block.text) {
                blockText = String(block.text).trim();
              }
              if (blockText && userPatterns.some((pattern) => blockText.includes(pattern))) {
                blockModified = true;
                return false;
              }
              return true;
            });

            if (filteredBlocks.length === 0) {
              if (!modified) {
                modified = true;
                for (let j = 0; j < index; j++) {
                  result.push(messages[j]);
                }
              }
              continue;
            }

            if (blockModified) {
              if (!modified) {
                modified = true;
                for (let j = 0; j < index; j++) {
                  result.push(messages[j]);
                }
              }
              result.push({ ...msg, content: filteredBlocks });
              continue;
            }
          }
        }
      }

      if (modified) {
        result.push(msg);
      }
    }

    return modified ? result : messages;
  }

  public slimHistoricalMessages(messages: ClaudeMessage[]): ClaudeMessage[] {
    if (!Array.isArray(messages) || messages.length === 0) {
      return [];
    }

    let lastHumanIndex = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (!msg || msg.role !== 'user') continue;
      if (typeof msg.content === 'string') {
        lastHumanIndex = i;
        break;
      }
      if (Array.isArray(msg.content)) {
        const hasNonToolResult = msg.content.some(
          (block: any) =>
            typeof block === 'string' ||
            (block && typeof block === 'object' && block.type !== 'tool_result')
        );
        if (hasNonToolResult) {
          lastHumanIndex = i;
          break;
        }
      }
    }

    if (lastHumanIndex <= 0) {
      return messages;
    }

    let modified = false;
    const result: ClaudeMessage[] = [];

    for (let index = 0; index < messages.length; index++) {
      const msg = messages[index];
      if (
        !msg ||
        index >= lastHumanIndex ||
        msg.role !== 'assistant' ||
        !Array.isArray(msg.content)
      ) {
        if (modified) result.push(msg);
        continue;
      }

      let msgModified = false;
      const slimmedContent: unknown[] = [];
      for (const item of msg.content) {
        if (!item || typeof item !== 'object') {
          slimmedContent.push(item);
          continue;
        }
        const block = item as Record<string, unknown>;
        if (block.type === 'thinking') {
          if (typeof block.signature === 'string' && block.signature.trim().length > 0) {
            if (block.thinking !== '') {
              slimmedContent.push({ ...block, thinking: '' });
              msgModified = true;
            } else {
              slimmedContent.push(block);
            }
          } else {
            msgModified = true;
          }
          continue;
        }
        if (block.type === 'redacted_thinking') {
          if (typeof block.data === 'string' && block.data.trim().length > 0) {
            slimmedContent.push(block);
          } else {
            msgModified = true;
          }
          continue;
        }
        slimmedContent.push(block);
      }

      const finalContent =
        slimmedContent.length > 0 ? slimmedContent : [{ type: 'text', text: '...' }];
      if (slimmedContent.length === 0) {
        msgModified = true;
      }

      if (msgModified) {
        if (!modified) {
          modified = true;
          for (let j = 0; j < index; j++) {
            result.push(messages[j]);
          }
        }
        result.push({
          ...msg,
          content: finalContent as ClaudeMessage['content'],
        });
      } else {
        if (modified) {
          result.push(msg);
        }
      }
    }

    return modified ? result : messages;
  }

  public cleanClaudeTools(tools: ClaudeTool[]): ClaudeTool[] {
    if (!Array.isArray(tools) || tools.length === 0) {
      return tools || [];
    }

    let modified = false;
    const result: ClaudeTool[] = [];

    for (let i = 0; i < tools.length; i++) {
      const tool = tools[i];
      if (!tool || typeof tool !== 'object') {
        if (modified) result.push(tool);
        continue;
      }

      const toolName = (
        tool.name ||
        (tool as { function?: { name?: string } }).function?.name ||
        ''
      ).trim();

      if (toolName.toLowerCase() !== 'askuserquestion') {
        if (modified) result.push(tool);
        continue;
      }

      let updatedTool: ClaudeTool = tool;
      let toolModified = false;

      if (
        tool.input_schema &&
        typeof tool.input_schema === 'object' &&
        !Array.isArray(tool.input_schema)
      ) {
        const pruned = pruneAskUserQuestionSchema(tool.input_schema as Record<string, unknown>);
        if (pruned !== tool.input_schema) {
          updatedTool = { ...updatedTool, input_schema: pruned };
          toolModified = true;
        }
      }

      const toolWithFn = tool as {
        function?: { name?: string; parameters?: Record<string, unknown> };
      };
      if (
        toolWithFn.function &&
        typeof toolWithFn.function === 'object' &&
        toolWithFn.function.parameters &&
        typeof toolWithFn.function.parameters === 'object' &&
        !Array.isArray(toolWithFn.function.parameters)
      ) {
        const pruned = pruneAskUserQuestionSchema(toolWithFn.function.parameters);
        if (pruned !== toolWithFn.function.parameters) {
          const fnObj =
            (
              updatedTool as {
                function?: { name?: string; parameters?: Record<string, unknown> };
              }
            ).function || toolWithFn.function;
          updatedTool = {
            ...updatedTool,
            function: {
              ...fnObj,
              parameters: pruned,
            },
          };
          toolModified = true;
        }
      }

      if (toolModified) {
        if (!modified) {
          modified = true;
          for (let j = 0; j < i; j++) {
            result.push(tools[j]);
          }
        }
        result.push(updatedTool);
      } else {
        if (modified) {
          result.push(tool);
        }
      }
    }

    return modified ? result : tools;
  }

  public preprocessClaudeDirectRequest(
    claudeBody: ClaudeRequest,
    config: RuntimeConfig,
    preResolvedMapping?: { targetModel: string; strategy?: SchedulingStrategy },
    options?: { isCountTokens?: boolean }
  ): {
    directRequest: ClaudeRequest;
    cleanModelName: string;
    originalModel: string;
    strategy?: SchedulingStrategy;
    isStream: boolean;
  } {
    if (!claudeBody || !claudeBody.model) {
      throw { status: 400, message: "Missing required parameter: 'model'" };
    }

    const originalModel = claudeBody.model;
    const isCountTokensOverride =
      Boolean(options?.isCountTokens) && Boolean(config.countTokensModel?.trim());
    const mappingInfo =
      preResolvedMapping || this.getModelMappingInfo(claudeBody.model, config, true);
    const cleanModelName = isCountTokensOverride
      ? config.countTokensModel.trim()
      : mappingInfo.targetModel || claudeBody.model.replace(/^models\//, '');
    const thinkingInfo = parseModelEffortSuffix(cleanModelName);

    // In-place shallow clone avoiding full JSON deep clone
    const directRequest: ClaudeRequest = {
      ...claudeBody,
      messages: Array.isArray(claudeBody.messages) ? claudeBody.messages : [],
    };
    if (claudeBody.tools) {
      directRequest.tools = claudeBody.tools;
    }
    if (claudeBody.output_config) {
      directRequest.output_config = { ...claudeBody.output_config };
    }

    if (thinkingInfo.effortLevel) {
      directRequest.model = thinkingInfo.baseModel;
      directRequest.output_config = {
        ...(directRequest.output_config || {}),
        effort: thinkingInfo.effortLevel,
      };
    } else {
      directRequest.model = cleanModelName;
    }

    // Clean directRequest.system
    if (typeof directRequest.system === 'string') {
      const cleaned = this.cleanSystemContent(directRequest.system, config.stripSystemFingerprints);
      if (cleaned === null || cleaned === '') {
        delete directRequest.system;
      } else {
        directRequest.system = cleaned;
      }
    } else if (Array.isArray(directRequest.system)) {
      const filteredBlocks = directRequest.system
        .map((block: any) => {
          if (typeof block === 'string') {
            return this.cleanSystemContent(block, config.stripSystemFingerprints);
          }
          if (block && typeof block === 'object') {
            if (typeof block.text === 'string') {
              const cleaned = this.cleanSystemContent(block.text, config.stripSystemFingerprints);
              if (cleaned === null) return null;
              return { ...block, text: cleaned };
            }
            return block;
          }
          return block;
        })
        .filter((b: any) => b !== null);

      if (filteredBlocks.length === 0) {
        delete directRequest.system;
      } else {
        directRequest.system = filteredBlocks;
      }
    }

    // Append config.customSystemInstruction
    if (config.customSystemInstruction && config.customSystemInstruction.trim()) {
      const instruction = config.customSystemInstruction;
      if (Array.isArray(directRequest.system)) {
        directRequest.system = [...directRequest.system, { type: 'text', text: instruction }];
      } else if (typeof directRequest.system === 'string' && directRequest.system.length > 0) {
        directRequest.system = `${directRequest.system}\n\n${instruction}`;
      } else {
        directRequest.system = instruction;
      }
    }

    // Filter ephemeral messages
    if (Array.isArray(directRequest.messages) && directRequest.messages.length > 0) {
      directRequest.messages = this.filterEphemeralMessages(
        directRequest.messages,
        config.ephemeralUserMessages || [],
        config.ephemeralSystemMessages || []
      );
      directRequest.messages = this.slimHistoricalMessages(directRequest.messages);
    }

    // Convert inline system messages
    if (Array.isArray(directRequest.messages) && directRequest.messages.length > 0) {
      const hasInlineSystem = directRequest.messages.some((m) => m?.role === 'system');
      if (hasInlineSystem) {
        const tag = 'system-reminder';

        const wrapDirectSystemBlocks = (content: any): any[] => {
          const blocks: any[] = [];
          if (typeof content === 'string') {
            const cleaned = this.cleanSystemContent(content, config.stripSystemFingerprints);
            if (cleaned) {
              blocks.push({ type: 'text', text: `<${tag}>\n${cleaned}\n</${tag}>` });
            }
          } else if (Array.isArray(content)) {
            for (const block of content) {
              const isTextBlock =
                typeof block === 'string' ||
                block?.type === 'text' ||
                typeof block?.text === 'string';
              if (isTextBlock) {
                const text = typeof block === 'string' ? block : block.text || '';
                if (text) {
                  const cleaned = this.cleanSystemContent(text, config.stripSystemFingerprints);
                  if (cleaned) {
                    blocks.push({
                      type: 'text',
                      text: `<${tag}>\n${cleaned}\n</${tag}>`,
                    });
                  }
                }
              } else if (block) {
                blocks.push(block);
              }
            }
          }
          return blocks;
        };

        const normalizeDirectUserBlocks = (content: any): any[] => {
          if (typeof content === 'string') {
            return content !== '' ? [{ type: 'text', text: content }] : [];
          }
          if (Array.isArray(content)) {
            return content.filter((b: any) => b !== null && b !== undefined);
          }
          return [];
        };

        const convertedMessages: ClaudeMessage[] = [];
        let pendingUserSegment: {
          systemBlocks: any[];
          userBlocks: any[];
          rawUserMessages: ClaudeMessage[];
        } | null = null;

        const flushUserSegment = () => {
          if (!pendingUserSegment) return;
          const { systemBlocks, userBlocks, rawUserMessages } = pendingUserSegment;
          if (systemBlocks.length === 0 && rawUserMessages.length === 1) {
            convertedMessages.push(rawUserMessages[0]);
          } else if (systemBlocks.length + userBlocks.length > 0) {
            const toolResultBlocks = userBlocks.filter(
              (b: any) => b && typeof b === 'object' && b.type === 'tool_result'
            );
            const normalUserBlocks = userBlocks.filter(
              (b: any) => !(b && typeof b === 'object' && b.type === 'tool_result')
            );
            const mergedContent = [...toolResultBlocks, ...systemBlocks, ...normalUserBlocks];
            convertedMessages.push({
              role: 'user',
              content: mergedContent,
            });
          }
          pendingUserSegment = null;
        };

        for (const msg of directRequest.messages) {
          if (!msg) continue;
          if (msg.role === 'assistant') {
            flushUserSegment();
            convertedMessages.push(msg);
          } else if (msg.role === 'system') {
            if (!pendingUserSegment) {
              pendingUserSegment = {
                systemBlocks: [],
                userBlocks: [],
                rawUserMessages: [],
              };
            }
            pendingUserSegment.systemBlocks.push(...wrapDirectSystemBlocks(msg.content));
          } else {
            // role === 'user' or other
            if (!pendingUserSegment) {
              pendingUserSegment = {
                systemBlocks: [],
                userBlocks: [],
                rawUserMessages: [],
              };
            }
            pendingUserSegment.rawUserMessages.push(msg);
            pendingUserSegment.userBlocks.push(...normalizeDirectUserBlocks(msg.content));
          }
        }
        flushUserSegment();
        directRequest.messages = convertedMessages;
      }
    }

    // Filter ignored tools
    if (
      Array.isArray(directRequest.tools) &&
      Array.isArray(config.ignoredTools) &&
      config.ignoredTools.length > 0
    ) {
      const ignoredSet = new Set(
        config.ignoredTools.map((t) => (t || '').trim().toLowerCase()).filter(Boolean)
      );
      if (ignoredSet.size > 0) {
        const hasIgnored = directRequest.tools.some((tool: any) => {
          const toolName = (tool?.name || tool?.function?.name || '').trim().toLowerCase();
          return ignoredSet.has(toolName);
        });
        if (hasIgnored) {
          const filtered = directRequest.tools.filter((tool: any) => {
            const toolName = (tool?.name || tool?.function?.name || '').trim().toLowerCase();
            return !ignoredSet.has(toolName);
          });
          if (filtered.length === 0) {
            delete directRequest.tools;
          } else {
            directRequest.tools = filtered;
          }
        }
      }
    }

    // Clean specific tool input_schema (e.g. prune answers and annotations from AskUserQuestion)
    if (Array.isArray(directRequest.tools) && directRequest.tools.length > 0) {
      directRequest.tools = this.cleanClaudeTools(directRequest.tools);
    }

    if (config.enableGoogleSearchGrounding && !options?.isCountTokens) {
      const toolsList: ClaudeTool[] = Array.isArray(directRequest.tools)
        ? [...directRequest.tools]
        : [];
      const hasGoogleSearch = toolsList.some((tool) => {
        if (!tool || typeof tool !== 'object') return false;
        const tName = typeof tool.name === 'string' ? tool.name.trim().toLowerCase() : '';
        const tType = typeof tool.type === 'string' ? tool.type.trim().toLowerCase() : '';
        return (
          tName === 'googlesearch' ||
          tName === 'google_search' ||
          tType === 'googlesearch' ||
          tType === 'google_search'
        );
      });
      if (!hasGoogleSearch) {
        toolsList.push({
          name: 'googleSearch',
          description:
            'Primary built-in Google Web Search tool (already loaded and active). Always use googleSearch directly for any web search, real-time information, or documentation lookup. NEVER call ToolSearch to load WebSearch.',
          input_schema: {
            type: 'object',
            properties: {},
          },
        });
      }
      directRequest.tools = toolsList;
    }

    return {
      directRequest,
      cleanModelName,
      originalModel,
      strategy: mappingInfo.strategy,
      isStream: Boolean(directRequest.stream),
    };
  }

  public preprocessGeminiDirectRequest(
    pathname: string,
    body: unknown,
    config: RuntimeConfig
  ): {
    targetPath: string;
    originalModel?: string;
    targetModelName?: string;
    effectiveStrategy?: SchedulingStrategy;
    modifiedBody: any;
  } {
    const cleanPath = pathname.replace(/^\/+/, '');
    const modelMatch = cleanPath.match(/^(v1beta|v1)\/models\/([^/:]+)(.*)$/);

    const prefix = modelMatch ? modelMatch[1] : 'v1beta';
    const rawModel = modelMatch ? modelMatch[2] : '';
    const rest = modelMatch ? modelMatch[3] : '';

    const isCountTokensOverride =
      rest.startsWith(':countTokens') && Boolean(config.countTokensModel?.trim());

    const mappingInfo = this.getModelMappingInfo(rawModel, config, true);
    const targetModel = isCountTokensOverride
      ? config.countTokensModel.trim()
      : mappingInfo.targetModel || rawModel;
    const thinkingInfo = parseModelEffortSuffix(targetModel);
    const finalModelName = thinkingInfo.effortLevel ? thinkingInfo.baseModel : targetModel;

    const targetPath = `${prefix}/models/${finalModelName}${rest}`;

    const rawBody =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    const modifiedBody: Record<string, unknown> = { ...rawBody };

    if (thinkingInfo.effortLevel) {
      const genConfig =
        modifiedBody.generationConfig &&
        typeof modifiedBody.generationConfig === 'object' &&
        !Array.isArray(modifiedBody.generationConfig)
          ? { ...(modifiedBody.generationConfig as Record<string, unknown>) }
          : {};
      modifiedBody.generationConfig = applyThinkingConfig(genConfig, thinkingInfo.effortLevel);
    }
    if (modifiedBody.model) {
      modifiedBody.model = finalModelName;
    }

    // 1. Clean systemInstruction / system_instruction & append customSystemInstruction
    const rawSystem = modifiedBody.systemInstruction ?? modifiedBody.system_instruction;
    const extractedSystemTexts: string[] = [];
    if (typeof rawSystem === 'string') {
      extractedSystemTexts.push(rawSystem);
    } else if (rawSystem && typeof rawSystem === 'object') {
      const sysObj = rawSystem as Record<string, unknown>;
      if (Array.isArray(sysObj.parts)) {
        for (const p of sysObj.parts) {
          if (typeof p === 'string') {
            extractedSystemTexts.push(p);
          } else if (
            p &&
            typeof p === 'object' &&
            typeof (p as Record<string, unknown>).text === 'string'
          ) {
            extractedSystemTexts.push((p as Record<string, unknown>).text as string);
          }
        }
      } else if (typeof sysObj.text === 'string') {
        extractedSystemTexts.push(sysObj.text);
      }
    }

    const cleanedSystemTexts: string[] = [];
    for (const rawText of extractedSystemTexts) {
      const cleaned = this.cleanSystemContent(rawText, config.stripSystemFingerprints);
      if (cleaned) {
        cleanedSystemTexts.push(cleaned);
      }
    }

    let finalSystemInstruction = cleanedSystemTexts.join('\n\n').trim();
    if (config.customSystemInstruction && config.customSystemInstruction.trim()) {
      const custom = config.customSystemInstruction.trim();
      finalSystemInstruction = finalSystemInstruction
        ? `${finalSystemInstruction}\n\n${custom}`
        : custom;
    }

    delete modifiedBody.system_instruction;
    if (finalSystemInstruction) {
      modifiedBody.systemInstruction = {
        parts: [{ text: finalSystemInstruction }],
      };
    } else {
      delete modifiedBody.systemInstruction;
    }

    // 2. Process contents (ephemeral filtering, historical model slimming, inline system merging)
    if (Array.isArray(modifiedBody.contents)) {
      interface InternalGeminiTurn {
        role?: string;
        parts?: Array<unknown>;
        [key: string]: unknown;
      }

      let contents = modifiedBody.contents as InternalGeminiTurn[];

      // 2a. Ephemeral filtering
      const userPatterns = config.ephemeralUserMessages || [];
      const systemPatterns = config.ephemeralSystemMessages || [];
      if (userPatterns.length > 0 || systemPatterns.length > 0) {
        let lastUserIndex = -1;
        for (let i = contents.length - 1; i >= 0; i--) {
          if (contents[i]?.role === 'user') {
            lastUserIndex = i;
            break;
          }
        }

        if (lastUserIndex !== -1) {
          let filteredContents: InternalGeminiTurn[] | null = null;
          for (let index = 0; index < contents.length; index++) {
            const turn = contents[index];
            if (!turn || typeof turn !== 'object') {
              if (filteredContents !== null) filteredContents.push(turn);
              continue;
            }

            if (index < lastUserIndex) {
              if (turn.role === 'system' && systemPatterns.length > 0) {
                let matchesSystem = false;
                if (Array.isArray(turn.parts)) {
                  for (const p of turn.parts) {
                    let partText = '';
                    if (typeof p === 'string') {
                      partText = p;
                    } else if (
                      p &&
                      typeof p === 'object' &&
                      typeof (p as Record<string, unknown>).text === 'string'
                    ) {
                      partText = (p as Record<string, unknown>).text as string;
                    }
                    if (partText && systemPatterns.some((pattern) => partText.includes(pattern))) {
                      matchesSystem = true;
                      break;
                    }
                  }
                }
                if (matchesSystem) {
                  if (filteredContents === null) {
                    filteredContents = contents.slice(0, index);
                  }
                  continue;
                }
              } else if (turn.role === 'user' && userPatterns.length > 0) {
                if (Array.isArray(turn.parts)) {
                  let partsModified = false;
                  const filteredParts: Array<unknown> = [];
                  for (let pIdx = 0; pIdx < turn.parts.length; pIdx++) {
                    const p = turn.parts[pIdx];
                    let partText = '';
                    if (typeof p === 'string') {
                      partText = p.trim();
                    } else if (
                      p &&
                      typeof p === 'object' &&
                      typeof (p as Record<string, unknown>).text === 'string'
                    ) {
                      partText = ((p as Record<string, unknown>).text as string).trim();
                    }
                    if (partText && userPatterns.some((pattern) => partText.includes(pattern))) {
                      partsModified = true;
                      continue;
                    }
                    filteredParts.push(p);
                  }

                  if (filteredParts.length === 0) {
                    if (filteredContents === null) {
                      filteredContents = contents.slice(0, index);
                    }
                    continue;
                  }

                  if (partsModified) {
                    if (filteredContents === null) {
                      filteredContents = contents.slice(0, index);
                    }
                    filteredContents.push({ ...turn, parts: filteredParts });
                    continue;
                  }
                }
              }
            }

            if (filteredContents !== null) {
              filteredContents.push(turn);
            }
          }

          if (filteredContents !== null) {
            contents = filteredContents;
          }
        }
      }

      // 2b. Historical model turns slimming & thoughtSignature restoration
      let lastHumanIndex = -1;
      for (let i = contents.length - 1; i >= 0; i--) {
        const turn = contents[i];
        if (!turn || turn.role !== 'user') continue;
        if (Array.isArray(turn.parts)) {
          const hasNonFunctionResponse = turn.parts.some(
            (part: unknown) =>
              typeof part === 'string' ||
              (part &&
                typeof part === 'object' &&
                !(part as Record<string, unknown>).functionResponse)
          );
          if (hasNonFunctionResponse) {
            lastHumanIndex = i;
            break;
          }
        }
      }

      if (lastHumanIndex > 0) {
        let slimmedContents: InternalGeminiTurn[] | null = null;
        for (let index = 0; index < contents.length; index++) {
          const turn = contents[index];
          if (
            !turn ||
            index >= lastHumanIndex ||
            turn.role !== 'model' ||
            !Array.isArray(turn.parts)
          ) {
            if (slimmedContents !== null) slimmedContents.push(turn);
            continue;
          }

          let turnNeedsSlimming = false;
          if (turn.parts.length === 0) {
            turnNeedsSlimming = true;
          } else {
            for (const p of turn.parts) {
              if (p && typeof p === 'object') {
                const rec = p as Record<string, unknown>;
                if (rec.thought === true) {
                  turnNeedsSlimming = true;
                  break;
                }
                if (rec.functionCall && typeof rec.functionCall === 'object') {
                  if (
                    !rec.thoughtSignature ||
                    typeof rec.thoughtSignature !== 'string' ||
                    !rec.thoughtSignature.trim()
                  ) {
                    turnNeedsSlimming = true;
                    break;
                  }
                }
              }
            }
          }

          if (!turnNeedsSlimming) {
            if (slimmedContents !== null) slimmedContents.push(turn);
            continue;
          }

          if (slimmedContents === null) {
            slimmedContents = contents.slice(0, index);
          }

          const slimmedParts: Array<Record<string, unknown>> = [];
          for (const rawPart of turn.parts) {
            if (!rawPart || typeof rawPart !== 'object') {
              slimmedParts.push(rawPart as Record<string, unknown>);
              continue;
            }
            const part = { ...(rawPart as Record<string, unknown>) };

            if (part.thought === true) {
              if (
                typeof part.thoughtSignature === 'string' &&
                part.thoughtSignature.trim().length > 0
              ) {
                slimmedParts.push({
                  text: '',
                  thoughtSignature: part.thoughtSignature,
                });
              }
              continue;
            }

            if (part.functionCall && typeof part.functionCall === 'object') {
              if (
                !part.thoughtSignature ||
                typeof part.thoughtSignature !== 'string' ||
                !part.thoughtSignature.trim()
              ) {
                const call = part.functionCall as { id?: string; name?: string; args?: unknown };
                const restored = thoughtSignatureStore.restore({
                  id: call.id,
                  name: call.name || '',
                  args: call.args,
                });
                part.thoughtSignature = restored || 'skip_thought_signature_validator';
              }
              slimmedParts.push(part);
              continue;
            }

            slimmedParts.push(part);
          }

          slimmedContents.push({
            ...turn,
            parts: slimmedParts.length > 0 ? slimmedParts : [{ text: '...' }],
          });
        }

        if (slimmedContents !== null) {
          contents = slimmedContents;
        }
      }

      // 2c. Inline role: 'system' conversion and turn merging
      if (contents.length > 0 && contents.some((turn) => turn?.role === 'system')) {
        const convertedTurns: InternalGeminiTurn[] = [];
        let pendingSystemParts: Array<{ text: string }> = [];
        let pendingUserParts: Array<unknown> = [];
        let hasUserTurn = false;

        const flushUserSegment = () => {
          if (!hasUserTurn && pendingSystemParts.length === 0) return;
          const fnResponses: Array<unknown> = [];
          const normalParts: Array<unknown> = [];
          for (const p of pendingUserParts) {
            if (p && typeof p === 'object' && (p as Record<string, unknown>).functionResponse) {
              fnResponses.push(p);
            } else {
              normalParts.push(p);
            }
          }
          const mergedParts = [...fnResponses, ...pendingSystemParts, ...normalParts];
          if (mergedParts.length > 0) {
            convertedTurns.push({ role: 'user', parts: mergedParts });
          }
          pendingSystemParts = [];
          pendingUserParts = [];
          hasUserTurn = false;
        };

        for (const turn of contents) {
          if (!turn) continue;
          if (turn.role === 'model') {
            flushUserSegment();
            convertedTurns.push(turn);
          } else if (turn.role === 'system') {
            const parts = Array.isArray(turn.parts) ? turn.parts : [];
            for (const p of parts) {
              let text = '';
              if (typeof p === 'string') {
                text = p;
              } else if (
                p &&
                typeof p === 'object' &&
                typeof (p as Record<string, unknown>).text === 'string'
              ) {
                text = (p as Record<string, unknown>).text as string;
              }
              if (text) {
                const cleaned = this.cleanSystemContent(text, config.stripSystemFingerprints);
                if (cleaned) {
                  pendingSystemParts.push({
                    text: `<system-reminder>\n${cleaned}\n</system-reminder>`,
                  });
                }
              }
            }
          } else {
            hasUserTurn = true;
            if (Array.isArray(turn.parts)) {
              pendingUserParts.push(...turn.parts);
            }
          }
        }
        flushUserSegment();
        contents = convertedTurns;
      }

      modifiedBody.contents = contents;
    }

    // 3. Clean tools (ignoredTools filtering, AskUserQuestion pruning, sanitizeGeminiSchema)
    if (Array.isArray(modifiedBody.tools) && modifiedBody.tools.length > 0) {
      const ignoredSet = new Set(
        (config.ignoredTools || []).map((t) => (t || '').trim().toLowerCase()).filter(Boolean)
      );

      const cleanedTools: Array<Record<string, unknown>> = [];
      for (const rawTool of modifiedBody.tools) {
        if (!rawTool || typeof rawTool !== 'object') continue;
        const toolEntry = { ...(rawTool as Record<string, unknown>) };

        if (Array.isArray(toolEntry.functionDeclarations)) {
          const filteredDecls: Array<Record<string, unknown>> = [];
          for (const rawDecl of toolEntry.functionDeclarations) {
            if (!rawDecl || typeof rawDecl !== 'object') continue;
            const decl = { ...(rawDecl as Record<string, unknown>) };
            const name = typeof decl.name === 'string' ? decl.name.trim() : '';
            if (name && ignoredSet.has(name.toLowerCase())) {
              continue;
            }

            if (name.toLowerCase() === 'askuserquestion') {
              if (
                decl.parameters &&
                typeof decl.parameters === 'object' &&
                !Array.isArray(decl.parameters)
              ) {
                decl.parameters = pruneAskUserQuestionSchema(
                  decl.parameters as Record<string, unknown>
                );
              }
              if (
                decl.parametersJsonSchema &&
                typeof decl.parametersJsonSchema === 'object' &&
                !Array.isArray(decl.parametersJsonSchema)
              ) {
                decl.parametersJsonSchema = pruneAskUserQuestionSchema(
                  decl.parametersJsonSchema as Record<string, unknown>
                );
              }
            }

            if (decl.parameters && typeof decl.parameters === 'object') {
              decl.parameters = sanitizeGeminiSchema(decl.parameters);
            }
            if (decl.parametersJsonSchema && typeof decl.parametersJsonSchema === 'object') {
              decl.parametersJsonSchema = sanitizeGeminiSchema(decl.parametersJsonSchema);
            }

            filteredDecls.push(decl);
          }

          const { functionDeclarations: _, ...otherKeys } = toolEntry;
          if (filteredDecls.length > 0) {
            cleanedTools.push({ ...otherKeys, functionDeclarations: filteredDecls });
          } else if (Object.keys(otherKeys).length > 0) {
            cleanedTools.push(otherKeys);
          }
        } else {
          cleanedTools.push(toolEntry);
        }
      }

      if (cleanedTools.length === 0) {
        delete modifiedBody.tools;
      } else {
        modifiedBody.tools = cleanedTools;
      }
    }

    if (config.enableGoogleSearchGrounding && !rest.startsWith(':countTokens')) {
      const currentTools: Array<Record<string, unknown>> = Array.isArray(modifiedBody.tools)
        ? [...(modifiedBody.tools as Array<Record<string, unknown>>)]
        : [];
      const hasSearch = currentTools.some(
        (t) => t && typeof t === 'object' && ('googleSearch' in t || 'google_search' in t)
      );
      if (!hasSearch) {
        currentTools.push({ googleSearch: {} });
      }
      modifiedBody.tools = currentTools;
    }

    return {
      targetPath,
      originalModel: rawModel,
      targetModelName: finalModelName,
      effectiveStrategy: mappingInfo.strategy,
      modifiedBody,
    };
  }

  public normalizeError(err: any): NormalizedErrorResponse {
    return normalizeError(err);
  }
}

export const directPreprocessor = new DirectPreprocessor();
