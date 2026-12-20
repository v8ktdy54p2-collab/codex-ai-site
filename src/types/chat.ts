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
