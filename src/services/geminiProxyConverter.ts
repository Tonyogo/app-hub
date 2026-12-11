import {
  ClaudeContentBlockResult,
  ClaudeMessageResponse,
  ClaudeRequest,
  GeminiCandidate,
  GeminiContent,
  GeminiCountTokensRequest,
  GeminiFunctionDeclaration,
  GeminiGenerateContentRequest,
  GeminiGenerateContentResponse,
  GeminiGenerationConfig,
  GeminiModelInfo,
  GeminiModelsListResponse,
  GeminiPart,
  GeminiTool,
  GeminiToolConfig,
  NormalizedErrorResponse,
} from '../types';
import {
  applyThinkingConfig,
  GeminiThinkingLevel,
  mapBudgetTokensToThinkingLevel,
  normalizeThinkingEffort,
  resolveThinkingLevel,
  ThinkingEffortLevel,
} from './modelThinkingHelper';

const ALLOWED_GEMINI_SCHEMA_KEYS = new Set([
  'type',
  'format',
  'description',
  'nullable',
  'enum',
  'items',
  'maxItems',
  'minItems',
  'properties',
  'required',
  'minProperties',
  'maxProperties',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
  'example',
  'anyOf',
  'propertyOrdering',
]);

const INTEGER_SCHEMA_FIELDS = new Set([
  'minItems',
  'maxItems',
  'minProperties',
  'maxProperties',
  'minLength',
  'maxLength',
]);

const NUMBER_SCHEMA_FIELDS = new Set(['minimum', 'maximum']);

function resolvePointer(root: unknown, pointer: string): unknown {
  if (typeof pointer !== 'string' || !pointer.startsWith('#/')) {
    return undefined;
  }
  const parts = pointer
    .slice(2)
    .split('/')
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let current: unknown = root;
  for (const part of parts) {
    if (!current || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function hasSchemaRefOrDefs(node: unknown, visited = new WeakSet<object>()): boolean {
  if (!node || typeof node !== 'object') {
    return false;
  }
  if (visited.has(node)) {
    return false;
  }
  visited.add(node);
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      if (hasSchemaRefOrDefs(node[i], visited)) return true;
    }
    return false;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.$ref === 'string' || obj.$defs !== undefined || obj.definitions !== undefined) {
    return true;
  }
  for (const key of Object.keys(obj)) {
    if (hasSchemaRefOrDefs(obj[key], visited)) {
      return true;
    }
  }
  return false;
}

export function inlineSchemaRefs(schema: unknown, root?: unknown, active?: Set<string>): unknown {
  if (!schema || typeof schema !== 'object') {
    return schema;
  }
  if (!root && !hasSchemaRefOrDefs(schema)) {
    return schema;
  }
  if (Array.isArray(schema)) {
    return schema.map((item) => inlineSchemaRefs(item, root ?? schema, active));
  }

  const rootObj = root ?? schema;
  const activeSet = active ? new Set(active) : new Set<string>();
  const raw = schema as Record<string, unknown>;

  if (typeof raw.$ref === 'string') {
    const ref = raw.$ref;
    if (activeSet.has(ref)) {
      return { type: 'object' };
    }
    const resolved = resolvePointer(rootObj, ref);
    if (resolved && typeof resolved === 'object') {
      activeSet.add(ref);
      const inlinedResolved = inlineSchemaRefs(resolved, rootObj, activeSet);
      if (
        inlinedResolved &&
        typeof inlinedResolved === 'object' &&
        !Array.isArray(inlinedResolved)
      ) {
        const merged: Record<string, unknown> = {
          ...(inlinedResolved as Record<string, unknown>),
        };
        for (const [key, val] of Object.entries(raw)) {
          if (key !== '$ref') {
            merged[key] = inlineSchemaRefs(val, rootObj, activeSet);
          }
        }
        return merged;
      }
      return inlinedResolved;
    }
    return {};
  }

  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw)) {
    if ((key === '$defs' || key === 'definitions') && schema === rootObj) {
      continue;
    }
    result[key] = inlineSchemaRefs(val, rootObj, activeSet);
  }
  return result;
}

const MAX_SCHEMA_CACHE_ENTRIES = 256;
const MAX_SCHEMA_CACHE_STRING_LENGTH = 65536;

const schemaObjectCache = new WeakMap<object, Record<string, unknown>>();
const schemaStringCache = new Map<string, Record<string, unknown>>();

function mergeAllOfSchema(raw: Record<string, unknown>): Record<string, unknown> {
  const { allOf, ...rest } = raw;
  if (!Array.isArray(allOf) || allOf.length === 0) {
    return raw;
  }

  const merged: Record<string, unknown> = { ...rest };
  let mergedProps: Record<string, unknown> =
    rest.properties && typeof rest.properties === 'object' && !Array.isArray(rest.properties)
      ? { ...(rest.properties as Record<string, unknown>) }
      : {};
  let hasProps = Boolean(
    rest.properties && typeof rest.properties === 'object' && !Array.isArray(rest.properties)
  );

  const requiredSet = new Set<string>();
  if (Array.isArray(rest.required)) {
    for (const r of rest.required) {
      if (typeof r === 'string') requiredSet.add(r);
    }
  }

  const descriptions: string[] = [];
  if (typeof rest.description === 'string' && rest.description.trim()) {
    descriptions.push(rest.description.trim());
  }

  let mergedEnum: unknown[] | null = Array.isArray(rest.enum) ? [...rest.enum] : null;
  let nullable = Boolean(rest.nullable);
  if (rest.type === 'null' || (Array.isArray(rest.type) && rest.type.includes('null'))) {
    nullable = true;
  }
  let firstType: string | undefined =
    typeof rest.type === 'string' && rest.type !== 'null' ? rest.type : undefined;
  if (!firstType && Array.isArray(rest.type)) {
    const nonNull = rest.type.find((t) => typeof t === 'string' && t !== 'null');
    if (nonNull) firstType = nonNull as string;
  }

  for (const branch of allOf) {
    if (!branch || typeof branch !== 'object' || Array.isArray(branch)) continue;
    const b = mergeAllOfSchema(branch as Record<string, unknown>);

    if (b.properties && typeof b.properties === 'object' && !Array.isArray(b.properties)) {
      hasProps = true;
      mergedProps = { ...mergedProps, ...(b.properties as Record<string, unknown>) };
    }

    if (Array.isArray(b.required)) {
      for (const r of b.required) {
        if (typeof r === 'string') requiredSet.add(r);
      }
    }

    if (typeof b.description === 'string' && b.description.trim()) {
      const d = b.description.trim();
      if (!descriptions.includes(d)) descriptions.push(d);
    }

    if (b.nullable || b.type === 'null' || (Array.isArray(b.type) && b.type.includes('null'))) {
      nullable = true;
    }

    if (!firstType && typeof b.type === 'string' && b.type !== 'null') {
      firstType = b.type;
    } else if (!firstType && Array.isArray(b.type)) {
      const nonNull = b.type.find((t) => typeof t === 'string' && t !== 'null');
      if (nonNull) firstType = nonNull as string;
    }

    if (Array.isArray(b.enum)) {
      if (mergedEnum === null) {
        mergedEnum = [...b.enum];
      } else {
        mergedEnum = mergedEnum.filter((val) => (b.enum as unknown[]).includes(val));
      }
    }

    for (const [k, v] of Object.entries(b)) {
      if (
        k === 'allOf' ||
        k === 'properties' ||
        k === 'required' ||
        k === 'description' ||
        k === 'nullable' ||
        k === 'type' ||
        k === 'enum'
      ) {
        continue;
      }
      if (merged[k] === undefined && v !== undefined) {
        merged[k] = v;
      }
    }
  }

  if (hasProps) {
    merged.properties = mergedProps;
  }
  if (requiredSet.size > 0) {
    merged.required = Array.from(requiredSet);
  }
  if (descriptions.length > 0) {
    merged.description = descriptions.join('\n');
  }
  if (nullable) {
    merged.nullable = true;
  }
  if (firstType) {
    merged.type = firstType;
  }
  if (mergedEnum !== null) {
    merged.enum = mergedEnum;
  }

  return merged;
}

