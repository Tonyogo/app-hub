import {
  ClaudeRequest,
  NormalizedErrorResponse,
  RuntimeConfig,
  SchedulingStrategy,
} from '../types';
import { applyThinkingConfig, parseModelEffortSuffix } from './modelThinkingHelper';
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

    if (
      Array.isArray(directRequest.tools) &&
      directRequest.tools.length > 0 &&
      Array.isArray(config.ignoredTools) &&
      config.ignoredTools.length > 0
    ) {
      const ignoredSet = new Set(
        config.ignoredTools.map((t) => (t || '').trim().toLowerCase()).filter(Boolean)
      );
      if (ignoredSet.size > 0) {
        const getToolName = (tool: unknown): string => {
          if (!tool || typeof tool !== 'object') return '';
          const rec = tool as { name?: unknown; function?: { name?: unknown } };
          const rawName =
            typeof rec.name === 'string'
              ? rec.name
              : typeof rec.function?.name === 'string'
                ? rec.function.name
                : '';
          return rawName.trim().toLowerCase();
        };

        const hasIgnored = directRequest.tools.some((tool) => ignoredSet.has(getToolName(tool)));
        if (hasIgnored) {
          const filtered = directRequest.tools.filter((tool) => !ignoredSet.has(getToolName(tool)));
          if (filtered.length === 0) {
            delete directRequest.tools;
          } else {
            directRequest.tools = filtered;
          }
        }
      }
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
    config: RuntimeConfig,
    preResolvedMapping?: { targetModel: string; strategy?: SchedulingStrategy }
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

    const mappingInfo = preResolvedMapping || this.getModelMappingInfo(rawModel, config, true);
    const targetModel = isCountTokensOverride
      ? config.countTokensModel.trim()
      : mappingInfo.targetModel || rawModel;
    const thinkingInfo = parseModelEffortSuffix(targetModel);
    const finalModelName = thinkingInfo.effortLevel ? thinkingInfo.baseModel : targetModel;

    const targetPath = modelMatch ? `${prefix}/models/${finalModelName}${rest}` : cleanPath;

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

    if (
      modifiedBody.generationConfig &&
      typeof modifiedBody.generationConfig === 'object' &&
      !Array.isArray(modifiedBody.generationConfig)
    ) {
      const genConfig = modifiedBody.generationConfig as Record<string, unknown>;
      const thinkingCfg =
        genConfig.thinkingConfig &&
        typeof genConfig.thinkingConfig === 'object' &&
        !Array.isArray(genConfig.thinkingConfig)
          ? (genConfig.thinkingConfig as Record<string, unknown>)
          : null;
      const budget =
        typeof thinkingCfg?.thinkingBudget === 'number' && thinkingCfg.thinkingBudget > 0
          ? thinkingCfg.thinkingBudget
          : 0;
      const maxOut =
        typeof genConfig.maxOutputTokens === 'number' && genConfig.maxOutputTokens > 0
          ? genConfig.maxOutputTokens
          : 0;
      if (budget > 0 && maxOut > 0 && maxOut <= budget) {
        modifiedBody.generationConfig = {
          ...genConfig,
          maxOutputTokens: budget + maxOut,
        };
      }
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

    if (
      Array.isArray(modifiedBody.tools) &&
      modifiedBody.tools.length > 0 &&
      Array.isArray(config.ignoredTools) &&
      config.ignoredTools.length > 0
    ) {
      const ignoredSet = new Set(
        config.ignoredTools.map((t) => (t || '').trim().toLowerCase()).filter(Boolean)
      );
      if (ignoredSet.size > 0) {
        const rawTools = modifiedBody.tools as Array<Record<string, unknown>>;
        const hasIgnored = rawTools.some((entry) => {
          if (!entry || typeof entry !== 'object' || !Array.isArray(entry.functionDeclarations)) {
            return false;
          }
          return (entry.functionDeclarations as Array<Record<string, unknown>>).some((decl) => {
            const name = typeof decl?.name === 'string' ? decl.name.trim().toLowerCase() : '';
            return Boolean(name && ignoredSet.has(name));
          });
        });

        if (hasIgnored) {
          const cleanedTools: Array<Record<string, unknown>> = [];
          for (const rawTool of rawTools) {
            if (!rawTool || typeof rawTool !== 'object') continue;
            if (Array.isArray(rawTool.functionDeclarations)) {
              const filteredDecls = (
                rawTool.functionDeclarations as Array<Record<string, unknown>>
              ).filter((decl) => {
                if (!decl || typeof decl !== 'object') return false;
                const name = typeof decl.name === 'string' ? decl.name.trim().toLowerCase() : '';
                return !(name && ignoredSet.has(name));
              });
              const { functionDeclarations: _unused, ...otherKeys } = rawTool;
              if (filteredDecls.length > 0) {
                cleanedTools.push({ ...otherKeys, functionDeclarations: filteredDecls });
              } else if (Object.keys(otherKeys).length > 0) {
                cleanedTools.push(otherKeys);
              }
            } else {
              cleanedTools.push(rawTool);
            }
          }

          if (cleanedTools.length === 0) {
            delete modifiedBody.tools;
          } else {
            modifiedBody.tools = cleanedTools;
          }
        }
      }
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
