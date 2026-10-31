export type EffortLevel = 'low' | 'medium' | 'high';
export type SchedulingStrategy = 'least-used' | 'round-robin' | 'weighted';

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
  type: 'direct';
  allowedModels?: string[];
  apiKeys?: string[];
}

export interface UpstreamServerStatus {
  index: number;
  url: string;
  name?: string;
  weight: number;
  enabled: boolean;
  type: 'direct';
  allowedModels?: string[];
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

export interface TimeSeriesPoint {
  time: string;
  total: number;
  success: number;
  error: number;
  avgDurationMs: number;
  models: Record<string, number>;
  modelDurations?: Record<string, number>;
  modelNodes?: Record<string, Record<string, ModelNodeMetrics>>;
}

export interface StatsResult {
  totalLogs: number;
  sampleSize: number;
  successCount: number;
  errorCount: number;
  avgDurationMs: number;
  timeSeries: TimeSeriesPoint[];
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
  customSystemInstruction: string;
  ephemeralUserMessages: string[];
  ephemeralSystemMessages: string[];
  ignoredTools: string[];
  upstreamTimeoutMs: number;
  countTokensModel: string;
  timeZone: string;
  enableTransactionLogs: boolean;
  logRetentionDays: number;
  playgroundModels?: string[];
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
  customSystemInstruction?: string;
  countTokensModel?: string;
  upstreamServers?: UpstreamServerConfig[];
  modelMappings?: ModelMappingsConfig;
  effortModelMappings?: EffortModelMappings;
  ignoredTools?: string[];
  ephemeralUserMessages?: string[];
  ephemeralSystemMessages?: string[];
  playgroundModels?: string[];
  discoverApps?: DiscoverAppConfig[];
  customWebApps?: CustomWebAppConfig[];
}

export interface WorkerVersionMetadata {
  id: string;
  tag?: string;
  timestamp: string;
}

export interface Env {
  GEMINI_BASE_URL?: string;
  ADMIN_SECRET_KEY?: string;
  EFFORT_LEVEL?: string;
  MODEL_MAPPINGS?: string;
  IGNORED_TOOLS?: string;
  CUSTOM_SYSTEM_INSTRUCTION?: string;
  STRIP_SYSTEM_FINGERPRINTS?: string;
  UPSTREAM_TIMEOUT_MS?: string;
  COUNT_TOKENS_MODEL?: string;
  TIME_ZONE?: string;
  ENABLE_TRANSACTION_LOGS?: string;
  LOG_RETENTION_DAYS?: string;
  DB?: D1Database;
  LOGS_DB?: D1Database;
  STORAGE_BUCKET?: R2Bucket;
  CONFIG_KV?: KVNamespace;
  ASSETS?: { fetch: typeof fetch };
  CF_VERSION_METADATA?: WorkerVersionMetadata;
}

export type LogProtocol = 'claude' | 'gemini';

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
  upstreamRequest?: unknown;
  response?: unknown;
  reqPath?: string | null;
  method?: string;
  status?: number;
  isStream?: boolean;
  account?: string | null;
  serverIndex?: number | null;
  timeZone?: string;
  retentionDays?: number;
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