export function sanitizeInlinedGeminiSchema(
  inlined: unknown,
  isRoot = false
): Record<string, unknown> {
  if (!inlined || typeof inlined !== 'object' || Array.isArray(inlined)) {
    return { type: 'object' };
  }

  const rawObj = inlined as Record<string, unknown>;
  const raw = Array.isArray(rawObj.allOf) ? mergeAllOfSchema(rawObj) : rawObj;
  const result: Record<string, unknown> = {};

  if (raw.const !== undefined) {
    const constVal = raw.const;
    if (typeof constVal === 'string') {
      result.type = 'string';
      result.enum = [constVal];
    } else if (typeof constVal === 'number') {
      result.type = Number.isInteger(constVal) ? 'integer' : 'number';
      const annotation = `The value must be: ${JSON.stringify(constVal)}`;
      result.description =
        typeof raw.description === 'string' ? `${raw.description} (${annotation})` : annotation;
    } else if (typeof constVal === 'boolean') {
      result.type = 'boolean';
      const annotation = `The value must be: ${JSON.stringify(constVal)}`;
      result.description =
        typeof raw.description === 'string' ? `${raw.description} (${annotation})` : annotation;
    }
  }

  let rawEnum: unknown[] | null = null;

  for (const [key, value] of Object.entries(raw)) {
    if (value === null || value === undefined) {
      continue;
    }

    if (key === 'exclusiveMinimum' && typeof value === 'number' && Number.isFinite(value)) {
      if (raw.minimum === undefined && result.minimum === undefined) {
        const isInt = raw.type === 'integer' || result.type === 'integer';
        result.minimum = isInt ? Math.floor(value) + 1 : value;
      }
      continue;
    }

    if (key === 'exclusiveMaximum' && typeof value === 'number' && Number.isFinite(value)) {
      if (raw.maximum === undefined && result.maximum === undefined) {
        const isInt = raw.type === 'integer' || result.type === 'integer';
        result.maximum = isInt ? Math.ceil(value) - 1 : value;
      }
      continue;
    }

    if (key === 'prefixItems' && Array.isArray(value) && !raw.items && !result.items) {
      const sanitizedPrefix = value
        .filter((v) => v && typeof v === 'object')
        .map((v) => sanitizeInlinedGeminiSchema(v, false));
      if (sanitizedPrefix.length === 1) {
        result.items = sanitizedPrefix[0];
      } else if (sanitizedPrefix.length > 1) {
        result.items = { anyOf: sanitizedPrefix };
      }
      continue;
    }

    if (key === 'anyOf' || key === 'oneOf') {
      if (Array.isArray(value)) {
        let hasNullVariant = false;
        const nonNullVariants: unknown[] = [];
        for (const variant of value) {
          if (variant && typeof variant === 'object') {
            const vObj = variant as Record<string, unknown>;
            if (
              vObj.type === 'null' ||
              (Array.isArray(vObj.type) && vObj.type.length === 1 && vObj.type[0] === 'null')
            ) {
              hasNullVariant = true;
              continue;
            }
          }
          nonNullVariants.push(variant);
        }
        if (hasNullVariant) {
          result.nullable = true;
        }
        if (nonNullVariants.length === 1) {
          const sanitizedSingle = sanitizeInlinedGeminiSchema(nonNullVariants[0], false);
          for (const [k, v] of Object.entries(sanitizedSingle)) {
            if (k === 'nullable') {
              if (v) result.nullable = true;
            } else if (result[k] === undefined) {
              result[k] = v;
            }
          }
        } else if (nonNullVariants.length > 1) {
          result.anyOf = nonNullVariants.map((v) => sanitizeInlinedGeminiSchema(v, false));
        }
      }
      continue;
    }

    if (!ALLOWED_GEMINI_SCHEMA_KEYS.has(key)) {
      continue;
    }

    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const cleanProperties: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(value as Record<string, unknown>)) {
        if (propSchema === false) continue;
        cleanProperties[propName] = sanitizeInlinedGeminiSchema(propSchema, false);
      }
      if (Object.keys(cleanProperties).length > 0) {
        result.properties = cleanProperties;
      }
      continue;
    }

    if (key === 'items') {
      if (Array.isArray(value)) {
        const sanitizedItems = value
          .filter((v) => v && typeof v === 'object')
          .map((v) => sanitizeInlinedGeminiSchema(v, false));
        result.items =
          sanitizedItems.length === 1
            ? sanitizedItems[0]
            : sanitizedItems.length > 1
              ? { anyOf: sanitizedItems }
              : { type: 'string' };
      } else {
        result.items = sanitizeInlinedGeminiSchema(value, false);
      }
      continue;
    }

    if (key === 'type') {
      if (Array.isArray(value)) {
        const hasNull = value.includes('null');
        const mainType = value.find((t) => t !== 'null' && typeof t === 'string');
        result.type = typeof mainType === 'string' ? mainType : 'string';
        if (hasNull) {
          result.nullable = true;
        }
      } else if (typeof value === 'string') {
        if (value === 'null') {
          result.nullable = true;
          if (!result.type) {
            result.type = 'string';
          }
        } else {
          result.type = value;
        }
      }
      continue;
    }

    if (key === 'enum') {
      if (Array.isArray(value) && value.length > 0) {
        rawEnum = value.filter((v) => v !== null && v !== undefined);
      }
      continue;
    }

    if (INTEGER_SCHEMA_FIELDS.has(key)) {
      const numVal = typeof value === 'number' ? value : Number(value);
      if (Number.isFinite(numVal) && numVal >= 0) {
        result[key] = Math.floor(numVal);
      }
      continue;
    }

    if (NUMBER_SCHEMA_FIELDS.has(key)) {
      const numVal = typeof value === 'number' ? value : Number(value);
      if (Number.isFinite(numVal)) {
        result[key] = numVal;
      }
      continue;
    }

    result[key] = value;
  }

  if (!result.type && !result.anyOf) {
    if (rawEnum && rawEnum.length > 0) {
      if (rawEnum.every((v) => typeof v === 'number' && Number.isInteger(v))) {
        result.type = 'integer';
      } else if (rawEnum.every((v) => typeof v === 'number' && Number.isFinite(v))) {
        result.type = 'number';
      } else if (rawEnum.every((v) => typeof v === 'boolean')) {
        result.type = 'boolean';
      } else {
        result.type = 'string';
      }
    } else if (
      result.properties ||
      result.required ||
      result.minProperties !== undefined ||
      result.maxProperties !== undefined
    ) {
      result.type = 'object';
    } else if (
      result.items ||
      raw.prefixItems ||
      result.minItems !== undefined ||
      result.maxItems !== undefined
    ) {
      result.type = 'array';
    } else if (result.minimum !== undefined || result.maximum !== undefined) {
      result.type = 'number';
    } else {
      result.type = 'string';
    }
  }

  if (rawEnum && rawEnum.length > 0) {
    if (result.type === 'string') {
      result.enum = Array.from(new Set(rawEnum.map((v) => String(v))));
    } else {
      delete result.enum;
      const allowedText = `Allowed values: ${Array.from(new Set(rawEnum.map((v) => String(v)))).join(', ')}`;
      const existingDesc = typeof result.description === 'string' ? result.description.trim() : '';
      if (!existingDesc) {
        result.description = allowedText;
      } else if (!existingDesc.includes(allowedText)) {
        result.description = `${existingDesc} (${allowedText})`;
      }
    }
  }

  if (typeof result.format === 'string') {
    const fmt = result.format;
    const type = result.type;
    const isAllowed =
      (type === 'string' && (fmt === 'enum' || fmt === 'date-time')) ||
      (type === 'integer' && (fmt === 'int32' || fmt === 'int64')) ||
      (type === 'number' && (fmt === 'float' || fmt === 'double'));

    if (!isAllowed) {
      delete result.format;
      const fmtHint = `Format: ${fmt}`;
      const existingDesc = typeof result.description === 'string' ? result.description.trim() : '';
      if (!existingDesc) {
        result.description = fmtHint;
      } else if (!existingDesc.includes(fmtHint)) {
        result.description = `${existingDesc} (${fmtHint})`;
      }
    }
  }

  if (result.type === 'array' && !result.items) {
    result.items = { type: 'string' };
  }

  if (Array.isArray(result.required) && result.required.length > 0) {
    if (!result.properties || typeof result.properties !== 'object') {
      result.properties = {};
    }
    const props = result.properties as Record<string, unknown>;
    for (const reqKey of result.required) {
      if (typeof reqKey === 'string' && props[reqKey] === undefined) {
        props[reqKey] = { type: 'string' };
      }
    }
    if (!result.type) {
      result.type = 'object';
    }
  }

  if (!isRoot) {
    if (
      result.type === 'object' &&
      !result.anyOf &&
      (!result.properties || Object.keys(result.properties as Record<string, unknown>).length === 0)
    ) {
      result.properties = {
        _placeholder: {
          type: 'string',
          description: 'Optional placeholder key',
        },
      };
    }
  }

  return result;
}

