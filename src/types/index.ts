import type { Context } from 'hono';
import type { D1Database, KVNamespace, R2Bucket } from './bindings';

export type {
  D1Database,
  D1DatabaseSession,
  D1ExecResult,
  D1Meta,
  D1PreparedStatement,
  D1Result,
  D1SessionBookmark,
  D1SessionConstraint,
  ExecutionContext,
  KVNamespace,
  R2Bucket,
  R2Checksums,
  R2ListOptions,
  R2MultipartOptions,
  R2MultipartUpload,
  R2Object,
  R2ObjectBody,
  R2Objects,
  R2PutOptions,
  ScheduledController,
  Tracing,
} from './bindings';

export type EffortLevel = 'low' | 'medium' | 'high';
export type SchedulingStrategy = 'least-used' | 'round-robin' | 'weighted';
export type UpstreamServerType = 'direct' | 'proxy';
export interface TodoItem {
  id: string;
  text: string;
  completed: boolean;
  createdAt: number;
  completedAt?: number;
}

export interface ModelMappingRule {
  target?: string;
  targets?: string[];
  strategy?: SchedulingStrategy;
}

export type ModelMappingTarget = string | string[] | ModelMappingRule;
export type ModelMappingsConfig = Record<string, ModelMappingTarget>;
export type EffortModelMappings = Record<EffortLevel, ModelMappingsConfig>;

export interface UpstreamServerConfig {
  url: string;
  name?: string;
  weight: number;
  enabled: boolean;
  type: UpstreamServerType;
  apiKeys?: string[];
}

export interface UpstreamServerStatus {
  index: number;
  url: string;
  name?: string;
  weight: number;
  enabled: boolean;
  type: UpstreamServerType;
  apiKeysCount: number;
  isIsolated: boolean;
  consecutiveFailures: number;
  lastFailureTime?: number;
  lastFailureReason?: string | number;
}

export interface UpstreamProbeNodeResult {
  serverIndex: number;
  name: string;
  url: string;
  probeUrl: string;
  healthy: boolean;
  status?: number;
  latencyMs?: number;
  error?: string;
}

export interface UpstreamProbeSummary {
  total: number;
  healthyCount: number;
  degraded: boolean;
  summaryStatus: 'healthy' | 'degraded' | 'down' | 'no_nodes';
  timestamp: number;
  nodes: UpstreamProbeNodeResult[];
}

export interface UpstreamServerSelection {
  server: UpstreamServerConfig;
  serverIndex: number;
  strategy: string;
}

export interface ModelNodeMetrics {
  requests: number;
  success: number;
  error: number;
  totalDuration: number;
  durationCount: number;
}

export interface TokenUsageTotals {
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

export interface TimeSeriesPoint {
  time: string;
  total: number;
  success: number;
  error: number;
  avgDurationMs: number;
  models: Record<string, number>;
  modelDurations?: Record<string, number>;
  modelNodes?: Record<string, Record<string, ModelNodeMetrics>>;
  totalTokens?: number;
  tokens?: TokenUsageTotals;
  modelTokens?: Record<string, TokenUsageTotals>;
}

export interface StatsResult {
  totalLogs: number;
  sampleSize: number;
  successCount: number;
  errorCount: number;
  avgDurationMs: number;
  bucketMinutes?: number;
  timeSeries: TimeSeriesPoint[];
  tokenUsage?: TokenUsageTotals;
}

export interface DiscoverAppConfig {
  id: string;
  type: 'builtin' | 'custom';
  name: string;
  description?: string;
  icon: string;
  color: string;
  badge?: string;
  enabled: boolean;
  order: number;
  url?: string;
  useGateway?: boolean;
  createdAt?: number;
}

export interface CustomWebAppConfig {
  id: string;
  name: string;
  url: string;
  description?: string;
  icon?: string;
  color?: string;
  useGateway?: boolean;
  createdAt: number;
}

export interface RuntimeConfig {
  logLevel: 'error' | 'warn' | 'info' | 'debug';
  effortLevel: EffortLevel;
  effortModelMappings: EffortModelMappings;
  modelMappings: ModelMappingsConfig;
  upstreamServers: UpstreamServerConfig[];
  stripSystemFingerprints: boolean;
  stripGeminiLabels: boolean;
  customSystemInstruction: string;
  ignoredTools: string[];
  upstreamTimeoutMs: number;
  countTokensModel: string;
  timeZone: string;
  enableTransactionLogs: boolean;
  logRetentionDays: number;
  playgroundModels?: string[];
  geminiModelsThinkingTiersOnly: boolean;
  customWebApps?: CustomWebAppConfig[];
  discoverApps?: DiscoverAppConfig[];
}

export interface DefaultConfigFile {
  logLevel?: RuntimeConfig['logLevel'];
  effortLevel?: EffortLevel;
  timeZone?: string;
  upstreamTimeoutMs?: number;
  enableTransactionLogs?: boolean;
  logRetentionDays?: number;
  stripSystemFingerprints?: boolean;
  stripGeminiLabels?: boolean;
  customSystemInstruction?: string;
  countTokensModel?: string;
  upstreamServers?: UpstreamServerConfig[];
  modelMappings?: ModelMappingsConfig;
  effortModelMappings?: EffortModelMappings;
  ignoredTools?: string[];
  playgroundModels?: string[];
  geminiModelsThinkingTiersOnly?: boolean;
  discoverApps?: DiscoverAppConfig[];
  customWebApps?: CustomWebAppConfig[];
}

export interface WorkerVersionMetadata {
  id: string;
  tag?: string;
  timestamp: string;
}

export interface RevisionAwareKVNamespace extends KVNamespace {
  getRevision?(key: string): Promise<number | null>;
}

export interface DirectoryAwareR2Bucket extends R2Bucket {
  deletePrefixDirectory?(prefix: string): Promise<number>;
  deleteLogsBeforeDate?(cutoffDate: string): Promise<number>;
}

export interface Env {
  GEMINI_BASE_URL?: string;
  ADMIN_SECRET_KEY?: string;
  EFFORT_LEVEL?: string;
  MODEL_MAPPINGS?: string;
  IGNORED_TOOLS?: string;
  CUSTOM_SYSTEM_INSTRUCTION?: string;
  STRIP_SYSTEM_FINGERPRINTS?: string;
  STRIP_GEMINI_LABELS?: string;
  UPSTREAM_TIMEOUT_MS?: string;
  COUNT_TOKENS_MODEL?: string;
  TIME_ZONE?: string;
  ENABLE_TRANSACTION_LOGS?: string;
  ENABLE_RESPONSE_LOGS?: string;
  LOG_RETENTION_DAYS?: string;
  GEMINI_MODELS_THINKING_TIERS_ONLY?: string;
  DB?: D1Database;
  LOGS_DB?: D1Database;
  STORAGE_BUCKET?: R2Bucket;
  CONFIG_KV?: KVNamespace;
  ASSETS?: { fetch: typeof fetch };
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  TRANSACTION_RECORDER?: TransactionRecorder;
}

export type LogProtocol = 'claude' | 'gemini';

export interface TokenUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  thoughtsTokens: number | null;
  cachedTokens: number | null;
  totalTokens: number | null;
}

