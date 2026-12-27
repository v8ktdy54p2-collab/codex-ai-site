import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import type { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type AgentDevicePlatform = 'macos' | 'windows' | 'linux' | 'ios' | 'android';

export type AgentActionType =
  | 'desktop_screenshot'
  | 'desktop_move'
  | 'desktop_click'
  | 'desktop_drag'
  | 'desktop_scroll'
  | 'desktop_type'
  | 'desktop_hotkey'
  | 'desktop_open_app'
  | 'desktop_close_app'
  | 'desktop_shell'
  | 'browser_open'
  | 'browser_navigate'
  | 'browser_click'
  | 'browser_type'
  | 'browser_extract'
  | 'fs_mkdir'
  | 'fs_write'
  | 'fs_move'
  | 'fs_list'
  | 'fs_read'
  | 'fs_delete'
  | 'project_diagnose'
  | 'project_fix'
  | 'ios_shortcut'
  | 'ios_open_url'
  | 'ios_share_files'
  | 'android_intent'
  | 'android_open_url'
  | 'android_share_files'
  | 'manual_handoff'
  | 'wait'
  | 'report';

export type AgentRiskLevel = 'low' | 'medium' | 'high_confirm';

export type AgentStepStatus =
  | 'pending'
  | 'awaiting_confirmation'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export type AgentTaskStatus =
  | 'planning'
  | 'ready'
  | 'running'
  | 'paused'
  | 'awaiting_confirmation'
  | 'completed'
  | 'failed'
  | 'stopped';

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

export interface AgentDeviceRecord {
  id: string;
  name: string;
  platform: AgentDevicePlatform;
  kind: 'computer' | 'phone';
  tokenHash: string;
  capabilities: AgentDeviceCapabilities;
  permissionsGranted: string[];
  workspaceHint: string;
  osVersion: string;
  agentVersion: string;
  pairedAt: number;
  lastSeenAt: number;
  revoked: boolean;
  activeTaskId: string | null;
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
  actionType: AgentActionType;
  params: Record<string, unknown>;
  riskLevel: AgentRiskLevel;
  requiresConfirmation: boolean;
  confirmationReason?: string;
  status: AgentStepStatus;
  resultSummary?: string;
  error?: string;
  startedAt?: number;
  finishedAt?: number;
}

export interface AgentChatMessage {
  id: string;
  role: 'developer' | 'agent' | 'system';
  content: string;
  timestamp: number;
  taskId?: string;
}

export interface AgentTaskRecord {
  id: string;
  deviceId: string | null;
  deviceName: string;
  command: string;
  summary: string;
  status: AgentTaskStatus;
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

interface PairingCodeRecord {
  id: string;
  codeHash: string;
  displayHint: string;
  targetKind: 'computer' | 'phone';
  targetPlatformHint?: AgentDevicePlatform;
  label: string;
  createdAt: number;
  expiresAt: number;
  used: boolean;
}

interface PersistedAgentState {
  devices: AgentDeviceRecord[];
  tasks: AgentTaskRecord[];
  chat: AgentChatMessage[];
  auditLog: AgentAuditEntry[];
}

export interface LiveFrameRecord {
  mimeType: 'image/jpeg' | 'image/png';
  dataBase64: string;
  width?: number;
  height?: number;
  updatedAt: number;
}

const AGENT_DATA_DIR = path.resolve(__dirname, '..', '.data');
const AGENT_STATE_FILE = path.resolve(AGENT_DATA_DIR, 'codex-agent-state.json');
const ONLINE_WINDOW_MS = 25_000;
const PAIRING_TTL_MS = 10 * 60 * 1000;
const MAX_DEVICES = 20;
const MAX_TASKS = 40;
const MAX_CHAT = 120;
const MAX_AUDIT = 250;
const MAX_FRAME_BYTES = 1_500_000; // 1.5 MB decoded

const HIGH_RISK_ACTIONS = new Set<AgentActionType>(['fs_delete']);
const HARD_CONFIRM_TEXT_RE =
  /(?:captcha|капч|two[- ]?factor|2fa|двухфактор|оплат|покуп|купи|платёж|перевод\s+денег|банковск|карт[уы]\s+оплат|pay(?:ment)?|purchase|buy\s+now|checkout|credit\s*card)/i;
const HIGH_RISK_TEXT_RE =
  /(?:удал(?:ить|ение|яй)|очист(?:ить|и)|rm\s+-rf|delete|remove|format|оплат|покуп|купи|платёж|перевод|подписк|pay|purchase|buy|billing|checkout|отправ(?:ить|ь)\s+(?:сообщен|письм|email|sms|пост)|send\s+(?:message|email|sms)|опубликов|публикац|деплой|вылож|deploy|publish|release|push\s+--force|git\s+push|reset\s+--hard|password|парол|api[_\s-]?key|secret)/i;

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[0-9A-Za-z\-_]{16,}/g,
  /ghp_[0-9A-Za-z]{20,}/g,
  /gho_[0-9A-Za-z]{20,}/g,
  /xox[baprs]-[0-9A-Za-z\-]{16,}/g,
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /(?:password|passwd|pwd|secret|api_?key|token|пароль)\s*[:=]\s*["']?[^\s"',;}]{4,}/gi,
];

export function redactSecrets(input: string): string {
  if (!input) return '';
  let out = String(input);
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (match) => {
      const colonIdx = match.search(/[:=]/);
      if (colonIdx > 0 && /password|passwd|pwd|secret|api_?key|token|пароль/i.test(match.slice(0, colonIdx))) {
        return `${match.slice(0, colonIdx + 1)} [СКРЫТО]`;
      }
      if (/^bearer\s+/i.test(match)) {
        return 'Bearer [СКРЫТО]';
      }
      return '[СКРЫТО]';
    });
  }
  return out.slice(0, 4000);
}

function sanitizeParams(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, unknown> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 20);
  for (const [k, v] of entries) {
    if (!k || k.length > 64 || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof v === 'string') {
      result[k] = redactSecrets(v).slice(0, 1500);
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      result[k] = v;
    } else if (typeof v === 'boolean') {
      result[k] = v;
    } else if (Array.isArray(v)) {
      result[k] = v
        .slice(0, 16)
        .map((item) => (typeof item === 'string' ? redactSecrets(item).slice(0, 300) : item));
    }
  }
  return result;
}

function hashSecret(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
  } catch {
    return false;
  }
}

function safeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
}

function detectPlatformKind(platform: AgentDevicePlatform): 'computer' | 'phone' {
  return platform === 'ios' || platform === 'android' ? 'phone' : 'computer';
}

function defaultCapabilitiesForPlatform(
  platform: AgentDevicePlatform,
  overrides?: Partial<AgentDeviceCapabilities>,
): AgentDeviceCapabilities {
  if (platform === 'ios') {
    return {
      screenView: Boolean(overrides?.screenView ?? false),
      mouseKeyboard: false,
      appsControl: false,
      browserAutomation: false,
      fileSystem: false,
      projectRepair: false,
      mobileShortcuts: Boolean(overrides?.mobileShortcuts ?? false),
      mobileIntents: false,
      mediaUploadAfterPermission: Boolean(overrides?.mediaUploadAfterPermission ?? false),
    };
  }
  if (platform === 'android') {
    return {
      screenView: Boolean(overrides?.screenView ?? false),
      mouseKeyboard: false,
      appsControl: false,
      browserAutomation: false,
      fileSystem: false,
      projectRepair: false,
      mobileShortcuts: false,
      mobileIntents: Boolean(overrides?.mobileIntents ?? false),
      mediaUploadAfterPermission: Boolean(overrides?.mediaUploadAfterPermission ?? false),
    };
  }
  return {
    screenView: Boolean(overrides?.screenView ?? false),
    mouseKeyboard: Boolean(overrides?.mouseKeyboard ?? false),
    appsControl: Boolean(overrides?.appsControl ?? false),
    browserAutomation: Boolean(overrides?.browserAutomation ?? false),
    fileSystem: Boolean(overrides?.fileSystem ?? false),
    projectRepair: Boolean(overrides?.projectRepair ?? false),
    shellAccess: Boolean(overrides?.shellAccess ?? false),
    mobileShortcuts: false,
    mobileIntents: false,
    mediaUploadAfterPermission: false,
  };
}

function getRequiredMobilePermission(actionType: AgentActionType): { key: string; label: string } | null {
  switch (actionType) {
    case 'ios_share_files':
    case 'android_share_files':
      return { key: 'media_files', label: 'доступ к файлам и фотографиям' };
    case 'ios_shortcut':
      return { key: 'system_links', label: 'запуск Apple Команд (Shortcuts)' };
    case 'ios_open_url':
    case 'android_open_url':
      return { key: 'system_links', label: 'открытие системных ссылок' };
    case 'android_intent':
      return { key: 'system_links', label: 'вызов Android Intent' };
    case 'desktop_screenshot':
      return { key: 'screen_share', label: 'показ экрана' };
    default:
      return null;
  }
}