export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { type: 'object' };
  }

  const cachedByObj = schemaObjectCache.get(schema);
  if (cachedByObj) {
    return cachedByObj;
  }

  let serialized: string | null = null;
  try {
    const str = JSON.stringify(schema);
    if (str && str.length <= MAX_SCHEMA_CACHE_STRING_LENGTH) {
      serialized = str;
      const cachedByStr = schemaStringCache.get(str);
      if (cachedByStr) {
        schemaStringCache.delete(str);
        schemaStringCache.set(str, cachedByStr);
        schemaObjectCache.set(schema, cachedByStr);
        return cachedByStr;
      }
    }
  } catch {
    // Ignore serialization failure
  }

  const inlined = hasSchemaRefOrDefs(schema) ? inlineSchemaRefs(schema) : schema;
  const result = sanitizeInlinedGeminiSchema(inlined, true);

  schemaObjectCache.set(schema, result);
  if (serialized !== null) {
    if (schemaStringCache.size >= MAX_SCHEMA_CACHE_ENTRIES) {
      const oldestKey = schemaStringCache.keys().next().value;
      if (oldestKey !== undefined) {
        schemaStringCache.delete(oldestKey);
      }
    }
    schemaStringCache.set(serialized, result);
  }

  return result;
}

const CANONICAL_BASH_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    command: { type: 'string', description: 'The bash command to execute' },
    restart: { type: 'boolean', description: 'Whether to restart the bash session' },
  },
  required: ['command'],
};

const CANONICAL_TEXT_EDITOR_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    command: {
      type: 'string',
      enum: ['view', 'create', 'str_replace', 'insert', 'undo_edit'],
      description: 'The command to run',
    },
    path: { type: 'string', description: 'The absolute path to the file' },
    file_text: { type: 'string', description: 'The content of the file to create' },
    insert_line: { type: 'integer', description: 'The line number after which to insert the text' },
    new_str: { type: 'string', description: 'The new string to replace old_str with' },
    old_str: { type: 'string', description: 'The string to replace' },
    view_range: {
      type: 'array',
      items: { type: 'integer' },
      description: 'The line range to view',
    },
  },
  required: ['command', 'path'],
};

const CANONICAL_MEMORY_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    command: {
      type: 'string',
      enum: ['view', 'create', 'update', 'delete'],
      description: 'The memory command to run',
    },
    key: { type: 'string', description: 'The memory key' },
    value: { type: 'string', description: 'The value to store' },
  },
  required: ['command'],
};