export interface R2TransactionPayload {
  id: string;
  timestamp: string;
  date: string;
  hour: string;
  filename: string;
  protocol: LogProtocol;
  reqPath: string | null;
  method: string;
  status: number;
  durationMs: number | null;
  isStream: boolean;
  originalModel: string | null;
  targetModel: string | null;
  account: string | null;
  serverIndex: number | null;
  serverName: string | null;
  reqSize: number;
  resSize: number;
  tokenUsage?: TokenUsage | null;
  clientRequest: unknown;
  upstreamRequest: unknown;
  response: unknown;
}

export interface LogItem {
  id: string;
  date: string;
  hour: string;
  filename: string;
  path: string;
  reqPath: string | null;
  method: string;
  timestamp: string;
  status: number;
  isStream: boolean;
  duration: number | null;
  durationMs?: number | null;
  model: string | null;
  originalModel?: string | null;
  targetModel?: string | null;
  account: string | null;
  serverIndex: number | null;
  serverName?: string | null;
  protocol?: LogProtocol;
  r2Key?: string | null;
  reqSize: number;
  resSize?: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  thoughtsTokens?: number | null;
  cachedTokens?: number | null;
  totalTokens?: number | null;
}

export interface LogDetailRecord {
  id: string;
  timestamp: string;
  date: string;
  hour: string;
  filename: string;
  protocol: LogProtocol;
  reqPath: string | null;
  method: string;
  status: number;
  durationMs: number | null;
  isStream: boolean;
  originalModel: string | null;
  targetModel: string | null;
  account: string | null;
  serverIndex: number | null;
  serverName: string | null;
  reqSize: number;
  resSize: number;
  tokenUsage?: TokenUsage | null;
  clientRequest: unknown;
  upstreamRequest: unknown;
  response: unknown;
}

export type LogTreeStructure = Record<string, Record<string, number>>;

export interface SaveTransactionParams {
  transactionId?: string;
  protocol?: LogProtocol;
  originalModel?: string | null;
  targetModel?: string | null;
  serverName?: string | null;
  durationMs?: number | null;
  clientRequest?: unknown;
  clientRequestSerialized?: string | null;
  upstreamRequest?: unknown;
  upstreamRequestSerialized?: string | null;
  response?: unknown;
  responseSerialized?: string | null;
  tokenUsage?: TokenUsage | null;
  reqPath?: string | null;
  method?: string;
  status?: number;
  isStream?: boolean;
  account?: string | null;
  serverIndex?: number | null;
  timeZone?: string;
  retentionDays?: number;
}