const VALID_ACTIONS = new Set<AgentActionType>([
  'desktop_screenshot',
  'desktop_move',
  'desktop_click',
  'desktop_drag',
  'desktop_scroll',
  'desktop_type',
  'desktop_hotkey',
  'desktop_open_app',
  'desktop_close_app',
  'desktop_shell',
  'browser_open',
  'browser_navigate',
  'browser_click',
  'browser_type',
  'browser_extract',
  'fs_mkdir',
  'fs_write',
  'fs_move',
  'fs_list',
  'fs_read',
  'fs_delete',
  'project_diagnose',
  'project_fix',
  'ios_shortcut',
  'ios_open_url',
  'ios_share_files',
  'android_intent',
  'android_open_url',
  'android_share_files',
  'manual_handoff',
  'wait',
  'report',
]);

function isHighRiskStep(actionType: AgentActionType, title: string, description: string, params: Record<string, unknown>): boolean {
  if (HIGH_RISK_ACTIONS.has(actionType)) return true;
  if (actionType === 'manual_handoff') return false;
  const combined = `${title} ${description} ${JSON.stringify(params)}`;
  return HIGH_RISK_TEXT_RE.test(combined);
}

class CodexAgentHub {
  private devices: AgentDeviceRecord[] = [];
  private tasks: AgentTaskRecord[] = [];
  private chat: AgentChatMessage[] = [];
  private auditLog: AgentAuditEntry[] = [];
  private pairingCodes = new Map<string, PairingCodeRecord>();
  private liveFrames = new Map<string, LiveFrameRecord>();
  private streamListeners = new Set<(event: string, data: unknown) => void>();
  private deviceWaiters = new Map<string, Set<() => void>>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private aiProvider: (() => GoogleGenAI | null) | null = null;
  private visionInFlight = new Set<string>();

  constructor() {
    this.loadState();
  }

  setAiProvider(provider: () => GoogleGenAI | null): void {
    this.aiProvider = provider;
  }

  private wakeDeviceWaiters(deviceId: string | null): void {
    if (!deviceId) return;
    const set = this.deviceWaiters.get(deviceId);
    if (!set || set.size === 0) return;
    const callbacks = Array.from(set);
    set.clear();
    this.deviceWaiters.delete(deviceId);
    for (const cb of callbacks) {
      try {
        cb();
      } catch {
        // ignore closed response listener
      }
    }
  }

  private wakeAllDeviceWaiters(): void {
    for (const deviceId of Array.from(this.deviceWaiters.keys())) {
      this.wakeDeviceWaiters(deviceId);
    }
  }

  waitForCommandForDevice(
    device: AgentDeviceRecord,
    maxWaitMs = 15_000,
    signal?: AbortSignal,
  ): Promise<{
    emergencyStop: boolean;
    command: {
      taskId: string;
      stepId: string;
      actionType: AgentActionType;
      title: string;
      description: string;
      params: Record<string, unknown>;
    } | null;
  }> {
    const immediate = this.pollNextCommandForDevice(device);
    if (immediate.command || immediate.emergencyStop || maxWaitMs <= 0 || signal?.aborted) {
      return Promise.resolve(immediate);
    }
    return new Promise((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = () => {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        const set = this.deviceWaiters.get(device.id);
        if (set) {
          set.delete(done);
          if (set.size === 0) this.deviceWaiters.delete(device.id);
        }
        signal?.removeEventListener('abort', done);
        if (signal?.aborted || device.revoked) {
          resolve({ emergencyStop: false, command: null });
          return;
        }
        resolve(this.pollNextCommandForDevice(device));
      };
      let set = this.deviceWaiters.get(device.id);
      if (!set) {
        set = new Set();
        this.deviceWaiters.set(device.id, set);
      }
      // Keep max 4 concurrent waiters per device to bound memory
      if (set.size >= 4) {
        resolve({ emergencyStop: false, command: null });
        return;
      }
      set.add(done);
      timer = setTimeout(done, Math.min(20_000, maxWaitMs));
      signal?.addEventListener('abort', done, { once: true });
    });
  }