function buildFunctionParameters(inputSchema: unknown): Record<string, unknown> | undefined {
  if (!inputSchema || typeof inputSchema !== 'object') return undefined;
  const sanitized = sanitizeGeminiSchema(inputSchema);
  if (
    sanitized.type === 'object' &&
    !sanitized.anyOf &&
    (!sanitized.properties ||
      Object.keys(sanitized.properties as Record<string, unknown>).length === 0)
  ) {
    return undefined;
  }
  return sanitized;
}

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? '';
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => canonicalizeJson(v)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalizeJson(obj[k])).join(',') + '}';
}

export class ThoughtSignatureStore {
  private map = new Map<string, string>();
  private readonly maxEntries: number;

  constructor(maxEntries = 4096) {
    this.maxEntries = maxEntries;
  }

  public remember(call: {
    id?: string;
    name: string;
    args?: unknown;
    thoughtSignature?: string;
  }): void {
    if (!call.thoughtSignature) return;
    const key = `${call.id || ''}\0${call.name}\0${canonicalizeJson(call.args)}`;
    this.set(key, call.thoughtSignature);
    if (call.id) {
      this.set(`id:${call.id}`, call.thoughtSignature);
    }
  }

  public restore(call: { id?: string; name: string; args?: unknown }): string | undefined {
    const key = `${call.id || ''}\0${call.name}\0${canonicalizeJson(call.args)}`;
    if (this.map.has(key)) {
      const val = this.map.get(key)!;
      this.set(key, val);
      return val;
    }
    if (call.id && this.map.has(`id:${call.id}`)) {
      const val = this.map.get(`id:${call.id}`)!;
      this.set(`id:${call.id}`, val);
      return val;
    }
    const nameArgsSuffix = `\0${call.name}\0${canonicalizeJson(call.args)}`;
    for (const [k, v] of this.map.entries()) {
      if (k.endsWith(nameArgsSuffix)) {
        this.set(k, v);
        return v;
      }
    }
    return undefined;
  }

  public clear(): void {
    this.map.clear();
  }

  private set(key: string, value: string): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const firstKey = this.map.keys().next().value;
      if (firstKey !== undefined) {
        this.map.delete(firstKey);
      }
    }
    this.map.set(key, value);
  }
}

export const thoughtSignatureStore = new ThoughtSignatureStore();

function extractFunctionResultAndMedia(
  toolId: string,
  toolName: string,
  block: Record<string, unknown>
): GeminiPart[] {
  const isError = Boolean(block.is_error);
  const mediaParts: GeminiPart[] = [];
  let responseData: Record<string, unknown>;

  if (Array.isArray(block.content)) {
    const textSegments: string[] = [];
    for (const sub of block.content) {
      if (!sub || typeof sub !== 'object') {
        textSegments.push(String(sub ?? ''));
        continue;
      }
      const subBlock = sub as Record<string, unknown>;
      if (subBlock.type === 'text') {
        textSegments.push(typeof subBlock.text === 'string' ? subBlock.text : '');
      } else if (subBlock.type === 'image' || subBlock.type === 'document') {
        const source = subBlock.source as
          { type?: string; media_type?: string; data?: string } | undefined;
        if (source && source.type === 'base64' && typeof source.data === 'string') {
          mediaParts.push({
            inlineData: {
              mimeType: source.media_type || 'application/octet-stream',
              data: source.data,
            },
          });
        }
      } else {
        textSegments.push(JSON.stringify(subBlock));
      }
    }

    const joinedText = textSegments.join('\n');
    if (isError) {
      responseData = { error: joinedText };
    } else {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(joinedText);
      } catch {
        parsedJson = undefined;
      }
      if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
        responseData = parsedJson as Record<string, unknown>;
      } else {
        responseData = { result: joinedText };
      }
    }
  } else if (typeof block.content === 'string') {
    if (isError) {
      responseData = { error: block.content };
    } else {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(block.content);
      } catch {
        parsedJson = undefined;
      }
      if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
        responseData = parsedJson as Record<string, unknown>;
      } else {
        responseData = { result: block.content };
      }
    }
  } else if (
    typeof block.content === 'object' &&
    block.content !== null &&
    !Array.isArray(block.content)
  ) {
    if (isError) {
      responseData = { error: JSON.stringify(block.content) };
    } else {
      responseData = block.content as Record<string, unknown>;
    }
  } else if (block.content !== undefined) {
    if (isError) {
      responseData = { error: String(block.content) };
    } else {
      responseData = { result: block.content };
    }
  } else {
    responseData = isError ? { error: '' } : { result: '' };
  }

  const fnResponsePart: GeminiPart = {
    functionResponse: {
      ...(toolId ? { id: toolId } : {}),
      name: toolName,
      response: responseData,
    },
  };

  return [fnResponsePart, ...mediaParts];
}

function generateRandomId(prefix: string): string {
  const hex = crypto.randomUUID().replace(/-/g, '');
  return `${prefix}${hex.slice(0, 24)}`;
}

