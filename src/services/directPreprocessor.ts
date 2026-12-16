import {
  ClaudeRequest,
  NormalizedErrorResponse,
  RuntimeConfig,
  SchedulingStrategy,
} from '../types';
import {
  applyThinkingConfig,
  ensureMaxOutputTokensForThinking,
  parseModelEffortSuffix,
} from './modelThinkingHelper';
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

  private lookupDirectModelMapping(
    lookupKey: string,
    config: RuntimeConfig,
    advanceCounter: boolean
  ): { targetModel: string; strategy?: SchedulingStrategy } | null {
    if (!lookupKey || !config.modelMappings || typeof config.modelMappings !== 'object') {
      return null;
    }

    const mapping = config.modelMappings[lookupKey];
    if (!mapping) {
      return null;
    }

    if (typeof mapping === 'string') {
      return { targetModel: mapping };
    }

    if (Array.isArray(mapping)) {
      if (mapping.length === 0) return null;
      if (mapping.length === 1) return { targetModel: mapping[0] };
      const len = mapping.length;
      const counter = !this.roundRobinCounters.has(lookupKey)
        ? this.randomizeColdStart
          ? Math.floor(Math.random() * len)
          : 0
        : this.roundRobinCounters.get(lookupKey)!;
      const chosen = mapping[counter % len];
      if (advanceCounter) {
        this.roundRobinCounters.set(lookupKey, (counter + 1) % len);
      }
      return { targetModel: chosen };
    }

    if (typeof mapping === 'object' && mapping !== null) {
      if (Array.isArray(mapping.targets) && mapping.targets.length > 0) {
        if (mapping.targets.length === 1) {
          return { targetModel: mapping.targets[0], strategy: mapping.strategy };
        }
        const len = mapping.targets.length;
        const counter = !this.roundRobinCounters.has(lookupKey)
          ? this.randomizeColdStart
            ? Math.floor(Math.random() * len)
            : 0
          : this.roundRobinCounters.get(lookupKey)!;
        const chosen = mapping.targets[counter % len];
        if (advanceCounter) {
          this.roundRobinCounters.set(lookupKey, (counter + 1) % len);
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

    return null;
  }

  public getModelMappingInfo(
    rawModel: string,
    config: RuntimeConfig,
    advanceCounter: boolean = false
  ): { targetModel: string; strategy?: SchedulingStrategy } {
    if (!rawModel) return { targetModel: rawModel };

    const exactMatch = this.lookupDirectModelMapping(rawModel, config, advanceCounter);
    if (exactMatch) {
      return exactMatch;
    }

    const cleanRaw = rawModel.replace(/^models\//, '');
    if (cleanRaw !== rawModel) {
      const cleanExactMatch = this.lookupDirectModelMapping(cleanRaw, config, advanceCounter);
      if (cleanExactMatch) {
        return cleanExactMatch;
      }
    }

    const suffixInfo = parseModelEffortSuffix(cleanRaw);
    if (suffixInfo.effortLevel && suffixInfo.baseModel) {
      const baseMatch = this.lookupDirectModelMapping(suffixInfo.baseModel, config, advanceCounter);
      if (baseMatch && baseMatch.targetModel) {
        const cleanTarget = baseMatch.targetModel.replace(/^models\//, '');
        const targetBase = parseModelEffortSuffix(cleanTarget).baseModel || cleanTarget;
        const targetPrefix = baseMatch.targetModel.startsWith('models/') ? 'models/' : '';
        return {
          targetModel: `${targetPrefix}${targetBase}-${suffixInfo.effortLevel}`,
          ...(baseMatch.strategy !== undefined ? { strategy: baseMatch.strategy } : {}),
        };
      }
    }

    return { targetModel: cleanRaw };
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
      if (!options?.isCountTokens) {
        directRequest.output_config = {
          ...(directRequest.output_config || {}),
          effort: thinkingInfo.effortLevel,
        };
      }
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

  private rewriteGeminiModelReference(rawModelStr: string, resolvedModel: string): string {
    if (!resolvedModel) {
      return rawModelStr;
    }
    const bareResolved = resolvedModel.replace(/^models\//, '');
    return rawModelStr.startsWith('models/') ? `models/${bareResolved}` : bareResolved;
  }

  private resolveGeminiBodyModel(rawModelStr: string, config: RuntimeConfig): string {
    const trimmed = rawModelStr.trim();
    if (!trimmed) {
      return rawModelStr;
    }
    const bare = trimmed.replace(/^models\//, '');
    const lookupKey = config.modelMappings?.[trimmed] ? trimmed : bare;
    const mappingInfo = this.getModelMappingInfo(lookupKey, config, true);
    const candidate = mappingInfo.targetModel || bare;
    const thinkingInfo = parseModelEffortSuffix(candidate);
    const resolved = thinkingInfo.effortLevel ? thinkingInfo.baseModel : candidate;
    return this.rewriteGeminiModelReference(rawModelStr, resolved);
  }

  private preprocessGeminiSystemInstruction(
    rawSystem: unknown,
    rawSystemSnake: unknown,
    config: RuntimeConfig
  ): Record<string, unknown> | undefined {
    const custom = config.customSystemInstruction?.trim() || '';

    if (
      !config.stripSystemFingerprints &&
      !custom &&
      rawSystem !== undefined &&
      rawSystemSnake === undefined
    ) {
      if (rawSystem && typeof rawSystem === 'object' && !Array.isArray(rawSystem)) {
        return rawSystem as Record<string, unknown>;
      }
      if (rawSystem === null) {
        return undefined;
      }
    }

    const rawInput = rawSystem ?? rawSystemSnake;
    const keptParts: Array<Record<string, unknown>> = [];
    let role: string | undefined;
    let partsModified = rawSystemSnake !== undefined;

    if (typeof rawInput === 'string') {
      const cleaned = this.cleanSystemContent(rawInput, config.stripSystemFingerprints);
      if (cleaned) {
        keptParts.push({ text: cleaned });
      }
      partsModified = true;
    } else if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) {
      const sysObj = rawInput as Record<string, unknown>;
      if (typeof sysObj.role === 'string') {
        role = sysObj.role;
      }
      if (Array.isArray(sysObj.parts)) {
        for (const part of sysObj.parts) {
          if (typeof part === 'string') {
            const cleaned = this.cleanSystemContent(part, config.stripSystemFingerprints);
            if (cleaned) {
              keptParts.push({ text: cleaned });
            }
            partsModified = true;
          } else if (part && typeof part === 'object' && !Array.isArray(part)) {
            const partObj = part as Record<string, unknown>;
            if (typeof partObj.text === 'string') {
              const cleaned = this.cleanSystemContent(partObj.text, config.stripSystemFingerprints);
              if (cleaned) {
                if (cleaned === partObj.text) {
                  keptParts.push(partObj);
                } else {
                  keptParts.push({ ...partObj, text: cleaned });
                  partsModified = true;
                }
              } else {
                partsModified = true;
              }
            } else {
              // Preserve non-text parts (e.g., inlineData, fileData) verbatim
              keptParts.push(partObj);
            }
          } else {
            partsModified = true;
          }
        }
      } else if (typeof sysObj.text === 'string') {
        const cleaned = this.cleanSystemContent(sysObj.text, config.stripSystemFingerprints);
        if (cleaned) {
          keptParts.push({ text: cleaned });
        }
        partsModified = true;
      }
    }

    if (custom) {
      const lastPart = keptParts.length > 0 ? keptParts[keptParts.length - 1] : null;
      if (lastPart && typeof lastPart.text === 'string') {
        keptParts[keptParts.length - 1] = {
          ...lastPart,
          text: `${lastPart.text}\n\n${custom}`,
        };
      } else {
        keptParts.push({ text: custom });
      }
      partsModified = true;
    }

    if (keptParts.length === 0) {
      return undefined;
    }

    if (
      !partsModified &&
      rawSystem &&
      typeof rawSystem === 'object' &&
      !Array.isArray(rawSystem) &&
      Array.isArray((rawSystem as Record<string, unknown>).parts) &&
      keptParts.length === ((rawSystem as Record<string, unknown>).parts as unknown[]).length
    ) {
      return rawSystem as Record<string, unknown>;
    }

    return role !== undefined ? { role, parts: keptParts } : { parts: keptParts };
  }

  private filterGeminiIgnoredTools(rawTools: unknown, ignoredTools: string[]): unknown {
    if (
      !Array.isArray(rawTools) ||
      rawTools.length === 0 ||
      !Array.isArray(ignoredTools) ||
      ignoredTools.length === 0
    ) {
      return rawTools;
    }

    const ignoredSet = new Set(
      ignoredTools.map((t) => (t || '').trim().toLowerCase()).filter(Boolean)
    );
    if (ignoredSet.size === 0) {
      return rawTools;
    }

    const rawToolsArr = rawTools as Array<Record<string, unknown>>;
    const hasIgnored = rawToolsArr.some((entry) => {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.functionDeclarations)) {
        return false;
      }
      return (entry.functionDeclarations as Array<Record<string, unknown>>).some((decl) => {
        const name = typeof decl?.name === 'string' ? decl.name.trim().toLowerCase() : '';
        return Boolean(name && ignoredSet.has(name));
      });
    });

    if (!hasIgnored) {
      return rawTools;
    }

    const cleanedTools: Array<Record<string, unknown>> = [];
    for (const rawTool of rawToolsArr) {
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

    return cleanedTools.length === 0 ? undefined : cleanedTools;
  }

  private stripGeminiBatchEntryLabels(entry: unknown): unknown {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return entry;
    }
    const entryRec = entry as Record<string, unknown>;
    const hasDirectLabels = 'labels' in entryRec;
    const nestedReq =
      entryRec.request && typeof entryRec.request === 'object' && !Array.isArray(entryRec.request)
        ? (entryRec.request as Record<string, unknown>)
        : null;
    const hasNestedLabels = Boolean(nestedReq && 'labels' in nestedReq);

    if (!hasDirectLabels && !hasNestedLabels) {
      return entry;
    }

    const nextEntry: Record<string, unknown> = { ...entryRec };
    if (hasDirectLabels) {
      delete nextEntry.labels;
    }
    if (hasNestedLabels && nestedReq) {
      const nextNested: Record<string, unknown> = { ...nestedReq };
      delete nextNested.labels;
      nextEntry.request = nextNested;
    }
    return nextEntry;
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
      /^:countTokens(?:$|\?)/i.test(rest) && Boolean(config.countTokensModel?.trim());

    const mappingInfo = preResolvedMapping || this.getModelMappingInfo(rawModel, config, true);
    const targetModel = isCountTokensOverride
      ? config.countTokensModel.trim()
      : mappingInfo.targetModel || rawModel;
    const thinkingInfo = parseModelEffortSuffix(targetModel);
    const finalModelName = thinkingInfo.effortLevel ? thinkingInfo.baseModel : targetModel;

    const targetPath = modelMatch ? `${prefix}/models/${finalModelName}${rest}` : cleanPath;

    if (body === undefined || body === null) {
      return {
        targetPath,
        originalModel: rawModel,
        targetModelName: finalModelName,
        effectiveStrategy: mappingInfo.strategy,
        modifiedBody: undefined,
      };
    }

    const rawBody =
      typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const modifiedBody: Record<string, unknown> = { ...rawBody };
    const shouldStripGeminiLabels = config.stripGeminiLabels !== false;

    if (shouldStripGeminiLabels && 'labels' in modifiedBody) {
      delete modifiedBody.labels;
    }

    const action: 'generate' | 'countTokens' | 'other' =
      modelMatch && /^:(?:generateContent|streamGenerateContent)(?:$|\?)/i.test(rest)
        ? 'generate'
        : modelMatch && /^:countTokens(?:$|\?)/i.test(rest)
          ? 'countTokens'
          : 'other';

    if (action === 'generate') {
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
        modifiedBody.generationConfig = ensureMaxOutputTokensForThinking(
          modifiedBody.generationConfig as Record<string, unknown>
        );
      }

      if (typeof modifiedBody.model === 'string' && finalModelName) {
        modifiedBody.model = this.rewriteGeminiModelReference(modifiedBody.model, finalModelName);
      }

      const nextSystem = this.preprocessGeminiSystemInstruction(
        modifiedBody.systemInstruction,
        modifiedBody.system_instruction,
        config
      );
      delete modifiedBody.system_instruction;
      if (nextSystem) {
        modifiedBody.systemInstruction = nextSystem;
      } else {
        delete modifiedBody.systemInstruction;
      }

      if (modifiedBody.tools !== undefined) {
        const nextTools = this.filterGeminiIgnoredTools(modifiedBody.tools, config.ignoredTools);
        if (nextTools === undefined) {
          delete modifiedBody.tools;
        } else {
          modifiedBody.tools = nextTools;
        }
      }
    } else if (action === 'countTokens') {
      if (typeof modifiedBody.model === 'string' && finalModelName) {
        modifiedBody.model = this.rewriteGeminiModelReference(modifiedBody.model, finalModelName);
      }

      if (
        modifiedBody.generateContentRequest &&
        typeof modifiedBody.generateContentRequest === 'object' &&
        !Array.isArray(modifiedBody.generateContentRequest)
      ) {
        const rawGcr = modifiedBody.generateContentRequest as Record<string, unknown>;
        const nextGcr: Record<string, unknown> = { ...rawGcr };
        let gcrChanged = false;

        if (finalModelName) {
          const nextGcrModel = `models/${finalModelName.replace(/^models\//, '')}`;
          if (nextGcr.model !== nextGcrModel) {
            nextGcr.model = nextGcrModel;
            gcrChanged = true;
          }
        }

        if (
          rawGcr.systemInstruction !== undefined ||
          rawGcr.system_instruction !== undefined ||
          Boolean(config.customSystemInstruction?.trim())
        ) {
          const nextGcrSystem = this.preprocessGeminiSystemInstruction(
            rawGcr.systemInstruction,
            rawGcr.system_instruction,
            config
          );
          if (
            nextGcrSystem !== rawGcr.systemInstruction ||
            rawGcr.system_instruction !== undefined
          ) {
            delete nextGcr.system_instruction;
            if (nextGcrSystem) {
              nextGcr.systemInstruction = nextGcrSystem;
            } else {
              delete nextGcr.systemInstruction;
            }
            gcrChanged = true;
          }
        }

        if (rawGcr.tools !== undefined) {
          const nextGcrTools = this.filterGeminiIgnoredTools(rawGcr.tools, config.ignoredTools);
          if (nextGcrTools !== rawGcr.tools) {
            if (nextGcrTools === undefined) {
              delete nextGcr.tools;
            } else {
              nextGcr.tools = nextGcrTools;
            }
            gcrChanged = true;
          }
        }

        if (shouldStripGeminiLabels && 'labels' in nextGcr) {
          delete nextGcr.labels;
          gcrChanged = true;
        }

        if (gcrChanged) {
          modifiedBody.generateContentRequest = nextGcr;
        }
      }
    } else {
      if (modelMatch) {
        if (typeof modifiedBody.model === 'string' && finalModelName) {
          modifiedBody.model = this.rewriteGeminiModelReference(modifiedBody.model, finalModelName);
        }
      } else if (typeof modifiedBody.model === 'string' && modifiedBody.model.trim()) {
        modifiedBody.model = this.resolveGeminiBodyModel(modifiedBody.model, config);
      }

      if ((modelMatch || shouldStripGeminiLabels) && Array.isArray(modifiedBody.requests)) {
        const rawRequests = modifiedBody.requests as unknown[];
        let updatedRequests: unknown[] | null = null;
        for (let i = 0; i < rawRequests.length; i++) {
          const entry = rawRequests[i];
          let nextEntry = entry;
          if (
            modelMatch &&
            entry &&
            typeof entry === 'object' &&
            !Array.isArray(entry) &&
            typeof (entry as Record<string, unknown>).model === 'string'
          ) {
            const entryRec = entry as Record<string, unknown>;
            const entryModelStr = entryRec.model as string;
            if (entryModelStr.trim()) {
              const nextEntryModel =
                entryModelStr.replace(/^models\//, '') === rawModel && finalModelName
                  ? this.rewriteGeminiModelReference(entryModelStr, finalModelName)
                  : this.resolveGeminiBodyModel(entryModelStr, config);
              if (nextEntryModel !== entryModelStr) {
                nextEntry = { ...entryRec, model: nextEntryModel };
              }
            }
          }
          if (shouldStripGeminiLabels) {
            nextEntry = this.stripGeminiBatchEntryLabels(nextEntry);
          }
          if (updatedRequests !== null) {
            updatedRequests.push(nextEntry);
          } else if (nextEntry !== entry) {
            updatedRequests = rawRequests.slice(0, i);
            updatedRequests.push(nextEntry);
          }
        }
        if (updatedRequests !== null) {
          modifiedBody.requests = updatedRequests;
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
