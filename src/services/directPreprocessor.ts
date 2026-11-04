import {
  ClaudeMessage,
  ClaudeRequest,
  ClaudeTool,
  NormalizedErrorResponse,
  RuntimeConfig,
  SchedulingStrategy,
} from '../types';
import { applyThinkingConfigHigh, parseModelThinkingSuffix } from './modelThinkingHelper';
import { normalizeError } from '../utils/requestHelper';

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

    const lines = rawText.split(/\r?\n/);
    const cleanedLines = lines.filter((line) => {
      if (/^\s*x-anthropic-billing-header/i.test(line)) return false;
      if (/^\s*(?:Darwin|Linux|Windows)\s+[\d\.]+/i.test(line)) return false;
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

    return messages
      .map((msg, index) => {
        if (!msg) return msg;
        if (index < lastUserIndex) {
          if (msg.role === 'system' && systemPatterns.length > 0) {
            const text =
              typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content);
            if (systemPatterns.some((pattern) => text.includes(pattern))) {
              return null;
            }
          } else if (msg.role === 'user' && userPatterns.length > 0) {
            if (typeof msg.content === 'string') {
              if (userPatterns.some((pattern) => msg.content.includes(pattern))) {
                return null;
              }
            } else if (Array.isArray(msg.content)) {
              const filteredBlocks = msg.content.filter((block: any) => {
                let blockText = '';
                if (typeof block === 'string') {
                  blockText = block.trim();
                } else if (block && block.type === 'text') {
                  blockText = (block.text || '').trim();
                } else if (block && block.text) {
                  blockText = String(block.text).trim();
                }
                if (blockText && userPatterns.some((pattern) => blockText.includes(pattern))) {
                  return false;
                }
                return true;
              });

              if (filteredBlocks.length === 0) {
                return null;
              }
              return { ...msg, content: filteredBlocks };
            }
          }
        }
        return msg;
      })
      .filter(Boolean) as ClaudeMessage[];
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

    return messages.map((msg, index) => {
      if (
        !msg ||
        index >= lastHumanIndex ||
        msg.role !== 'assistant' ||
        !Array.isArray(msg.content)
      ) {
        return msg;
      }
      const slimmedContent: unknown[] = [];
      for (const item of msg.content) {
        if (!item || typeof item !== 'object') {
          slimmedContent.push(item);
          continue;
        }
        const block = item as Record<string, unknown>;
        if (block.type === 'thinking') {
          if (typeof block.signature === 'string' && block.signature.trim().length > 0) {
            slimmedContent.push({ ...block, thinking: '' });
          }
          continue;
        }
        if (block.type === 'redacted_thinking') {
          if (typeof block.data === 'string' && block.data.trim().length > 0) {
            slimmedContent.push(block);
          }
          continue;
        }
        slimmedContent.push(block);
      }
      return {
        ...msg,
        content: slimmedContent.length > 0 ? slimmedContent : [{ type: 'text', text: '...' }],
      };
    });
  }

  public cleanClaudeTools(tools: ClaudeTool[]): ClaudeTool[] {
    if (!Array.isArray(tools) || tools.length === 0) {
      return tools || [];
    }

    return tools.map((tool) => {
      if (!tool || typeof tool !== 'object') {
        return tool;
      }

      const toolName = (
        tool.name ||
        (tool as { function?: { name?: string } }).function?.name ||
        ''
      ).trim();

      if (toolName.toLowerCase() !== 'askuserquestion') {
        return tool;
      }

      let updatedTool: ClaudeTool = { ...tool };

      // Prune answers and annotations from tool.input_schema.properties
      if (
        tool.input_schema &&
        typeof tool.input_schema === 'object' &&
        !Array.isArray(tool.input_schema)
      ) {
        const inputSchema = tool.input_schema as Record<string, unknown>;
        if (
          inputSchema.properties &&
          typeof inputSchema.properties === 'object' &&
          !Array.isArray(inputSchema.properties)
        ) {
          const properties = { ...(inputSchema.properties as Record<string, unknown>) };
          let modified = false;

          if ('answers' in properties) {
            delete properties.answers;
            modified = true;
          }
          if ('annotations' in properties) {
            delete properties.annotations;
            modified = true;
          }

          if (modified) {
            const updatedSchema: Record<string, unknown> = {
              ...inputSchema,
              properties,
            };

            if (Array.isArray(updatedSchema.required)) {
              updatedSchema.required = (updatedSchema.required as unknown[]).filter(
                (key) => key !== 'answers' && key !== 'annotations'
              );
            }

            updatedTool = {
              ...updatedTool,
              input_schema: updatedSchema,
            };
          }
        }
      }

      // Defensively prune from tool.function.parameters.properties if present
      const toolWithFn = updatedTool as {
        function?: { name?: string; parameters?: Record<string, unknown> };
      };
      if (
        toolWithFn.function &&
        typeof toolWithFn.function === 'object' &&
        toolWithFn.function.parameters &&
        typeof toolWithFn.function.parameters === 'object' &&
        !Array.isArray(toolWithFn.function.parameters)
      ) {
        const params = toolWithFn.function.parameters;
        if (
          params.properties &&
          typeof params.properties === 'object' &&
          !Array.isArray(params.properties)
        ) {
          const properties = { ...(params.properties as Record<string, unknown>) };
          let modified = false;

          if ('answers' in properties) {
            delete properties.answers;
            modified = true;
          }
          if ('annotations' in properties) {
            delete properties.annotations;
            modified = true;
          }

          if (modified) {
            const updatedParams: Record<string, unknown> = {
              ...params,
              properties,
            };

            if (Array.isArray(updatedParams.required)) {
              updatedParams.required = (updatedParams.required as unknown[]).filter(
                (key) => key !== 'answers' && key !== 'annotations'
              );
            }

            updatedTool = {
              ...updatedTool,
              function: {
                ...toolWithFn.function,
                parameters: updatedParams,
              },
            };
          }
        }
      }

      return updatedTool;
    });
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
    const thinkingInfo = parseModelThinkingSuffix(cleanModelName);

    // In-place shallow clone avoiding full JSON deep clone
    const directRequest: ClaudeRequest = {
      ...claudeBody,
      messages: Array.isArray(claudeBody.messages) ? [...claudeBody.messages] : [],
    };
    if (claudeBody.tools) {
      directRequest.tools = [...claudeBody.tools];
    }
    if (claudeBody.output_config) {
      directRequest.output_config = { ...claudeBody.output_config };
    }

    if (thinkingInfo.isHigh) {
      directRequest.model = thinkingInfo.baseModel;
      directRequest.output_config = {
        ...(directRequest.output_config || {}),
        effort: 'high',
      };
    } else {
      directRequest.model = cleanModelName;
      if (
        !options?.isCountTokens &&
        claudeBody.output_config &&
        typeof claudeBody.output_config === 'object' &&
        claudeBody.output_config.effort !== undefined
      ) {
        directRequest.output_config = {
          ...directRequest.output_config,
          effort: 'medium',
        };
      }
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
        directRequest.system.push({ type: 'text', text: instruction });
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
        directRequest.tools = directRequest.tools.filter((tool: any) => {
          const toolName = (tool?.name || tool?.function?.name || '').trim().toLowerCase();
          return !ignoredSet.has(toolName);
        });
        if (directRequest.tools.length === 0) {
          delete directRequest.tools;
        }
      }
    }

    // Clean specific tool input_schema (e.g. prune answers and annotations from AskUserQuestion)
    if (Array.isArray(directRequest.tools) && directRequest.tools.length > 0) {
      directRequest.tools = this.cleanClaudeTools(directRequest.tools);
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
    const thinkingInfo = parseModelThinkingSuffix(targetModel);
    const finalModelName = thinkingInfo.isHigh ? thinkingInfo.baseModel : targetModel;

    const targetPath = `${prefix}/models/${finalModelName}${rest}`;

    const modifiedBody =
      body && typeof body === 'object' ? { ...(body as Record<string, any>) } : {};
    if (thinkingInfo.isHigh) {
      modifiedBody.generationConfig = { ...(modifiedBody.generationConfig || {}) };
      applyThinkingConfigHigh(modifiedBody.generationConfig);
    }
    if (modifiedBody.model) {
      modifiedBody.model = finalModelName;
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