export function convertClaudeToGeminiRequest(
  claudeReq: ClaudeRequest,
  options?: { isHighEffort?: boolean; skipTools?: boolean }
): GeminiGenerateContentRequest {
  let systemInstruction: { parts: Array<{ text: string }> } | undefined;

  if (typeof claudeReq.system === 'string') {
    const trimmed = claudeReq.system.trim();
    if (trimmed) {
      systemInstruction = { parts: [{ text: trimmed }] };
    }
  } else if (Array.isArray(claudeReq.system)) {
    const textParts = claudeReq.system
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
          return item.text.trim();
        }
        return '';
      })
      .filter(Boolean);

    if (textParts.length > 0) {
      systemInstruction = { parts: [{ text: textParts.join('\n') }] };
    }
  }

  // Pass 1: resolve tool_use ids to tool names for functionResponse pairing
  const toolIdToName = new Map<string, string>();
  for (const msg of claudeReq.messages || []) {
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (
          block &&
          typeof block === 'object' &&
          'type' in block &&
          block.type === 'tool_use' &&
          'id' in block &&
          typeof block.id === 'string' &&
          'name' in block &&
          typeof block.name === 'string'
        ) {
          toolIdToName.set(block.id, block.name);
        }
      }
    }
  }

  // Pass 2: map messages and merge adjacent messages with identical roles
  const contents: GeminiContent[] = [];
  const pendingCalls: Array<{ id: string; name: string }> = [];

  for (const msg of claudeReq.messages || []) {
    const mappedRole: 'user' | 'model' = msg.role === 'assistant' ? 'model' : 'user';
    const parts: GeminiPart[] = [];
    let pendingSignature: string | undefined;

    if (typeof msg.content === 'string') {
      parts.push({ text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const item of msg.content) {
        if (!item || typeof item !== 'object' || !('type' in item)) continue;
        const block = item as Record<string, unknown>;

        if (block.type === 'text') {
          const textVal = typeof block.text === 'string' ? block.text : '';
          if (textVal !== '' || msg.content.length === 1) {
            parts.push({ text: textVal });
          }
        } else if (block.type === 'thinking') {
          if (typeof block.signature === 'string' && block.signature.trim().length > 0) {
            pendingSignature = block.signature.trim();
          }
          if (typeof block.thinking === 'string' && block.thinking.length > 0) {
            parts.push({ text: block.thinking, thought: true });
          }
        } else if (block.type === 'redacted_thinking') {
          if (typeof block.data === 'string' && block.data.trim().length > 0) {
            pendingSignature = block.data.trim();
          }
        } else if (block.type === 'image' || block.type === 'document') {
          const source = block.source as
            { type?: string; media_type?: string; data?: string } | undefined;
          if (source && source.type === 'base64') {
            parts.push({
              inlineData: {
                mimeType: source.media_type || 'application/octet-stream',
                data: String(source.data || ''),
              },
            });
          }
        } else if (block.type === 'tool_use') {
          const toolId = typeof block.id === 'string' ? block.id : '';
          const toolName = String(block.name || '');
          const toolArgs =
            block.input && typeof block.input === 'object' && !Array.isArray(block.input)
              ? (block.input as Record<string, unknown>)
              : {};

          const sig =
            pendingSignature ||
            thoughtSignatureStore.restore({ id: toolId, name: toolName, args: toolArgs }) ||
            'skip_thought_signature_validator';
          pendingSignature = undefined;

          pendingCalls.push({ id: toolId, name: toolName });

          parts.push({
            functionCall: {
              ...(toolId ? { id: toolId } : {}),
              name: toolName,
              args: toolArgs,
            },
            thoughtSignature: sig,
          });
        } else if (block.type === 'tool_result') {
          const toolId = typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
          let matchedCallIndex = -1;
          if (toolId) {
            matchedCallIndex = pendingCalls.findIndex((call) => call.id === toolId);
          }
          if (matchedCallIndex === -1 && pendingCalls.length === 1) {
            matchedCallIndex = 0;
          }

          let toolName = typeof block.name === 'string' ? block.name : '';
          let resolvedId = toolId;
          if (matchedCallIndex >= 0) {
            const matched = pendingCalls.splice(matchedCallIndex, 1)[0];
            if (!toolName) toolName = matched.name;
            if (!resolvedId) resolvedId = matched.id;
          }

          if (!toolName) {
            toolName = toolIdToName.get(toolId) || toolId || 'tool';
          }

          const resultParts = extractFunctionResultAndMedia(resolvedId, toolName, block);
          parts.push(...resultParts);
        }
      }
    }

    if (parts.length === 0) {
      parts.push({ text: '' });
    }

    // Merge consecutive messages with identical mapped role for Gemini alternating-turn validation
    if (contents.length > 0 && contents[contents.length - 1].role === mappedRole) {
      contents[contents.length - 1].parts.push(...parts);
    } else {
      contents.push({ role: mappedRole, parts });
    }
  }

  // Tools & tool_choice
  const functionDeclarations: GeminiFunctionDeclaration[] = [];
  const serverTools: GeminiTool[] = [];
  let hasServerTools = false;

  if (!options?.skipTools && Array.isArray(claudeReq.tools) && claudeReq.tools.length > 0) {
    for (const t of claudeReq.tools) {
      if (!t || typeof t !== 'object') continue;
      const toolType = typeof t.type === 'string' ? t.type.toLowerCase() : '';
      const toolName = typeof t.name === 'string' ? t.name.toLowerCase() : '';
      const rawSchema = t.input_schema;
      const hasInputSchema = Boolean(rawSchema && typeof rawSchema === 'object');
      const isCustomTool = toolType === 'custom' || hasInputSchema;

      // Server-side tools (only for non-custom tools without input_schema)
      if (!isCustomTool) {
        if (toolType.startsWith('code_execution')) {
          if (!serverTools.some((st) => st.codeExecution)) {
            serverTools.push({ codeExecution: {} });
          }
          hasServerTools = true;
          continue;
        }

        if (toolType.startsWith('web_fetch') || toolType === 'url_context') {
          if (!serverTools.some((st) => st.urlContext)) {
            serverTools.push({ urlContext: {} });
          }
          hasServerTools = true;
          continue;
        }

        if (toolType.startsWith('google_maps')) {
          if (!serverTools.some((st) => st.googleMaps)) {
            serverTools.push({ googleMaps: {} });
          }
          hasServerTools = true;
          continue;
        }
      }

      // Built-in client tools
      if (toolType.startsWith('bash') || toolName === 'bash') {
        const params = hasInputSchema
          ? buildFunctionParameters(rawSchema)
          : CANONICAL_BASH_PARAMETERS;
        functionDeclarations.push({
          name: t.name || 'bash',
          ...(t.description ? { description: String(t.description) } : {}),
          ...(params ? { parameters: params } : {}),
        });
        continue;
      }

      if (
        toolType.startsWith('text_editor') ||
        toolName.startsWith('text_editor') ||
        toolName === 'str_replace_editor'
      ) {
        const params = hasInputSchema
          ? buildFunctionParameters(rawSchema)
          : CANONICAL_TEXT_EDITOR_PARAMETERS;
        functionDeclarations.push({
          name: t.name || 'str_replace_editor',
          ...(t.description ? { description: String(t.description) } : {}),
          ...(params ? { parameters: params } : {}),
        });
        continue;
      }

      if (toolType.startsWith('memory') || toolName === 'memory') {
        const params = hasInputSchema
          ? buildFunctionParameters(rawSchema)
          : CANONICAL_MEMORY_PARAMETERS;
        functionDeclarations.push({
          name: t.name || 'memory',
          ...(t.description ? { description: String(t.description) } : {}),
          ...(params ? { parameters: params } : {}),
        });
        continue;
      }

      // Custom tool
      const params = hasInputSchema ? buildFunctionParameters(rawSchema) : undefined;
      functionDeclarations.push({
        name: String(t.name),
        ...(t.description ? { description: String(t.description) } : {}),
        ...(params ? { parameters: params } : {}),
      });
    }
  }

  let tools: GeminiTool[] | undefined;
  const toolList: GeminiTool[] = [];
  if (functionDeclarations.length > 0) {
    toolList.push({ functionDeclarations });
  }
  if (serverTools.length > 0) {
    toolList.push(...serverTools);
  }
  if (toolList.length > 0) {
    tools = toolList;
  }

  let toolConfig: GeminiToolConfig | undefined;
  let mode: 'AUTO' | 'ANY' | 'NONE' | undefined;
  let allowedFunctionNames: string[] | undefined;

  if (!options?.skipTools && claudeReq.tool_choice) {
    if (typeof claudeReq.tool_choice === 'string') {
      const m = claudeReq.tool_choice.toLowerCase();
      if (m === 'auto') mode = 'AUTO';
      else if (m === 'any') mode = 'ANY';
      else if (m === 'none') mode = 'NONE';
    } else if (typeof claudeReq.tool_choice === 'object') {
      const tc = claudeReq.tool_choice as { type?: string; name?: string };
      if (tc.type === 'auto') mode = 'AUTO';
      else if (tc.type === 'any') mode = 'ANY';
      else if (tc.type === 'none') mode = 'NONE';
      else if (tc.type === 'tool' && tc.name) {
        mode = 'ANY';
        allowedFunctionNames = [tc.name];
      }
    }
  }

  if (allowedFunctionNames && functionDeclarations.length > 0) {
    const declaredNames = new Set(functionDeclarations.map((d) => d.name));
    allowedFunctionNames = allowedFunctionNames.filter((name) => declaredNames.has(name));
  }

  const functionCallingConfig =
    mode && (functionDeclarations.length > 0 || mode === 'NONE')
      ? {
          mode,
          ...(allowedFunctionNames && allowedFunctionNames.length > 0
            ? { allowedFunctionNames }
            : {}),
        }
      : undefined;

  if (functionCallingConfig || hasServerTools) {
    toolConfig = {
      ...(functionCallingConfig ? { functionCallingConfig } : {}),
      ...(hasServerTools ? { includeServerSideToolInvocations: true } : {}),
    };
  }

  // Generation & thinking config
  let generationConfig: GeminiGenerationConfig = {};
  if (typeof claudeReq.max_tokens === 'number') {
    generationConfig.maxOutputTokens = claudeReq.max_tokens;
  }
  if (typeof claudeReq.temperature === 'number') {
    generationConfig.temperature = claudeReq.temperature;
  }
  if (typeof claudeReq.top_p === 'number') {
    generationConfig.topP = claudeReq.top_p;
  }
  if (typeof claudeReq.top_k === 'number') {
    generationConfig.topK = claudeReq.top_k;
  }
  if (Array.isArray(claudeReq.stop_sequences)) {
    generationConfig.stopSequences = claudeReq.stop_sequences;
  }

  const effortFromConfig = normalizeThinkingEffort(claudeReq.output_config?.effort);
  const effectiveEffort: ThinkingEffortLevel | null =
    effortFromConfig ?? (options?.isHighEffort ? 'high' : null);

  const thinkingObj =
    typeof claudeReq.thinking === 'object' && claudeReq.thinking !== null
      ? (claudeReq.thinking as { type?: unknown; budget_tokens?: unknown })
      : null;
  const thinkingType =
    typeof thinkingObj?.type === 'string' ? thinkingObj.type.trim().toLowerCase() : '';
  const explicitBudget =
    typeof thinkingObj?.budget_tokens === 'number' &&
    Number.isFinite(thinkingObj.budget_tokens) &&
    thinkingObj.budget_tokens > 0
      ? thinkingObj.budget_tokens
      : null;

  let targetLevel: GeminiThinkingLevel | null = null;
  if (effectiveEffort !== null) {
    targetLevel = resolveThinkingLevel(effectiveEffort);
  } else if (thinkingType === 'disabled') {
    targetLevel = null;
  } else if (thinkingType === 'enabled') {
    targetLevel = explicitBudget !== null ? mapBudgetTokensToThinkingLevel(explicitBudget) : 'HIGH';
  } else if (thinkingType === 'adaptive') {
    targetLevel = 'HIGH';
  }

  if (targetLevel !== null) {
    applyThinkingConfig(generationConfig as Record<string, unknown>, targetLevel);
  }

  const result: GeminiGenerateContentRequest = { contents };
  if (systemInstruction) result.systemInstruction = systemInstruction;
  if (tools) result.tools = tools;
  if (toolConfig) result.toolConfig = toolConfig;
  if (Object.keys(generationConfig).length > 0) result.generationConfig = generationConfig;

  return result;
}