export interface TransactionBaseContext {
  transactionId: string;
  startTime: number;
  enableTransactionLogs: boolean;
  protocol: LogProtocol;
  originalModel: string | null;
  targetModel: string | null;
  serverName: string | null;
  serverIndex: number;
  account: string | null;
  reqPath: string;
  method: string;
  status: number;
  clientRequest: unknown;
  clientRequestSerialized: string | null;
  upstreamRequest: unknown;
  upstreamRequestSerialized: string | null;
  timeZone: string;
  retentionDays: number;
}

export interface StreamRecordOptions {
  upstreamBody: ReadableStream<Uint8Array>;
  mode: 'direct' | 'claude-proxy';
  proxyModelName?: string;
}

export interface JsonRecordOptions {
  upstreamRes: Response;
  parsedResponse?: unknown;
  isStreamFlag?: boolean;
}

export interface TransactionRecorder {
  recordStreamResponse(
    c: Context<{ Bindings: Env }>,
    txCtx: TransactionBaseContext,
    options: StreamRecordOptions
  ): ReadableStream<Uint8Array>;

  recordJsonResponse(
    c: Context<{ Bindings: Env }>,
    txCtx: TransactionBaseContext,
    options: JsonRecordOptions
  ): void;
}

export interface ClaudeMessage {
  role: string;
  content: any;
}

export interface ClaudeTool {
  name: string;
  description?: string;
  input_schema?: Record<string, any>;
  [key: string]: any;
}

export interface ClaudeRequest {
  model?: string;
  system?: any;
  messages: ClaudeMessage[];
  tools?: ClaudeTool[] | any[];
  stream?: boolean;
  output_config?: { effort?: string; [key: string]: any };
  [key: string]: any;
}

export interface NormalizedErrorResponse {
  type: string;
  error: {
    type: string;
    message: string;
    [key: string]: any;
  };
}

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
  functionCall?: {
    id?: string;
    name: string;
    args: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export interface GeminiFunctionDeclaration {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface GeminiTool {
  functionDeclarations?: GeminiFunctionDeclaration[];
  googleSearch?: Record<string, unknown>;
  codeExecution?: Record<string, unknown>;
  urlContext?: Record<string, unknown>;
  googleMaps?: Record<string, unknown>;
}

export interface GeminiToolConfig {
  functionCallingConfig?: {
    mode?: 'AUTO' | 'ANY' | 'NONE' | 'VALIDATED';
    allowedFunctionNames?: string[];
  };
  includeServerSideToolInvocations?: boolean;
}

export type GeminiThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export interface GeminiThinkingConfig {
  includeThoughts?: boolean;
  thinkingLevel?: GeminiThinkingLevel;
  thinkingBudget?: number;
}

export interface GeminiGenerationConfig {
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  topK?: number;
  stopSequences?: string[];
  thinkingConfig?: GeminiThinkingConfig;
}

export interface GeminiGenerateContentRequest {
  contents: GeminiContent[];
  systemInstruction?: {
    parts: Array<{ text: string }>;
  };
  tools?: GeminiTool[];
  toolConfig?: GeminiToolConfig;
  generationConfig?: GeminiGenerationConfig;
}

export interface GeminiCandidate {
  content?: {
    role?: string;
    parts?: GeminiPart[];
  };
  finishReason?: string;
  safetyRatings?: unknown[];
  citationMetadata?: unknown;
  groundingMetadata?: {
    webSearchQueries?: string[];
    groundingChunks?: Array<{
      web?: {
        uri?: string;
        title?: string;
      };
    }>;
  };
}

export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
}

export interface GeminiGenerateContentResponse {
  candidates?: GeminiCandidate[];
  usageMetadata?: GeminiUsageMetadata;
  modelVersion?: string;
}

export interface GeminiCountTokensGenerateContentRequest {
  model: string;
  contents: GeminiContent[];
  systemInstruction?: GeminiGenerateContentRequest['systemInstruction'];
  tools?: GeminiTool[];
}

export interface GeminiCountTokensRequest {
  contents?: GeminiContent[];
  generateContentRequest?: GeminiCountTokensGenerateContentRequest;
}

export interface GeminiCountTokensResponse {
  totalTokens?: number;
}

export interface GeminiModelInfo {
  name: string;
  version?: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
  thinking?: boolean | Record<string, unknown>;
  supportedThinkingLevels?: string[];
}

export interface GeminiModelsListResponse {
  models?: GeminiModelInfo[];
  nextPageToken?: string;
}

export interface ClaudeContentBlockResult {
  type: 'text' | 'thinking' | 'redacted_thinking' | 'tool_use';
  text?: string;
  thinking?: string;
  signature?: string;
  data?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

export interface ClaudeMessageResponse {
  id: string;
  type: 'message';
  role: 'assistant';
  model: string;
  content: ClaudeContentBlockResult[];
  stop_reason: 'end_turn' | 'max_tokens' | 'tool_use' | string | null;
  stop_sequence: string | null;
  usage: {
    input_tokens: number;
    output_tokens: number;
  };
}
