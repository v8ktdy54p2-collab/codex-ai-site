export type MessageRole = 'user' | 'assistant';

export type AttachmentKind = 'image' | 'video' | 'document';

export interface MessageAttachment {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  kind: AttachmentKind;
  thumbnailUrl?: string;
}

export interface PendingAttachment {
  id: string;
  file: File;
  name: string;
  size: number;
  mimeType: string;
  kind: AttachmentKind;
  previewUrl?: string;
}

export type GeneratedFileFormat =
  | 'docx'
  | 'pdf'
  | 'pdf_presentation'
  | 'txt'
  | 'rtf'
  | 'md'
  | 'pptx'
  | 'xlsx'
  | 'csv'
  | 'ods'
  | 'html'
  | 'json'
  | 'xml';

export interface GeneratedFileMetadata {
  id: string;
  filename: string;
  format: GeneratedFileFormat;
  mimeType: string;
  size: number;
  title: string;
  summary: string;
  version: number;
  downloadToken: string;
  pageCount: number;
  hasCharts: boolean;
  hasImages: boolean;
  createdAt?: number;
  parentFileId?: string;
}

export interface FileGenerationStatus {
  stage: 'planning' | 'building' | 'done';
  label: string;
  format: GeneratedFileFormat;
}

export interface GeneratedImageMetadata {
  id: string;
  filename: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  size: number;
  width: number;
  height: number;
  prompt: string;
  summary: string;
  model: string;
  downloadToken: string;
  isEdit: boolean;
  parentImageId?: string;
  createdAt?: number;
}

export interface ImageGenerationStatus {
  stage: 'generating' | 'editing' | 'done';
  label: string;
}

export interface MessageSource {
  title: string;
  url: string;
  domain: string;
}

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: number;
  error?: boolean;
  model?: string;
  attachments?: MessageAttachment[];
  sources?: MessageSource[];
  generatedFiles?: GeneratedFileMetadata[];
  fileStatus?: FileGenerationStatus;
  generatedImages?: GeneratedImageMetadata[];
  imageStatus?: ImageGenerationStatus;
}

export interface Conversation {
  id: string;
  title: string;
  model: string;
  messages: Message[];
  createdAt: number;
  updatedAt: number;
}

export interface ModelOption {
  id: string;
  name: string;
  description: string;
  supportsThinkingLevel: boolean;
}

export type ThinkingMode = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export type ChatFontSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export type MemoryCategory = 'profile' | 'preference' | 'project' | 'fact' | 'other';

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  createdAt: number;
  updatedAt: number;
}

export type VoiceName = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export interface ChatSettings {
  systemPrompt: string;
  thinkingLevel: ThinkingMode;
  interfaceTheme?: string;
  accentColor?: string;
  chatFontSize?: ChatFontSize;
  memoryEnabled?: boolean;
  voiceName?: VoiceName;
  voiceInputEnabled?: boolean;
  voiceOutputEnabled?: boolean;
  privacyAccepted?: boolean;
  cookieAccepted?: boolean;
  aiCharacter?: import('../constants/aiCharacter').AiCharacterConfig;
}

export type UserRole = 'user' | 'developer';

export interface AdminServerStatus {
  serverName: string;
  httpOnline: boolean;
  serviceEnabled: boolean;
  status: 'running' | 'paused';
  statusLabel: string;
  startedAt: number;
  uptimeSeconds: number;
  lastReloadAt: number | null;
  reloadCount: number;
  activeRequests: number;
  geminiReady: boolean;
  cooldownModelsCount: number;
  hostControlSupported: boolean;
  hostControlNote: string;
}

export interface AdminUsersAnalytics {
  onlineNow: number;
  activeTabsNow: number;
  onlineAuthenticated: number;
  onlineGuests: number;
  onlineMobile: number;
  onlineDesktop: number;
  activeLast5Min: number;
  activeToday: number;
  activeLast7Days: number;
  totalAllTime: number;
  totalRegistered: number;
  totalGuests: number;
  peakOnline: number;
  peakOnlineAt: number | null;
  firstTrackedAt: number;
  serverStartedAt: number;
  cloudRegisteredCount?: number;
  cloudOnlineRegistered?: number;
  cloudSynced?: boolean;
}

export interface ServerHealth {
  ok: boolean;
  geminiConfigured: boolean;
  servicePaused?: boolean;
  models: string[];
}

export type {
  AiCharacterConfig,
  AiCharacterProfileId,
  AiCharacterTraits,
} from '../constants/aiCharacter';

export type AgentDevicePlatform = 'macos' | 'windows' | 'linux' | 'ios' | 'android';

export interface AgentDeviceCapabilities {
  screenView: boolean;
  mouseKeyboard: boolean;
  appsControl: boolean;
  browserAutomation: boolean;
  fileSystem: boolean;
  projectRepair: boolean;
  shellAccess?: boolean;
  mobileShortcuts: boolean;
  mobileIntents: boolean;
  mediaUploadAfterPermission: boolean;
}

export interface AgentPublicDevice {
  id: string;
  name: string;
  platform: AgentDevicePlatform;
  kind: 'computer' | 'phone';
  capabilities: AgentDeviceCapabilities;
  permissionsGranted: string[];
  workspaceHint: string;
  osVersion: string;
  agentVersion: string;
  pairedAt: number;
  lastSeenAt: number;
  online: boolean;
  hasLiveFrame: boolean;
  liveFrameUpdatedAt: number | null;
  activeTaskId: string | null;
}

export interface AgentTaskStep {
  id: string;
  order: number;
  title: string;
  description: string;
  actionType: string;
  params: Record<string, unknown>;
  riskLevel: 'low' | 'medium' | 'high_confirm';
  requiresConfirmation: boolean;
  confirmationReason?: string;
  status:
    | 'pending'
    | 'awaiting_confirmation'
    | 'queued'
    | 'running'
    | 'completed'
    | 'failed'
    | 'skipped'
    | 'cancelled';
  resultSummary?: string;
  error?: string;
  startedAt?: number;
  finishedAt?: number;
}

export interface AgentTaskRecord {
  id: string;
  deviceId: string | null;
  deviceName: string;
  command: string;
  summary: string;
  status:
    | 'planning'
    | 'ready'
    | 'running'
    | 'paused'
    | 'awaiting_confirmation'
    | 'completed'
    | 'failed'
    | 'stopped';
  steps: AgentTaskStep[];
  currentStepIndex: number;
  emergencyStop: boolean;
  autonomousMode?: boolean;
  visionLoop?: boolean;
  maxSteps?: number;
  lastObservation?: string;
  report?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface AgentChatMessage {
  id: string;
  role: 'developer' | 'agent' | 'system';
  content: string;
  timestamp: number;
  taskId?: string;
}

export interface AgentAuditEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'warning' | 'error' | 'action';
  category: 'auth' | 'device' | 'task' | 'step' | 'confirm' | 'stop' | 'mobile';
  deviceId?: string;
  taskId?: string;
  message: string;
  details?: string;
}

export interface AgentPendingConfirmation {
  taskId: string;
  taskCommand: string;
  deviceName: string;
  step: AgentTaskStep;
}

export interface AgentSnapshot {
  devices: AgentPublicDevice[];
  tasks: AgentTaskRecord[];
  chat: AgentChatMessage[];
  auditLog: AgentAuditEntry[];
  pendingConfirmations: AgentPendingConfirmation[];
  serverTime: number;
  geminiConfigured?: boolean;
  groqConfigured?: boolean;
}