export function convertClaudeToGeminiCountTokensRequest(
  claudeReq: ClaudeRequest,
  upstreamModel?: string
): GeminiCountTokensRequest {
  const geminiReq = convertClaudeToGeminiRequest(claudeReq);
  const resolvedModel = (upstreamModel || claudeReq.model || '').trim().replace(/^models\//, '');
  const hasExtendedContext = Boolean(
    geminiReq.systemInstruction || (geminiReq.tools && geminiReq.tools.length > 0)
  );

  if (hasExtendedContext && resolvedModel) {
    return {
      generateContentRequest: {
        model: `models/${resolvedModel}`,
        contents: geminiReq.contents,
        ...(geminiReq.systemInstruction ? { systemInstruction: geminiReq.systemInstruction } : {}),
        ...(geminiReq.tools ? { tools: geminiReq.tools } : {}),
      },
    };
  }

  return { contents: geminiReq.contents };
}

export function convertGeminiToClaudeResponse(
  geminiRes: unknown,
  requestedModel: string
): ClaudeMessageResponse {
  const res = geminiRes as GeminiGenerateContentResponse | null | undefined;
  const candidate: GeminiCandidate | undefined = res?.candidates?.[0];
  const parts: GeminiPart[] = candidate?.content?.parts || [];
  const content: ClaudeContentBlockResult[] = [];
  let hasToolUse = false;
  let activeThinkingBlock: ClaudeContentBlockResult | null = null;

  for (const part of parts) {
    if (part.thought === true && typeof part.text === 'string') {
      const thinkingBlock: ClaudeContentBlockResult = {
        type: 'thinking',
        thinking: part.text,
        ...(part.thoughtSignature ? { signature: part.thoughtSignature } : {}),
      };
      content.push(thinkingBlock);
      activeThinkingBlock = thinkingBlock;
    } else if (!part.thought && typeof part.text === 'string') {
      content.push({ type: 'text', text: part.text });
      activeThinkingBlock = null;
    } else if (part.functionCall) {
      hasToolUse = true;
      const toolId = part.functionCall.id || generateRandomId('toolu_');
      const toolArgs =
        part.functionCall.args && typeof part.functionCall.args === 'object'
          ? part.functionCall.args
          : {};

      if (part.thoughtSignature) {
        thoughtSignatureStore.remember({
          id: toolId,
          name: part.functionCall.name,
          args: toolArgs,
          thoughtSignature: part.thoughtSignature,
        });

        if (activeThinkingBlock && !activeThinkingBlock.signature) {
          activeThinkingBlock.signature = part.thoughtSignature;
        } else if (!activeThinkingBlock) {
          content.push({
            type: 'redacted_thinking',
            data: part.thoughtSignature,
          });
        }
      }

      activeThinkingBlock = null;

      content.push({
        type: 'tool_use',
        id: toolId,
        name: part.functionCall.name,
        input: toolArgs,
      });
    }
  }

  if (content.length === 0) {
    content.push({ type: 'text', text: '' });
  }

  let stopReason: 'end_turn' | 'max_tokens' | 'tool_use' | string = 'end_turn';
  if (hasToolUse) {
    stopReason = 'tool_use';
  } else if (candidate?.finishReason === 'MAX_TOKENS') {
    stopReason = 'max_tokens';
  } else if (candidate?.finishReason === 'STOP') {
    stopReason = 'end_turn';
  }

  const inputTokens = res?.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens =
    (res?.usageMetadata?.candidatesTokenCount ?? 0) + (res?.usageMetadata?.thoughtsTokenCount ?? 0);

  return {
    id: generateRandomId('msg_'),
    type: 'message',
    role: 'assistant',
    model: requestedModel,
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
    },
  };
}