  private loadState(): void {
    try {
      if (!AGENT_STATE_FILE.startsWith(AGENT_DATA_DIR + path.sep)) return;
      if (!fs.existsSync(AGENT_STATE_FILE)) return;
      const raw = fs.readFileSync(AGENT_STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedAgentState>;
      if (Array.isArray(parsed.devices)) {
        this.devices = parsed.devices.slice(-MAX_DEVICES).map((d) => ({
          ...d,
          activeTaskId: null,
        }));
      }
      if (Array.isArray(parsed.tasks)) {
        this.tasks = parsed.tasks.slice(-MAX_TASKS).map((t) =>
          t.status === 'running' || t.status === 'planning'
            ? { ...t, status: 'paused' as AgentTaskStatus }
            : t,
        );
      }
      if (Array.isArray(parsed.chat)) {
        this.chat = parsed.chat.slice(-MAX_CHAT);
      }
      if (Array.isArray(parsed.auditLog)) {
        this.auditLog = parsed.auditLog.slice(-MAX_AUDIT);
      }
    } catch {
      // start with clean state if corrupted
    }
  }

  private schedulePersist(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.persistNow();
    }, 1200);
  }

  private persistNow(): void {
    try {
      if (!AGENT_STATE_FILE.startsWith(AGENT_DATA_DIR + path.sep)) return;
      fs.mkdirSync(AGENT_DATA_DIR, { recursive: true, mode: 0o700 });
      const payload: PersistedAgentState = {
        devices: this.devices.slice(-MAX_DEVICES),
        tasks: this.tasks.slice(-MAX_TASKS),
        chat: this.chat.slice(-MAX_CHAT),
        auditLog: this.auditLog.slice(-MAX_AUDIT),
      };
      const tmp = path.resolve(AGENT_DATA_DIR, `codex-agent-state.${process.pid}.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, AGENT_STATE_FILE);
    } catch {
      // ignore background disk write errors
    }
  }

  subscribe(listener: (event: string, data: unknown) => void): () => void {
    this.streamListeners.add(listener);
    return () => {
      this.streamListeners.delete(listener);
    };
  }

  private emit(event: string, data: unknown): void {
    for (const listener of this.streamListeners) {
      try {
        listener(event, data);
      } catch {
        // ignore broken stream client
      }
    }
  }

  private addAudit(entry: Omit<AgentAuditEntry, 'id' | 'timestamp'>): void {
    const full: AgentAuditEntry = {
      id: safeId('aud'),
      timestamp: Date.now(),
      ...entry,
      message: redactSecrets(entry.message).slice(0, 400),
      ...(entry.details ? { details: redactSecrets(entry.details).slice(0, 1000) } : {}),
    };
    this.auditLog.unshift(full);
    if (this.auditLog.length > MAX_AUDIT) {
      this.auditLog = this.auditLog.slice(0, MAX_AUDIT);
    }
    this.schedulePersist();
    this.emit('audit', full);
  }

  private addChat(role: AgentChatMessage['role'], content: string, taskId?: string): AgentChatMessage {
    const msg: AgentChatMessage = {
      id: safeId('msg'),
      role,
      content: redactSecrets(content).slice(0, 3000),
      timestamp: Date.now(),
      ...(taskId ? { taskId } : {}),
    };
    this.chat.push(msg);
    if (this.chat.length > MAX_CHAT) {
      this.chat = this.chat.slice(-MAX_CHAT);
    }
    this.schedulePersist();
    this.emit('chat', msg);
    return msg;
  }

  toPublicDevice(d: AgentDeviceRecord): AgentPublicDevice {
    const frame = this.liveFrames.get(d.id);
    const now = Date.now();
    return {
      id: d.id,
      name: d.name,
      platform: d.platform,
      kind: d.kind,
      capabilities: d.capabilities,
      permissionsGranted: d.permissionsGranted,
      workspaceHint: d.workspaceHint,
      osVersion: d.osVersion,
      agentVersion: d.agentVersion,
      pairedAt: d.pairedAt,
      lastSeenAt: d.lastSeenAt,
      online: !d.revoked && now - d.lastSeenAt <= ONLINE_WINDOW_MS,
      hasLiveFrame: Boolean(frame && now - frame.updatedAt <= 60_000),
      liveFrameUpdatedAt: frame ? frame.updatedAt : null,
      activeTaskId: d.activeTaskId,
    };
  }

  getSnapshot() {
    const activeDevices = this.devices
      .filter((d) => !d.revoked && d.kind === 'computer')
      .map((d) => this.toPublicDevice(d));
    const pendingConfirmations = this.tasks.flatMap((t) =>
      t.status === 'awaiting_confirmation' || t.status === 'running'
        ? t.steps
            .filter((s) => s.status === 'awaiting_confirmation')
            .map((s) => ({
              taskId: t.id,
              taskCommand: t.command,
              deviceName: t.deviceName,
              step: s,
            }))
        : [],
    );
    return {
      devices: activeDevices,
      tasks: [...this.tasks].sort((a, b) => b.createdAt - a.createdAt),
      chat: this.chat.slice(-80),
      auditLog: this.auditLog.slice(0, 120),
      pendingConfirmations,
      serverTime: Date.now(),
      aiPlanner: 'gemini',
    };
  }

  getDeviceFrame(deviceId: string): LiveFrameRecord | null {
    const device = this.devices.find((d) => d.id === deviceId && !d.revoked);
    if (!device) return null;
    return this.liveFrames.get(deviceId) ?? null;
  }

  createPairingCode(params: {
    targetKind: 'computer' | 'phone';
    targetPlatformHint?: AgentDevicePlatform;
    label?: string;
  }): { code: string; expiresAt: number; targetKind: 'computer' | 'phone'; label: string } {
    const now = Date.now();
    for (const [id, rec] of this.pairingCodes.entries()) {
      if (rec.used || rec.expiresAt <= now) this.pairingCodes.delete(id);
    }
    if (this.pairingCodes.size >= 20) {
      const oldest = this.pairingCodes.keys().next().value;
      if (oldest) this.pairingCodes.delete(oldest);
    }

    // Cryptographically strong 8-character alphanumeric pairing code (ambiguous chars omitted)
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(10);
    let raw = '';
    for (let i = 0; i < 10; i++) {
      raw += alphabet[bytes[i] % alphabet.length];
    }
    const formatted = `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
    const normalized = raw.toUpperCase();
    const label = (params.label || (params.targetKind === 'phone' ? 'Телефон разработчика' : 'Компьютер разработчика'))
      .replace(/[\r\n\t\x00-\x1f]/g, '')
      .trim()
      .slice(0, 80);

    const record: PairingCodeRecord = {
      id: safeId('pair'),
      codeHash: hashSecret(normalized),
      displayHint: `${raw.slice(0, 2)}***-${raw.slice(8, 10)}`,
      targetKind: params.targetKind,
      targetPlatformHint: params.targetPlatformHint,
      label: label || 'Новое устройство',
      createdAt: now,
      expiresAt: now + PAIRING_TTL_MS,
      used: false,
    };
    this.pairingCodes.set(record.id, record);
    this.addAudit({
      level: 'info',
      category: 'device',
      message: `Создан одноразовый код подключения (${params.targetKind === 'phone' ? 'телефон' : 'компьютер'}): ${record.label}`,
      details: `Код ${record.displayHint}, срок действия 10 минут.`,
    });
    return {
      code: formatted,
      expiresAt: record.expiresAt,
      targetKind: params.targetKind,
      label: record.label,
    };
  }

  pairDeviceWithCode(params: {
    code: string;
    name: string;
    platform: AgentDevicePlatform;
    osVersion?: string;
    agentVersion?: string;
    workspaceHint?: string;
    capabilities?: Partial<AgentDeviceCapabilities>;
    permissionsGranted?: string[];
  }): { device: AgentPublicDevice; deviceToken: string } | { error: string; status: number } {
    const now = Date.now();
    if (detectPlatformKind(params.platform) === 'phone') {
      return { error: 'CODEX AGENT доступен только на компьютере (macOS, Windows, Linux).', status: 400 };
    }
    const normalized = String(params.code || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (normalized.length < 8 || normalized.length > 16) {
      return { error: 'Некорректный формат кода подключения.', status: 400 };
    }
    const inputHash = hashSecret(normalized);

    let matched: PairingCodeRecord | null = null;
    for (const rec of this.pairingCodes.values()) {
      if (rec.used || rec.expiresAt <= now) continue;
      if (timingSafeHexEqual(rec.codeHash, inputHash)) {
        matched = rec;
        break;
      }
    }
    if (!matched) {
      this.addAudit({
        level: 'warning',
        category: 'auth',
        message: 'Отклонена попытка подключения устройства с неверным или истёкшим кодом.',
      });
      return { error: 'Код подключения недействителен или срок его действия истёк.', status: 401 };
    }

    matched.used = true;
    this.pairingCodes.delete(matched.id);

    const activeCount = this.devices.filter((d) => !d.revoked).length;
    if (activeCount >= MAX_DEVICES) {
      return { error: 'Достигнут лимит подключённых устройств (20). Отзовите старое устройство.', status: 400 };
    }

    const deviceToken = `cdx_dev_${crypto.randomBytes(32).toString('base64url')}`;
    const safeName = (params.name || matched.label)
      .replace(/[\r\n\t\x00-\x1f]/g, '')
      .trim()
      .slice(0, 80) || matched.label;
    const perms = Array.isArray(params.permissionsGranted)
      ? params.permissionsGranted
          .filter((p): p is string => typeof p === 'string')
          .map((p) => p.slice(0, 48))
          .slice(0, 12)
      : [];

    const record: AgentDeviceRecord = {
      id: safeId('dev'),
      name: safeName,
      platform: params.platform,
      kind: detectPlatformKind(params.platform),
      tokenHash: hashSecret(deviceToken),
      capabilities: defaultCapabilitiesForPlatform(params.platform, params.capabilities),
      permissionsGranted: perms,
      workspaceHint: String(params.workspaceHint || '').replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 180),
      osVersion: String(params.osVersion || '').replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 64),
      agentVersion: String(params.agentVersion || '1.0.0').replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 32),
      pairedAt: now,
      lastSeenAt: now,
      revoked: false,
      activeTaskId: null,
    };

    this.devices.push(record);
    this.persistNow();
    const pub = this.toPublicDevice(record);
    this.addAudit({
      level: 'info',
      category: 'device',
      deviceId: record.id,
      message: `Подключено устройство: ${record.name} (${record.platform})`,
      details: `Разрешения: ${perms.length > 0 ? perms.join(', ') : 'базовые'}`,
    });
    this.emit('device', pub);
    return { device: pub, deviceToken };
  }

  authenticateDevice(rawToken: string | null): AgentDeviceRecord | null {
    if (!rawToken || rawToken.length < 24 || rawToken.length > 200) return null;
    const tokenHash = hashSecret(rawToken.trim());
    for (const d of this.devices) {
      if (d.revoked) continue;
      if (timingSafeHexEqual(d.tokenHash, tokenHash)) {
        return d;
      }
    }
    return null;
  }

  getActiveDeviceById(deviceId: string): AgentDeviceRecord | null {
    if (!deviceId) return null;
    return this.devices.find((d) => d.id === deviceId && !d.revoked) ?? null;
  }

  updateDeviceSettings(
    deviceId: string,
    patch: {
      name?: string;
      capabilities?: Partial<AgentDeviceCapabilities>;
      permissionsGranted?: string[];
      osVersion?: string;
      agentVersion?: string;
      workspaceHint?: string;
    },
  ): AgentPublicDevice | null {
    const dev = this.devices.find((d) => d.id === deviceId && !d.revoked);
    if (!dev) return null;

    if (typeof patch.name === 'string') {
      const safeName = patch.name
        .replace(/[\r\n\t\x00-\x1f]/g, '')
        .trim()
        .slice(0, 80);
      if (safeName) dev.name = safeName;
    }
    if (patch.capabilities && typeof patch.capabilities === 'object') {
      dev.capabilities = defaultCapabilitiesForPlatform(dev.platform, {
        ...dev.capabilities,
        ...patch.capabilities,
      });
    }
    if (Array.isArray(patch.permissionsGranted)) {
      dev.permissionsGranted = Array.from(
        new Set(
          patch.permissionsGranted
            .filter((p): p is string => typeof p === 'string')
            .map((p) => p.replace(/[\r\n\t\x00-\x1f]/g, '').trim().slice(0, 48))
            .filter(Boolean),
        ),
      ).slice(0, 12);
    }
    if (typeof patch.osVersion === 'string' && patch.osVersion.trim()) {
      dev.osVersion = patch.osVersion.replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 64);
    }
    if (typeof patch.agentVersion === 'string' && patch.agentVersion.trim()) {
      dev.agentVersion = patch.agentVersion.replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 32);
    }
    if (typeof patch.workspaceHint === 'string' && patch.workspaceHint.trim()) {
      dev.workspaceHint = patch.workspaceHint.replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 180);
    }

    this.persistNow();
    const pub = this.toPublicDevice(dev);
    this.addAudit({
      level: 'info',
      category: 'device',
      deviceId: dev.id,
      message: `Сохранены настройки устройства: ${dev.name}`,
      details: `Разрешения: ${dev.permissionsGranted.length > 0 ? dev.permissionsGranted.join(', ') : 'базовые'}`,
    });
    this.emit('device', pub);
    return pub;
  }

  revokeDevice(deviceId: string): boolean {
    const dev = this.devices.find((d) => d.id === deviceId && !d.revoked);
    if (!dev) return false;
    dev.revoked = true;
    dev.activeTaskId = null;
    this.liveFrames.delete(dev.id);
    for (const task of this.tasks) {
      if (task.deviceId === dev.id && (task.status === 'running' || task.status === 'awaiting_confirmation' || task.status === 'paused')) {
        task.status = 'stopped';
        task.emergencyStop = true;
        task.error = 'Устройство отключено разработчиком.';
        task.updatedAt = Date.now();
        this.emit('task', task);
      }
    }
    this.persistNow();
    this.wakeDeviceWaiters(dev.id);
    this.addAudit({
      level: 'warning',
      category: 'device',
      deviceId: dev.id,
      message: `Доступ устройства отозван: ${dev.name}`,
    });
    this.emit('device_revoked', { deviceId: dev.id });
    return true;
  }

  updateDeviceHeartbeat(
    device: AgentDeviceRecord,
    meta?: {
      capabilities?: Partial<AgentDeviceCapabilities>;
      permissionsGranted?: string[];
      workspaceHint?: string;
      osVersion?: string;
      agentVersion?: string;
    },
  ): void {
    const prevLastSeen = device.lastSeenAt;
    const prevCaps = JSON.stringify(device.capabilities);
    const prevPerms = JSON.stringify(device.permissionsGranted);
    const prevOs = device.osVersion;
    const prevWs = device.workspaceHint;
    const now = Date.now();
    const wasOnline = now - prevLastSeen <= ONLINE_WINDOW_MS;
    device.lastSeenAt = now;
    if (meta?.capabilities) {
      device.capabilities = defaultCapabilitiesForPlatform(device.platform, {
        ...device.capabilities,
        ...meta.capabilities,
      });
    }
    if (Array.isArray(meta?.permissionsGranted)) {
      device.permissionsGranted = Array.from(
        new Set(
          meta.permissionsGranted
            .filter((p): p is string => typeof p === 'string')
            .map((p) => p.replace(/[\r\n\t\x00-\x1f]/g, '').trim().slice(0, 48))
            .filter(Boolean),
        ),
      ).slice(0, 12);
    }
    if (typeof meta?.workspaceHint === 'string' && meta.workspaceHint.trim()) {
      device.workspaceHint = meta.workspaceHint.replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 180);
    }
    if (typeof meta?.osVersion === 'string' && meta.osVersion.trim()) {
      device.osVersion = meta.osVersion.replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 64);
    }
    if (typeof meta?.agentVersion === 'string' && meta.agentVersion.trim()) {
      device.agentVersion = meta.agentVersion.replace(/[\r\n\t\x00-\x1f]/g, '').slice(0, 32);
    }
    const metaChanged =
      prevCaps !== JSON.stringify(device.capabilities) ||
      prevPerms !== JSON.stringify(device.permissionsGranted) ||
      prevOs !== device.osVersion ||
      prevWs !== device.workspaceHint;
    if (metaChanged) {
      this.schedulePersist();
    }
    const changed = !wasOnline || metaChanged || now - prevLastSeen >= 15_000;
    if (changed) {
      this.emit('device', this.toPublicDevice(device));
    }
  }

  storeLiveFrame(
    device: AgentDeviceRecord,
    frame: { mimeType?: unknown; dataBase64?: unknown; width?: unknown; height?: unknown },
  ): { ok: true } | { ok: false; error: string } {
    if (typeof frame.dataBase64 !== 'string' || !frame.dataBase64.trim()) {
      return { ok: false, error: 'Пустой кадр экрана.' };
    }
    const cleanB64 = frame.dataBase64.replace(/^data:image\/(?:jpeg|png);base64,/i, '').trim();
    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.length < 32 || buf.length > MAX_FRAME_BYTES) {
      return { ok: false, error: 'Размер кадра превышает допустимый лимит (1.5 МБ).' };
    }
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (!isJpeg && !isPng) {
      return { ok: false, error: 'Допускаются только изображения JPEG или PNG.' };
    }
    const stored: LiveFrameRecord = {
      mimeType: isJpeg ? 'image/jpeg' : 'image/png',
      dataBase64: buf.toString('base64'),
      width: typeof frame.width === 'number' && Number.isFinite(frame.width) ? Math.min(8192, Math.max(1, Math.round(frame.width))) : undefined,
      height: typeof frame.height === 'number' && Number.isFinite(frame.height) ? Math.min(8192, Math.max(1, Math.round(frame.height))) : undefined,
      updatedAt: Date.now(),
    };
    this.liveFrames.set(device.id, stored);
    device.lastSeenAt = stored.updatedAt;
    this.emit('frame', {
      deviceId: device.id,
      mimeType: stored.mimeType,
      updatedAt: stored.updatedAt,
      width: stored.width,
      height: stored.height,
    });
    return { ok: true };
  }

  async planAndCreateTask(params: {
    ai: GoogleGenAI | null;
    command: string;
    deviceId: string | null;
    autoStart?: boolean;
    autonomousMode?: boolean;
  }): Promise<AgentTaskRecord> {
    const cleanCommand = redactSecrets(params.command).trim().slice(0, 2000);
    const device = params.deviceId
      ? this.devices.find((d) => d.id === params.deviceId && !d.revoked) || null
      : null;
    const pubDevice = device ? this.toPublicDevice(device) : null;
    const autonomousMode = Boolean(params.autonomousMode);
    const canRunVisionLoop = Boolean(
      device &&
      device.kind === 'computer' &&
      device.capabilities.screenView &&
      device.capabilities.mouseKeyboard &&
      params.ai,
    );

    this.addChat('developer', cleanCommand);

    const taskId = safeId('tsk');
    const now = Date.now();
    const task: AgentTaskRecord = {
      id: taskId,
      deviceId: device?.id ?? null,
      deviceName: device ? device.name : 'Устройство не выбрано',
      command: cleanCommand,
      summary: canRunVisionLoop
        ? 'Запуск автономного визуального агента: смотрю экран и выбираю первое действие...'
        : 'Анализ задачи и составление плана действий...',
      status: canRunVisionLoop ? 'ready' : 'planning',
      steps: [],
      currentStepIndex: 0,
      emergencyStop: false,
      autonomousMode,
      visionLoop: canRunVisionLoop,
      maxSteps: 20,
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.push(task);
    if (this.tasks.length > MAX_TASKS) {
      this.tasks = this.tasks.slice(-MAX_TASKS);
    }
    this.schedulePersist();
    this.emit('task', task);

    // If a real desktop companion with screenView + mouseKeyboard is connected, start real Vision Computer Use loop!
    if (canRunVisionLoop && device) {
      const cachedFrame = this.liveFrames.get(device.id);
      const hasFreshFrame = Boolean(cachedFrame && Date.now() - cachedFrame.updatedAt < 3500);
      task.maxSteps = 30;
      task.steps = hasFreshFrame
        ? []
        : [
            {
              id: safeId('stp'),
              order: 1,
              title: 'Сделать снимок экрана',
              description: 'Посмотреть текущее состояние рабочего стола перед первым действием.',
              actionType: 'desktop_screenshot',
              params: {},
              riskLevel: 'low',
              requiresConfirmation: false,
              status: 'pending',
            },
          ];
      task.status = 'ready';
      task.updatedAt = Date.now();
      this.addAudit({
        level: 'info',
        category: 'task',
        taskId: task.id,
        deviceId: device.id,
        message: `Запущен быстрый автономный визуальный цикл (${autonomousMode ? 'без подтверждений' : 'с подтверждением'}${hasFreshFrame ? ', свежий кадр уже есть' : ''}): ${cleanCommand.slice(0, 120)}`,
      });
      if (params.autoStart && pubDevice?.online) {
        this.startOrResumeTask(task.id);
      } else {
        this.addChat('agent', 'Визуальный агент готов. Нажмите «Запустить», чтобы он сам посмотрел экран и выполнил задачу.', task.id);
        this.schedulePersist();
        this.emit('task', task);
      }
      return task;
    }

    let plannedSummary = '';
    let plannedSteps: Array<{
      title: string;
      description: string;
      actionType: AgentActionType;
      params: Record<string, unknown>;
      riskLevel: AgentRiskLevel;
      confirmationReason?: string;
    }> = [];

    if (params.ai) {
      try {
        const systemInstruction = [
          'Ты — планировщик действий CODEX AGENT для разработчика Codex AI.',
          'Твоя задача — разбить команду разработчика на конкретные, безопасные, проверяемые шаги.',
          'Правила безопасности:',
          '1. НИКОГДА не планируй обход CAPTCHA, авторизации, двухфакторной защиты или ограничений ОС. Если нужен вход/CAPTCHA — добавь шаг manual_handoff.',
          '2. Помечай riskLevel = "high_confirm" для удаления файлов/данных, оплаты, покупок, отправки сообщений/писем, публикации/деплоя, изменения продакшн-настроек.',
          '3. Не включай пароли, ключи или токены в параметры.',
          '4. Агент работает только на компьютерах (macOS, Windows, Linux). Не планируй мобильные действия iOS/Android.',
          '5. Используй desktop_screenshot, desktop_move, desktop_click, desktop_drag, desktop_scroll, desktop_type, desktop_hotkey, desktop_open_app, desktop_close_app, desktop_shell, browser_open, browser_navigate, browser_click, browser_type, browser_extract, fs_mkdir, fs_write, fs_move, fs_list, fs_read, fs_delete, project_diagnose, project_fix, wait, manual_handoff, report.',
          '6. Последним шагом всегда добавляй report (проверка результата и краткий отчёт).',
          '7. Отвечай строго по JSON-схеме на русском языке.',
        ].join('\n');

        const deviceContext = pubDevice
          ? `Устройство: ${pubDevice.name}, платформа: ${pubDevice.platform}, тип: ${pubDevice.kind}, онлайн: ${pubDevice.online ? 'да' : 'нет'}, возможности: ${JSON.stringify(pubDevice.capabilities)}`
          : 'Устройство пока не подключено. Составь реальный план шагов, который можно выполнить после подключения устройства.';

        const interaction = await params.ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: systemInstruction,
          input: `${deviceContext}\n\nЗадача разработчика: ${cleanCommand}`,
          generation_config: { thinking_level: 'minimal' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                summary: { type: 'string', description: 'Краткий план задачи на русском (1-2 предложения).' },
                steps: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      description: { type: 'string' },
                      actionType: {
                        type: 'string',
                        enum: Array.from(VALID_ACTIONS),
                      },
                      paramsJson: {
                        type: 'string',
                        description: 'JSON-строка с параметрами шага (например {"url":"https://dashboard.render.com"} или {"path":"folder/name"}).',
                      },
                      riskLevel: {
                        type: 'string',
                        enum: ['low', 'medium', 'high_confirm'],
                      },
                      confirmationReason: { type: 'string' },
                    },
                    required: ['title', 'description', 'actionType', 'riskLevel'],
                  },
                },
              },
              required: ['summary', 'steps'],
            },
          },
        });

        const rawJson = interaction.output_text?.trim() || '{}';
        const parsed = JSON.parse(rawJson) as {
          summary?: unknown;
          steps?: Array<{
            title?: unknown;
            description?: unknown;
            actionType?: unknown;
            paramsJson?: unknown;
            riskLevel?: unknown;
            confirmationReason?: unknown;
          }>;
        };

        if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
          plannedSummary = redactSecrets(parsed.summary.trim()).slice(0, 500);
        }
        if (Array.isArray(parsed.steps)) {
          for (const st of parsed.steps.slice(0, 12)) {
            const actionType =
              typeof st.actionType === 'string' && VALID_ACTIONS.has(st.actionType as AgentActionType)
                ? (st.actionType as AgentActionType)
                : 'manual_handoff';
            let parsedParams: Record<string, unknown> = {};
            if (typeof st.paramsJson === 'string' && st.paramsJson.trim()) {
              try {
                parsedParams = sanitizeParams(JSON.parse(st.paramsJson));
              } catch {
                parsedParams = {};
              }
            }
            const title = redactSecrets(String(st.title || 'Шаг задачи')).slice(0, 120);
            const description = redactSecrets(String(st.description || title)).slice(0, 400);
            const rawRisk =
              st.riskLevel === 'high_confirm' || st.riskLevel === 'medium' || st.riskLevel === 'low'
                ? st.riskLevel
                : 'low';
            const highRisk = rawRisk === 'high_confirm' || isHighRiskStep(actionType, title, description, parsedParams);
            plannedSteps.push({
              title,
              description,
              actionType,
              params: parsedParams,
              riskLevel: highRisk ? 'high_confirm' : rawRisk,
              confirmationReason:
                typeof st.confirmationReason === 'string' && st.confirmationReason.trim()
                  ? redactSecrets(st.confirmationReason.trim()).slice(0, 240)
                  : highRisk
                    ? 'Действие может изменить данные, опубликовать обновление или отправить информацию.'
                    : undefined,
            });
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Ошибка планировщика Gemini';
        task.error = `Не удалось построить план через ИИ: ${redactSecrets(msg).slice(0, 240)}`;
        task.status = 'failed';
        task.updatedAt = Date.now();
        this.addAudit({
          level: 'error',
          category: 'task',
          taskId: task.id,
          deviceId: task.deviceId ?? undefined,
          message: task.error,
        });
        this.addChat('agent', task.error, task.id);
        this.schedulePersist();
        this.emit('task', task);
        return task;
      }
    } else {
      task.error = 'Ключ GEMINI_API_KEY не настроен на сервере.';
      task.status = 'failed';
      task.updatedAt = Date.now();
      this.addChat('agent', task.error, task.id);
      this.schedulePersist();
      this.emit('task', task);
      return task;
    }

    if (plannedSteps.length === 0) {
      plannedSteps = [
        {
          title: 'Передать задачу разработчику',
          description: 'Не удалось разбить задачу на автоматические шаги; требуется уточнение.',
          actionType: 'manual_handoff',
          params: {},
          riskLevel: 'low',
        },
        {
          title: 'Итоговый отчёт',
          description: 'Сообщить разработчику о статусе задачи.',
          actionType: 'report',
          params: {},
          riskLevel: 'low',
        },
      ];
    }

    task.summary = plannedSummary || `План из ${plannedSteps.length} шагов подготовлен.`;
    task.steps = plannedSteps.map((s, idx) => {
      const hardConfirm = HARD_CONFIRM_TEXT_RE.test(`${s.title} ${s.description}`);
      const needsConfirm = autonomousMode
        ? hardConfirm
        : s.riskLevel === 'high_confirm';
      return {
        id: safeId('stp'),
        order: idx + 1,
        title: s.title,
        description: s.description,
        actionType: s.actionType,
        params: s.params,
        riskLevel: s.riskLevel,
        requiresConfirmation: needsConfirm,
        confirmationReason: needsConfirm ? s.confirmationReason : undefined,
        status: 'pending',
      };
    });
    task.status = 'ready';
    task.updatedAt = Date.now();

    this.addAudit({
      level: 'info',
      category: 'task',
      taskId: task.id,
      deviceId: task.deviceId ?? undefined,
      message: `Создан план (${task.steps.length} шагов): ${cleanCommand.slice(0, 120)}`,
    });

    if (params.autoStart && pubDevice?.online) {
      this.startOrResumeTask(task.id);
    } else {
      const note = !pubDevice
        ? '\n\nЧтобы выполнить шаги на реальном устройстве, подключите компьютер или телефон во вкладке «Устройства».'
        : !pubDevice.online
          ? `\n\nУстройство «${pubDevice.name}» сейчас не в сети. Запустите локального агента и нажмите «Запустить».`
          : '\n\nНажмите «Запустить», чтобы начать выполнение на устройстве.';
      this.addChat('agent', `${task.summary}${note}`, task.id);
      this.schedulePersist();
      this.emit('task', task);
    }
    return task;
  }

  private advanceTaskState(task: AgentTaskRecord): void {
    if (task.emergencyStop || task.status === 'stopped' || task.status === 'paused') return;

    const nextIdx = task.steps.findIndex((s) =>
      s.status === 'pending' || s.status === 'awaiting_confirmation' || s.status === 'queued' || s.status === 'running',
    );
    if (nextIdx === -1) {
      if (task.visionLoop && !task.emergencyStop) {
        const dev = this.devices.find((d) => d.id === task.deviceId && !d.revoked);
        if (dev) {
          const pub = this.toPublicDevice(dev);
          if (pub.online) {
            task.status = 'running';
            task.updatedAt = Date.now();
            this.emit('task', task);
            void this.runNextVisionStep(task, dev);
            return;
          }
          task.status = 'paused';
          task.updatedAt = Date.now();
          this.addChat(
            'system',
            `Устройство «${dev.name}» отключилось от сети. Запустите помощник на ПК и нажмите «Запуск», чтобы продолжить.`,
            task.id,
          );
          this.schedulePersist();
          this.emit('task', task);
          return;
        }
      }
      const anyFailed = task.steps.some((s) => s.status === 'failed');
      task.status = anyFailed ? 'failed' : 'completed';
      task.completedAt = Date.now();
      task.updatedAt = task.completedAt;
      const dev = this.devices.find((d) => d.id === task.deviceId);
      if (dev && dev.activeTaskId === task.id) dev.activeTaskId = null;
      const completedCount = task.steps.filter((s) => s.status === 'completed').length;
      const failedCount = task.steps.filter((s) => s.status === 'failed').length;
      task.report = `Выполнено шагов: ${completedCount} из ${task.steps.length}${failedCount > 0 ? ` (ошибок: ${failedCount})` : ''}.`;
      this.addChat('agent', `Задача завершена. ${task.report}`, task.id);
      this.addAudit({
        level: anyFailed ? 'warning' : 'info',
        category: 'task',
        taskId: task.id,
        deviceId: task.deviceId ?? undefined,
        message: `Задача завершена: ${task.report}`,
      });
      this.schedulePersist();
      this.emit('task', task);
      return;
    }

    task.currentStepIndex = nextIdx;
    const step = task.steps[nextIdx];

    if (step.actionType === 'report' && step.status === 'pending') {
      step.status = 'completed';
      step.startedAt = Date.now();
      step.finishedAt = step.startedAt;
      step.resultSummary = 'Итоговый отчёт сформирован.';
      this.advanceTaskState(task);
      return;
    }

    const dev = this.devices.find((d) => d.id === task.deviceId && !d.revoked);
    if (dev && dev.kind === 'phone' && step.status === 'pending' && step.actionType !== 'manual_handoff') {
      const reqPerm = getRequiredMobilePermission(step.actionType);
      const hasPerm = reqPerm ? dev.permissionsGranted.includes(reqPerm.key) : true;
      if (reqPerm && !hasPerm) {
        step.requiresConfirmation = true;
        step.confirmationReason = `На телефоне «${dev.name}» не выдано разрешение: ${reqPerm.label}. Выдайте его на устройстве или подтвердите разовое выполнение.`;
        step.status = 'awaiting_confirmation';
        task.status = 'awaiting_confirmation';
        task.updatedAt = Date.now();
        this.addAudit({
          level: 'warning',
          category: 'confirm',
          taskId: task.id,
          deviceId: dev.id,
          message: `Запрошено разрешение телефона (${reqPerm.label}): ${step.title}`,
          details: step.confirmationReason,
        });
        this.addChat('system', step.confirmationReason, task.id);
        this.schedulePersist();
        this.emit('task', task);
        return;
      }
      // On phones, any action opening external apps/links/files still asks explicit confirmation before firing
      step.requiresConfirmation = true;
      step.confirmationReason =
        step.confirmationReason ||
        `Подтвердите действие на телефоне «${dev.name}» (${step.title}).`;
    }

    if (step.requiresConfirmation && step.status === 'pending') {
      step.status = 'awaiting_confirmation';
      task.status = 'awaiting_confirmation';
      task.updatedAt = Date.now();
      this.addAudit({
        level: 'warning',
        category: 'confirm',
        taskId: task.id,
        deviceId: task.deviceId ?? undefined,
        message: `Требуется подтверждение разработчика: ${step.title}`,
        details: step.confirmationReason,
      });
      this.addChat('system', `Ожидание подтверждения для шага «${step.title}»: ${step.confirmationReason || 'потенциально опасное действие'}.`, task.id);
      this.schedulePersist();
      this.emit('task', task);
      return;
    }

    if (step.status === 'awaiting_confirmation') {
      task.status = 'awaiting_confirmation';
      task.updatedAt = Date.now();
      this.emit('task', task);
      return;
    }

    if (step.status === 'pending') {
      step.status = 'queued';
      task.status = 'running';
      task.updatedAt = Date.now();
      this.schedulePersist();
      this.emit('task', task);
      this.wakeDeviceWaiters(task.deviceId);
    }
  }

  startOrResumeTask(taskId: string, deviceId?: string | null): AgentTaskRecord | { error: string; status: number } {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return { error: 'Задача не найдена.', status: 404 };
    if (task.emergencyStop || task.status === 'stopped') {
      return { error: 'Задача была остановлена. Создайте новую задачу для повторного запуска.', status: 409 };
    }
    if (deviceId) {
      const dev = this.devices.find((d) => d.id === deviceId && !d.revoked);
      if (!dev) return { error: 'Выбранное устройство не найдено.', status: 404 };
      task.deviceId = dev.id;
      task.deviceName = dev.name;
    }
    if (!task.deviceId) {
      return { error: 'Сначала выберите подключённое устройство.', status: 400 };
    }
    const dev = this.devices.find((d) => d.id === task.deviceId && !d.revoked);
    if (!dev) return { error: 'Устройство отключено.', status: 400 };
    const pub = this.toPublicDevice(dev);
    if (!pub.online) {
      return { error: `Устройство «${dev.name}» не в сети. Запустите локального агента на устройстве.`, status: 409 };
    }

    dev.activeTaskId = task.id;
    task.status = 'running';
    task.updatedAt = Date.now();
    this.addAudit({
      level: 'action',
      category: 'task',
      taskId: task.id,
      deviceId: dev.id,
      message: `Запуск выполнения задачи на «${dev.name}»`,
    });
    this.advanceTaskState(task);
    this.emit('device', this.toPublicDevice(dev));
    return task;
  }

  pauseTask(taskId: string): AgentTaskRecord | null {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;
    if (task.status === 'running' || task.status === 'awaiting_confirmation') {
      task.status = 'paused';
      task.updatedAt = Date.now();
      this.addAudit({
        level: 'info',
        category: 'task',
        taskId: task.id,
        deviceId: task.deviceId ?? undefined,
        message: `Задача поставлена на паузу: ${task.command.slice(0, 80)}`,
      });
      this.schedulePersist();
      this.emit('task', task);
    }
    return task;
  }

  stopTask(taskId: string): AgentTaskRecord | null {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;
    task.emergencyStop = true;
    task.status = 'stopped';
    task.updatedAt = Date.now();
    for (const s of task.steps) {
      if (s.status === 'pending' || s.status === 'queued' || s.status === 'awaiting_confirmation' || s.status === 'running') {
        s.status = 'cancelled';
        s.finishedAt = task.updatedAt;
      }
    }
    const dev = this.devices.find((d) => d.id === task.deviceId);
    if (dev && dev.activeTaskId === task.id) dev.activeTaskId = null;
    this.addAudit({
      level: 'warning',
      category: 'stop',
      taskId: task.id,
      deviceId: task.deviceId ?? undefined,
      message: `Задача остановлена разработчиком: ${task.command.slice(0, 80)}`,
    });
    this.addChat('system', `Задача «${task.command.slice(0, 60)}» немедленно остановлена.`, task.id);
    this.schedulePersist();
    this.emit('task', task);
    this.wakeDeviceWaiters(task.deviceId);
    return task;
  }

  emergencyStopAll(): number {
    let count = 0;
    for (const t of this.tasks) {
      if (t.status === 'running' || t.status === 'paused' || t.status === 'awaiting_confirmation' || t.status === 'planning' || t.status === 'ready') {
        this.stopTask(t.id);
        count += 1;
      }
    }
    for (const d of this.devices) {
      d.activeTaskId = null;
    }
    this.addAudit({
      level: 'warning',
      category: 'stop',
      message: `Нажата аварийная остановка (остановлено задач: ${count}).`,
    });
    this.emit('emergency_stop', { count, timestamp: Date.now() });
    this.wakeAllDeviceWaiters();
    return count;
  }

  confirmStep(taskId: string, stepId: string, approved: boolean): AgentTaskRecord | { error: string; status: number } {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return { error: 'Задача не найдена.', status: 404 };
    const step = task.steps.find((s) => s.id === stepId);
    if (!step) return { error: 'Шаг не найден.', status: 404 };
    if (step.status !== 'awaiting_confirmation') {
      return { error: 'Этот шаг сейчас не ожидает подтверждения.', status: 409 };
    }

    if (approved) {
      step.requiresConfirmation = false;
      step.status = 'queued';
      task.status = 'running';
      task.updatedAt = Date.now();
      this.addAudit({
        level: 'action',
        category: 'confirm',
        taskId: task.id,
        deviceId: task.deviceId ?? undefined,
        message: `Подтверждён шаг: ${step.title}`,
      });
      this.addChat('system', `Разработчик подтвердил выполнение шага «${step.title}».`, task.id);
      this.wakeDeviceWaiters(task.deviceId);
    } else {
      step.status = 'skipped';
      step.finishedAt = Date.now();
      step.resultSummary = 'Отклонено разработчиком.';
      this.addAudit({
        level: 'info',
        category: 'confirm',
        taskId: task.id,
        deviceId: task.deviceId ?? undefined,
        message: `Отклонён шаг: ${step.title}`,
      });
      this.addChat('system', `Шаг «${step.title}» отклонён разработчиком и пропущен.`, task.id);
      this.advanceTaskState(task);
    }
    this.schedulePersist();
    this.emit('task', task);
    return task;
  }

  pollNextCommandForDevice(device: AgentDeviceRecord): {
    emergencyStop: boolean;
    command: {
      taskId: string;
      stepId: string;
      actionType: AgentActionType;
      title: string;
      description: string;
      params: Record<string, unknown>;
    } | null;
  } {
    const task = this.tasks.find(
      (t) => t.deviceId === device.id && t.status === 'running' && !t.emergencyStop,
    );
    if (!task) {
      return { emergencyStop: false, command: null };
    }
    const step = task.steps.find((s) => s.status === 'queued');
    if (!step) {
      return { emergencyStop: task.emergencyStop, command: null };
    }
    step.status = 'running';
    step.startedAt = Date.now();
    task.updatedAt = step.startedAt;
    this.addAudit({
      level: 'action',
      category: 'step',
      taskId: task.id,
      deviceId: device.id,
      message: `Выполняется шаг (${step.actionType}): ${step.title}`,
    });
    this.schedulePersist();
    this.emit('task', task);
    return {
      emergencyStop: false,
      command: {
        taskId: task.id,
        stepId: step.id,
        actionType: step.actionType,
        title: step.title,
        description: step.description,
        params: step.params,
      },
    };
  }

  recordCommandResult(
    device: AgentDeviceRecord,
    payload: {
      taskId: string;
      stepId: string;
      ok: boolean;
      summary?: string;
      error?: string;
    },
  ): {
    ok: boolean;
    taskStatus?: AgentTaskStatus;
    error?: string;
    nextCommand?: {
      taskId: string;
      stepId: string;
      actionType: AgentActionType;
      title: string;
      description: string;
      params: Record<string, unknown>;
    } | null;
  } {
    const task = this.tasks.find((t) => t.id === payload.taskId && t.deviceId === device.id);
    if (!task) return { ok: false, error: 'Задача не найдена для этого устройства.' };
    const step = task.steps.find((s) => s.id === payload.stepId);
    if (!step) return { ok: false, error: 'Шаг не найден.' };
    if (task.emergencyStop || task.status === 'stopped') {
      return { ok: true, taskStatus: task.status, nextCommand: null };
    }

    step.finishedAt = Date.now();
    if (payload.ok) {
      step.status = 'completed';
      step.resultSummary = redactSecrets(payload.summary || 'Выполнено успешно.').slice(0, 1200);
      this.addAudit({
        level: 'info',
        category: 'step',
        taskId: task.id,
        deviceId: device.id,
        message: `Шаг выполнен: ${step.title}`,
        details: step.resultSummary,
      });
    } else {
      step.status = 'failed';
      step.error = redactSecrets(payload.error || 'Не удалось выполнить шаг на устройстве.').slice(0, 1200);
      this.addAudit({
        level: 'error',
        category: 'step',
        taskId: task.id,
        deviceId: device.id,
        message: `Ошибка на шаге «${step.title}»`,
        details: step.error,
      });
      // If a batched step failed, immediately cancel remaining queued micro-batch steps so Vision re-evaluates fresh screen
      if (task.visionLoop) {
        for (const s of task.steps) {
          if (s.status === 'queued' || s.status === 'pending') {
            s.status = 'skipped';
            s.finishedAt = Date.now();
            s.resultSummary = 'Пропущено из-за ошибки предыдущего шага в серии.';
          }
        }
      }
      if (step.actionType === 'manual_handoff') {
        task.status = 'paused';
        task.updatedAt = Date.now();
        this.addChat('system', `Требуется ваше действие на устройстве: ${step.title}.`, task.id);
        this.schedulePersist();
        this.emit('task', task);
        return { ok: true, taskStatus: task.status, nextCommand: null };
      }
    }

    this.advanceTaskState(task);
    this.schedulePersist();
    this.emit('task', task);
    const nextPoll =
      task.status === 'running' && !task.emergencyStop
        ? this.pollNextCommandForDevice(device)
        : { command: null };
    return { ok: true, taskStatus: task.status, nextCommand: nextPoll.command };
  }

  private async runNextVisionStep(task: AgentTaskRecord, device: AgentDeviceRecord): Promise<void> {
    if (this.visionInFlight.has(task.id)) return;
    if (task.emergencyStop || task.status !== 'running' || device.revoked) return;
    const ai = this.aiProvider?.() ?? null;
    if (!ai) {
      task.status = 'failed';
      task.error = 'Ключ GEMINI_API_KEY не настроен на сервере.';
      task.updatedAt = Date.now();
      this.emit('task', task);
      return;
    }

    const maxSteps = Math.max(4, Math.min(30, task.maxSteps || 20));
    if (task.steps.length >= maxSteps) {
      task.status = 'completed';
      task.completedAt = Date.now();
      task.updatedAt = task.completedAt;
      task.report = `Выполнен максимум автономных шагов (${maxSteps}). Проверьте результат на экране.`;
      if (device.activeTaskId === task.id) device.activeTaskId = null;
      this.addChat('agent', task.report, task.id);
      this.schedulePersist();
      this.emit('task', task);
      return;
    }

    const recentSteps = task.steps.slice(-3);
    if (recentSteps.length === 3 && recentSteps.every((s) => s.status === 'failed')) {
      task.status = 'failed';
      task.error = '3 шага подряд завершились ошибкой — автономный цикл остановлен.';
      task.updatedAt = Date.now();
      if (device.activeTaskId === task.id) device.activeTaskId = null;
      this.addChat('agent', task.error, task.id);
      this.schedulePersist();
      this.emit('task', task);
      return;
    }

    this.visionInFlight.add(task.id);
    try {
      const frame = this.liveFrames.get(device.id) ?? null;
      const historyLines = task.steps.slice(-8).map((s) => {
        const res = s.status === 'completed'
          ? `OK: ${(s.resultSummary || '').slice(0, 120)}`
          : s.status === 'failed'
            ? `ERR: ${(s.error || '').slice(0, 140)}`
            : s.status;
        return `${s.order}. [${s.actionType}] ${s.title} -> ${res}`;
      }).join('\n');

      const caps = device.capabilities;
      const availableActions = [
        'desktop_move', 'desktop_click', 'desktop_drag', 'desktop_scroll',
        'desktop_type', 'desktop_hotkey', 'desktop_screenshot', 'wait',
        ...(caps.appsControl ? ['desktop_open_app', 'desktop_close_app', 'browser_open'] : []),
        ...(caps.fileSystem ? ['fs_mkdir', 'fs_write', 'fs_read', 'fs_list', 'fs_move', 'fs_delete'] : []),
        ...(caps.shellAccess ? ['desktop_shell'] : []),
        ...(caps.projectRepair ? ['project_diagnose', 'project_fix'] : []),
        'manual_handoff', 'done',
      ];

      const systemInstruction = [
        'Ты — быстрый автономный визуальный ИИ-агент управления ПК (CODEX AGENT Computer Use).',
        `Платформа: ${device.platform}. Экран: ${frame?.width || 1920}x${frame?.height || 1080}.`,
        `Действия: ${availableActions.join(', ')}.`,
        'paramsJson:',
        'desktop_click:{"normX":0..1000,"normY":0..1000,"button":"left"|"right","double":false} | desktop_move:{"normX","normY"} | desktop_drag:{"normFromX","normFromY","normToX","normToY"} | desktop_scroll:{"direction":"down"|"up","amount":5} | desktop_type:{"text":"...","pressEnter":true|false} | desktop_hotkey:{"keys":["cmd","l"]} | desktop_open_app:{"app":"..."} | browser_open:{"url":"https://..."} | desktop_shell:{"command":"..."} | fs_mkdir/fs_write/fs_read/fs_list | wait:{"ms":500}',
        'Правила скорости и точности:',
        '1. normX/normY всегда 0..1000 в центр цели.',
        '2. ДЛЯ МАКСИМАЛЬНОЙ СКОРОСТИ объединяй очевидные подряд идущие шаги в extraSteps (до 2 дополнительных шагов за один ответ)! Пример: click на поле ввода -> extraSteps: [desktop_type {text, pressEnter:true}]. Или hotkey cmd+l -> extraSteps: [desktop_type {text:"https://...", pressEnter:true}]. Не добавляй extraSteps, если нужно сначала увидеть результат клика.',
        '3. Предпочитай desktop_shell / fs_* / desktop_hotkey вместо долгих кликов по меню, когда это быстрее и надёжнее.',
        '4. CAPTCHA, 2FA, пароли, оплата -> manual_handoff (без extraSteps).',
        '5. Когда цель выполнена и подтверждена -> actionType="done" и краткий отчёт на русском в report.',
      ].join('\n');

      const promptText = [
        `Цель: ${task.command}`,
        `Папка: ${device.workspaceHint || '.'}`,
        `Шаги (${task.steps.length}/${maxSteps}):`,
        historyLines || '(старт)',
        frame ? 'Оцени свежий скриншот и выбери следующий шаг (или короткую серию шагов).' : 'Кадра нет — сделай desktop_screenshot или выполни команду.',
      ].join('\n');

      const inputParts: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mime_type: 'image/jpeg' | 'image/png' }> = [
        { type: 'text', text: promptText },
      ];
      if (frame) {
        inputParts.push({
          type: 'image',
          data: frame.dataBase64,
          mime_type: frame.mimeType,
        });
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: inputParts,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              observation: { type: 'string' },
              title: { type: 'string' },
              description: { type: 'string' },
              actionType: { type: 'string' },
              paramsJson: { type: 'string' },
              extraSteps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    actionType: { type: 'string' },
                    paramsJson: { type: 'string' },
                  },
                  required: ['title', 'actionType'],
                },
              },
              report: { type: 'string' },
            },
            required: ['observation', 'title', 'actionType'],
          },
        },
      });

      if (task.emergencyStop || task.status !== 'running') return;

      const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
        observation?: unknown;
        title?: unknown;
        description?: unknown;
        actionType?: unknown;
        paramsJson?: unknown;
        extraSteps?: unknown;
        report?: unknown;
      };

      const obs = redactSecrets(String(parsed.observation || '')).slice(0, 300);
      if (obs) {
        task.lastObservation = obs;
        task.summary = obs;
      }

      const rawAction = String(parsed.actionType || '').trim();
      if (rawAction === 'done' || rawAction === 'report') {
        const finalReport = redactSecrets(String(parsed.report || parsed.description || obs || 'Задача выполнена.')).slice(0, 1200);
        task.status = 'completed';
        task.completedAt = Date.now();
        task.updatedAt = task.completedAt;
        task.report = finalReport;
        if (device.activeTaskId === task.id) device.activeTaskId = null;
        this.addChat('agent', `Задача завершена.\n${finalReport}`, task.id);
        this.addAudit({
          level: 'info',
          category: 'task',
          taskId: task.id,
          deviceId: device.id,
          message: 'Автономная задача успешно завершена.',
          details: finalReport,
        });
        this.schedulePersist();
        this.emit('task', task);
        return;
      }

      if (rawAction === 'manual_handoff') {
        const handoffTitle = redactSecrets(String(parsed.title || 'Требуется ваше действие на экране')).slice(0, 120);
        const handoffDesc = redactSecrets(String(parsed.description || obs || handoffTitle)).slice(0, 500);
        task.status = 'paused';
        task.updatedAt = Date.now();
        task.steps.push({
          id: safeId('stp'),
          order: task.steps.length + 1,
          title: handoffTitle,
          description: handoffDesc,
          actionType: 'manual_handoff',
          params: {},
          riskLevel: 'high_confirm',
          requiresConfirmation: false,
          status: 'completed',
          startedAt: Date.now(),
          finishedAt: Date.now(),
          resultSummary: 'Передано разработчику (вход / CAPTCHA / 2FA / оплата).',
        });
        task.currentStepIndex = task.steps.length - 1;
        this.addChat(
          'system',
          `Нужно ваше действие на экране: ${handoffDesc}\nКогда закончите, нажмите «Запуск» — агент продолжит с этого места.`,
          task.id,
        );
        this.addAudit({
          level: 'warning',
          category: 'confirm',
          taskId: task.id,
          deviceId: device.id,
          message: `Передача управления разработчику: ${handoffTitle}`,
          details: handoffDesc,
        });
        this.schedulePersist();
        this.emit('task', task);
        return;
      }

      const actionType: AgentActionType = VALID_ACTIONS.has(rawAction as AgentActionType)
        ? (rawAction as AgentActionType)
        : 'desktop_screenshot';
      let stepParams: Record<string, unknown> = {};
      if (typeof parsed.paramsJson === 'string' && parsed.paramsJson.trim()) {
        try {
          stepParams = sanitizeParams(JSON.parse(parsed.paramsJson));
        } catch {
          stepParams = {};
        }
      }

      const title = redactSecrets(String(parsed.title || actionType)).slice(0, 120);
      const description = redactSecrets(String(parsed.description || obs || title)).slice(0, 400);
      const hardConfirm = HARD_CONFIRM_TEXT_RE.test(`${title} ${description}`);
      const highRisk = isHighRiskStep(actionType, title, description, stepParams);
      const requiresConfirmation = task.autonomousMode ? hardConfirm : highRisk;

      const extraCandidates = Array.isArray(parsed.extraSteps) ? parsed.extraSteps.slice(0, 2) : [];
      const batchRaw: Array<{ title: string; description: string; actionType: AgentActionType; params: Record<string, unknown> }> = [
        { title, description, actionType, params: stepParams },
      ];
      if (!requiresConfirmation && actionType !== 'desktop_screenshot' && actionType !== 'manual_handoff') {
        for (const rawItem of extraCandidates) {
          if (!rawItem || typeof rawItem !== 'object') continue;
          const item = rawItem as { title?: unknown; actionType?: unknown; paramsJson?: unknown };
          const ea = String(item.actionType || '').trim();
          if (ea === 'done' || ea === 'report' || ea === 'manual_handoff' || ea === 'desktop_screenshot') break;
          if (!VALID_ACTIONS.has(ea as AgentActionType)) break;
          let ep: Record<string, unknown> = {};
          if (typeof item.paramsJson === 'string' && item.paramsJson.trim()) {
            try { ep = sanitizeParams(JSON.parse(item.paramsJson)); } catch { ep = {}; }
          }
          const et = redactSecrets(String(item.title || ea)).slice(0, 120);
          const itemHard = HARD_CONFIRM_TEXT_RE.test(et);
          const itemHigh = isHighRiskStep(ea as AgentActionType, et, et, ep);
          if (itemHard || (!task.autonomousMode && itemHigh)) break;
          batchRaw.push({ title: et, description: et, actionType: ea as AgentActionType, params: ep });
        }
      }

      // Skip intermediate frame captures inside a micro-batch for max speed; final step captures fresh frame
      const createdSteps: AgentTaskStep[] = batchRaw.map((entry, idx) => {
        const isLast = idx === batchRaw.length - 1;
        const stepNeedsConfirm = idx === 0 ? requiresConfirmation : false;
        const stepHighRisk = isHighRiskStep(entry.actionType, entry.title, entry.description, entry.params);
        return {
          id: safeId('stp'),
          order: task.steps.length + idx + 1,
          title: entry.title,
          description: entry.description,
          actionType: entry.actionType,
          params: isLast ? entry.params : { ...entry.params, _skipFrame: true },
          riskLevel: stepNeedsConfirm ? 'high_confirm' : stepHighRisk ? 'medium' : 'low',
          requiresConfirmation: stepNeedsConfirm,
          confirmationReason: stepNeedsConfirm
            ? 'Обнаружено критическое действие (вход, CAPTCHA, 2FA или оплата) — требуется ваше подтверждение.'
            : undefined,
          status: stepNeedsConfirm ? 'awaiting_confirmation' : 'queued',
        };
      });

      task.steps.push(...createdSteps);
      task.currentStepIndex = task.steps.length - createdSteps.length;
      task.updatedAt = Date.now();
      if (requiresConfirmation) {
        task.status = 'awaiting_confirmation';
        this.addChat('system', `Требуется ваше подтверждение: «${title}».`, task.id);
      } else {
        this.wakeDeviceWaiters(device.id);
      }
      this.schedulePersist();
      this.emit('task', task);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка визуального планировщика.';
      task.status = 'failed';
      task.error = `Ошибка автономного цикла: ${redactSecrets(msg).slice(0, 240)}`;
      task.updatedAt = Date.now();
      if (device.activeTaskId === task.id) device.activeTaskId = null;
      this.addChat('agent', task.error, task.id);
      this.schedulePersist();
      this.emit('task', task);
    } finally {
      this.visionInFlight.delete(task.id);
    }
  }

  recordMobileEvent(
    device: AgentDeviceRecord,
    event: { kind: string; summary: string; details?: string },
  ): void {
    this.updateDeviceHeartbeat(device);
    this.addAudit({
      level: 'info',
      category: 'mobile',
      deviceId: device.id,
      message: `Событие устройства (${device.platform}): ${redactSecrets(event.summary).slice(0, 240)}`,
      details: event.details ? redactSecrets(event.details).slice(0, 800) : undefined,
    });
    this.addChat('system', `[${device.name}] ${redactSecrets(event.summary).slice(0, 300)}`);
  }

  clearAuditLog(): void {
    this.auditLog = [];
    this.addAudit({
      level: 'info',
      category: 'auth',
      message: 'Журнал действий очищен разработчиком.',
    });
  }
}

export const codexAgentHub = new CodexAgentHub();
export const AGENT_MAX_FRAME_BYTES = MAX_FRAME_BYTES;