export function convertGeminiToClaudeCountTokensResponse(geminiRes: unknown): {
  input_tokens: number;
} {
  const totalTokens =
    typeof (geminiRes as { totalTokens?: number })?.totalTokens === 'number'
      ? (geminiRes as { totalTokens: number }).totalTokens
      : 0;
  return { input_tokens: totalTokens };
}

export function convertGeminiToClaudeModelsResponse(geminiModelsRes: unknown): {
  data: Array<{ id: string; type: 'model'; display_name: string; created_at: string }>;
  object: 'list';
} {
  const models = (geminiModelsRes as GeminiModelsListResponse | null | undefined)?.models || [];
  const data = models.map((m: GeminiModelInfo) => {
    const id = String(m.name || '').replace(/^models\//, '');
    const displayName = m.displayName || id;
    return {
      id,
      type: 'model' as const,
      display_name: displayName,
      created_at: '2025-01-01T00:00:00Z',
    };
  });
  return { data, object: 'list' };
}

export function convertGeminiToClaudeModelDetail(
  geminiModel: unknown,
  fallbackModelId?: string
): { id: string; type: 'model'; display_name: string; created_at: string } {
  const m = geminiModel as GeminiModelInfo | null | undefined;
  const rawId = m?.name || fallbackModelId || '';
  const id = rawId.replace(/^models\//, '');
  const displayName = m?.displayName || id;
  return {
    id,
    type: 'model',
    display_name: displayName,
    created_at: '2025-01-01T00:00:00Z',
  };
}

export function convertGeminiErrorToClaudeError(
  geminiErr: unknown,
  status?: number
): NormalizedErrorResponse {
  const target = Array.isArray(geminiErr) && geminiErr.length > 0 ? geminiErr[0] : geminiErr;
  let message = 'An error occurred with the Gemini upstream service.';
  let errObj: Record<string, unknown> | null = null;

  if (typeof target === 'string') {
    const trimmed = target.trim();
    if (trimmed.length > 0) {
      message = trimmed.length > 500 ? `${trimmed.slice(0, 500)}...` : trimmed;
    }
  } else if (target && typeof target === 'object') {
    errObj = target as Record<string, unknown>;
    const errSub =
      errObj.error && typeof errObj.error === 'object'
        ? (errObj.error as Record<string, unknown>)
        : null;
    if (typeof errSub?.message === 'string' && errSub.message.trim().length > 0) {
      message = errSub.message.trim();
    } else if (typeof errObj.message === 'string' && errObj.message.trim().length > 0) {
      message = errObj.message.trim();
    } else if (typeof errObj.raw === 'string' && errObj.raw.trim().length > 0) {
      const trimmed = errObj.raw.trim();
      message = trimmed.length > 500 ? `${trimmed.slice(0, 500)}...` : trimmed;
    }
  }

  const errSubObj =
    errObj?.error && typeof errObj.error === 'object'
      ? (errObj.error as Record<string, unknown>)
      : null;
  const effectiveStatus =
    status ?? (typeof errSubObj?.code === 'number' ? errSubObj.code : undefined);

  let errorType = 'api_error';
  if (effectiveStatus === 400) {
    errorType = 'invalid_request_error';
  } else if (effectiveStatus === 401) {
    errorType = 'authentication_error';
  } else if (effectiveStatus === 403) {
    errorType = 'permission_error';
  } else if (effectiveStatus === 404) {
    errorType = 'not_found_error';
  } else if (effectiveStatus === 413) {
    errorType = 'request_too_large';
  } else if (effectiveStatus === 429) {
    errorType = 'rate_limit_error';
  } else if (effectiveStatus === 503 || effectiveStatus === 529) {
    errorType = 'overloaded_error';
  }

  return {
    type: 'error',
    error: {
      type: errorType,
      message,
    },
  };
}

export function createGeminiToClaudeSseTransformStream(
  requestedModel: string,
  options?: { onEvent?: (event: unknown) => void }
): TransformStream<Uint8Array, Uint8Array> {
  const msgId = generateRandomId('msg_');
  let messageStarted = false;
  let currentBlockType: 'thinking' | 'text' | null = null;
  let currentBlockIndex = -1;
  let hasToolUse = false;
  let inputTokens = 0;
  let outputTokens = 0;
  let finishStopReason: 'end_turn' | 'max_tokens' | null = null;
  let currentThinkingHasSignature = false;

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = '';

  const emitEvent = (
    controller: TransformStreamDefaultController<Uint8Array>,
    eventType: string,
    data: unknown
  ) => {
    try {
      options?.onEvent?.(data);
    } catch {
      // Ignored
    }
    controller.enqueue(encoder.encode(`event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`));
  };

  const closeCurrentBlock = (controller: TransformStreamDefaultController<Uint8Array>) => {
    if (currentBlockType !== null && currentBlockIndex >= 0) {
      emitEvent(controller, 'content_block_stop', {
        type: 'content_block_stop',
        index: currentBlockIndex,
      });
      currentBlockType = null;
    }
  };

  const processLine = (
    controller: TransformStreamDefaultController<Uint8Array>,
    rawLine: string
  ) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;

    let parsed: GeminiGenerateContentResponse;
    try {
      parsed = JSON.parse(dataStr) as GeminiGenerateContentResponse;
    } catch {
      return;
    }

    if (!messageStarted) {
      messageStarted = true;
      if (typeof parsed.usageMetadata?.promptTokenCount === 'number') {
        inputTokens = parsed.usageMetadata.promptTokenCount;
      }
      emitEvent(controller, 'message_start', {
        type: 'message_start',
        message: {
          id: msgId,
          type: 'message',
          role: 'assistant',
          model: requestedModel,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: {
            input_tokens: inputTokens,
            output_tokens: 0,
          },
        },
      });
    }

    const candidate = parsed.candidates?.[0];

    if (candidate?.finishReason === 'MAX_TOKENS') {
      finishStopReason = 'max_tokens';
    } else if (candidate?.finishReason === 'STOP') {
      finishStopReason = 'end_turn';
    }

    const parts = candidate?.content?.parts || [];
    for (const part of parts) {
      if (part.thought === true && typeof part.text === 'string') {
        if (currentBlockType !== 'thinking') {
          closeCurrentBlock(controller);
          currentBlockIndex++;
          currentBlockType = 'thinking';
          currentThinkingHasSignature = false;
          emitEvent(controller, 'content_block_start', {
            type: 'content_block_start',
            index: currentBlockIndex,
            content_block: {
              type: 'thinking',
              thinking: '',
            },
          });
        }
        emitEvent(controller, 'content_block_delta', {
          type: 'content_block_delta',
          index: currentBlockIndex,
          delta: {
            type: 'thinking_delta',
            thinking: part.text,
          },
        });
        if (part.thoughtSignature && !currentThinkingHasSignature) {
          currentThinkingHasSignature = true;
          emitEvent(controller, 'content_block_delta', {
            type: 'content_block_delta',
            index: currentBlockIndex,
            delta: {
              type: 'signature_delta',
              signature: part.thoughtSignature,
            },
          });
        }
      } else if (!part.thought && typeof part.text === 'string') {
        if (currentBlockType !== 'text') {
          closeCurrentBlock(controller);
          currentBlockIndex++;
          currentBlockType = 'text';
          emitEvent(controller, 'content_block_start', {
            type: 'content_block_start',
            index: currentBlockIndex,
            content_block: {
              type: 'text',
              text: '',
            },
          });
        }
        emitEvent(controller, 'content_block_delta', {
          type: 'content_block_delta',
          index: currentBlockIndex,
          delta: {
            type: 'text_delta',
            text: part.text,
          },
        });
      } else if (part.functionCall) {
        const toolId = part.functionCall.id || generateRandomId('toolu_');
        const toolArgs =
          part.functionCall.args && typeof part.functionCall.args === 'object'
            ? part.functionCall.args
            : {};

        if (part.thoughtSignature) {
          thoughtSignatureStore.remember({
            id: toolId,
            name: part.functionCall.name,
            args: toolArgs,
            thoughtSignature: part.thoughtSignature,
          });

          if (currentBlockType === 'thinking') {
            if (!currentThinkingHasSignature) {
              currentThinkingHasSignature = true;
              emitEvent(controller, 'content_block_delta', {
                type: 'content_block_delta',
                index: currentBlockIndex,
                delta: {
                  type: 'signature_delta',
                  signature: part.thoughtSignature,
                },
              });
            }
            closeCurrentBlock(controller);
          } else {
            closeCurrentBlock(controller);
            currentBlockIndex++;
            emitEvent(controller, 'content_block_start', {
              type: 'content_block_start',
              index: currentBlockIndex,
              content_block: {
                type: 'redacted_thinking',
                data: part.thoughtSignature,
              },
            });
            emitEvent(controller, 'content_block_stop', {
              type: 'content_block_stop',
              index: currentBlockIndex,
            });
          }
        } else {
          closeCurrentBlock(controller);
        }

        currentBlockIndex++;
        hasToolUse = true;
        emitEvent(controller, 'content_block_start', {
          type: 'content_block_start',
          index: currentBlockIndex,
          content_block: {
            type: 'tool_use',
            id: toolId,
            name: part.functionCall.name,
            input: {},
          },
        });
        emitEvent(controller, 'content_block_delta', {
          type: 'content_block_delta',
          index: currentBlockIndex,
          delta: {
            type: 'input_json_delta',
            partial_json: JSON.stringify(toolArgs),
          },
        });
        emitEvent(controller, 'content_block_stop', {
          type: 'content_block_stop',
          index: currentBlockIndex,
        });
      }
    }

    if (parsed.usageMetadata) {
      if (typeof parsed.usageMetadata.promptTokenCount === 'number') {
        inputTokens = parsed.usageMetadata.promptTokenCount;
      }
      outputTokens =
        (parsed.usageMetadata.candidatesTokenCount ?? 0) +
        (parsed.usageMetadata.thoughtsTokenCount ?? 0);
    }
  };

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        processLine(controller, line);
      }
    },
    flush(controller) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        const remainingLines = buffer.split('\n');
        for (const line of remainingLines) {
          processLine(controller, line);
        }
      }

      if (!messageStarted) {
        messageStarted = true;
        emitEvent(controller, 'message_start', {
          type: 'message_start',
          message: {
            id: msgId,
            type: 'message',
            role: 'assistant',
            model: requestedModel,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: {
              input_tokens: inputTokens,
              output_tokens: 0,
            },
          },
        });
      }

      closeCurrentBlock(controller);

      const finalStopReason = hasToolUse ? 'tool_use' : finishStopReason || 'end_turn';
      emitEvent(controller, 'message_delta', {
        type: 'message_delta',
        delta: {
          stop_reason: finalStopReason,
          stop_sequence: null,
        },
        usage: {
          output_tokens: outputTokens,
        },
      });
      emitEvent(controller, 'message_stop', {
        type: 'message_stop',
      });
    },
  });
}

export const geminiProxyConverter = {
  sanitizeGeminiSchema,
  convertClaudeToGeminiRequest,
  convertClaudeToGeminiCountTokensRequest,
  convertGeminiToClaudeResponse,
  convertGeminiToClaudeCountTokensResponse,
  convertGeminiToClaudeModelsResponse,
  convertGeminiToClaudeModelDetail,
  convertGeminiErrorToClaudeError,
  createGeminiToClaudeSseTransformStream,
  ThoughtSignatureStore,
  thoughtSignatureStore,
};
