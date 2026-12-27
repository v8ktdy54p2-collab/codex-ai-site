import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FolderOpen,
  History,
  Info,
  Laptop,
  Link2,
  Loader2,
  Monitor,
  OctagonX,
  Pause,
  Play,
  RefreshCw,
  Send,
  Shield,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  AgentAuditEntry,
  AgentDevicePlatform,
  AgentPublicDevice,
  AgentSnapshot,
  AgentTaskRecord,
} from '../types/chat';

interface CodexAgentPanelProps {
  getAuthToken: () => Promise<string | null>;
  onBack: () => void;
}

type AgentSubTab = 'control' | 'devices' | 'history' | 'capabilities';

interface PairingResult {
  code: string;
  expiresAt: number;
  targetKind: 'computer' | 'phone';
  label: string;
}

interface LiveFrameState {
  mimeType: 'image/jpeg' | 'image/png';
  dataBase64: string;
  width?: number;
  height?: number;
  updatedAt: number;
}

interface DevicePermissionsState {
  media_files: boolean;
  system_links: boolean;
  screen_share: boolean;
  notifications: boolean;
}

interface IncomingDeviceCommand {
  taskId: string;
  stepId: string;
  actionType: string;
  title: string;
  description: string;
  params: Record<string, unknown>;
}

const EXAMPLE_COMMANDS = [
  'Проверь состояние сервера и диагностику Codex AI',
  'Открой Render и найди проект Codex AI',
  'Прочитай главную страницу https://example.com и дай выжимку',
  'Создай файл checklist.md со списком проверок перед релизом',
];

const PLATFORM_LABELS: Record<AgentDevicePlatform, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  ios: 'iPhone / iPad (iOS)',
  android: 'Android',
};

const TASK_STATUS_LABEL: Record<AgentTaskRecord['status'], string> = {
  planning: 'Планирование',
  ready: 'Готово к запуску',
  running: 'Выполняется',
  paused: 'Пауза',
  awaiting_confirmation: 'Ждёт подтверждения',
  completed: 'Завершено',
  failed: 'Ошибка',
  stopped: 'Остановлено',
};

const STEP_STATUS_META: Record<string, { label: string; className: string }> = {
  pending: { label: 'Ожидание', className: 'text-[var(--cx-text-muted)] border-[var(--cx-border)]' },
  awaiting_confirmation: {
    label: 'Подтверждение',
    className: 'text-amber-300 border-amber-500/40 bg-amber-500/10',
  },
  queued: {
    label: 'В очереди',
    className: 'text-[var(--cx-accent-text)] border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)]',
  },
  running: {
    label: 'Выполняется',
    className: 'text-sky-300 border-sky-500/40 bg-sky-500/10',
  },
  completed: {
    label: 'Готово',
    className: 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10',
  },
  failed: {
    label: 'Ошибка',
    className: 'text-rose-300 border-rose-500/35 bg-rose-500/10',
  },
  skipped: {
    label: 'Пропущено',
    className: 'text-[var(--cx-text-dim)] border-[var(--cx-border)]',
  },
  cancelled: {
    label: 'Отменено',
    className: 'text-rose-300/80 border-rose-500/25',
  },
};

function detectCurrentPlatform(): AgentDevicePlatform {
  if (typeof navigator === 'undefined') return 'linux';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1) return 'ios';
  if (/Windows Phone|IEMobile|Opera Mini/i.test(ua)) return 'android';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macos';
  if (/Windows/i.test(ua)) return 'windows';
  return 'linux';
}

function isPhonePlatform(platform: AgentDevicePlatform): boolean {
  return platform === 'ios' || platform === 'android';
}

function getDefaultDeviceLabel(platform: AgentDevicePlatform): string {
  switch (platform) {
    case 'ios':
      return 'Мой iPhone';
    case 'android':
      return 'Мой Android';
    case 'macos':
      return 'Мой Mac';
    case 'windows':
      return 'Мой ПК (Windows)';
    default:
      return 'Этот браузер (Linux)';
  }
}

function isSafeUrl(raw: string, allowShortcuts: boolean): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      (allowShortcuts && parsed.protocol === 'shortcuts:')
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeDownloadFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || 'codex-agent-file.txt';
  const cleaned = base.replace(/[^a-zA-Z0-9._\-\u0400-\u04FF]+/g, '_').replace(/^\.+/, '');
  return (cleaned || 'codex-agent-file.txt').slice(0, 80);
}

function formatTimeShort(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function buildDeviceCaps(platform: AgentDevicePlatform, perms: DevicePermissionsState) {
  if (platform === 'ios') {
    return {
      screenView: perms.screen_share,
      mobileShortcuts: perms.system_links,
      mediaUploadAfterPermission: perms.media_files,
    };
  }
  if (platform === 'android') {
    return {
      screenView: perms.screen_share,
      mobileIntents: perms.system_links,
      mediaUploadAfterPermission: perms.media_files,
    };
  }
  return {
    screenView: perms.screen_share,
    appsControl: perms.system_links,
    browserAutomation: true,
    fileSystem: true,
    projectRepair: true,
    mouseKeyboard: false,
  };
}

function buildPermList(perms: DevicePermissionsState): string[] {
  return Object.entries(perms)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key);
}

const SERVER_DIRECT_ACTIONS = new Set(['project_diagnose', 'browser_extract']);
const LINK_ACTIONS = new Set([
  'ios_open_url',
  'android_open_url',
  'ios_shortcut',
  'android_intent',
  'browser_open',
  'browser_navigate',
]);
const FILE_PICK_ACTIONS = new Set(['ios_share_files', 'android_share_files', 'fs_list', 'fs_read']);

export function CodexAgentPanel({ getAuthToken, onBack }: CodexAgentPanelProps) {
  const [subTab, setSubTab] = useState<AgentSubTab>('control');
  const [snapshot, setSnapshot] = useState<AgentSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [authDenied, setAuthDenied] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);
  const [streamConnected, setStreamConnected] = useState(false);

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [commandInput, setCommandInput] = useState('');
  const [autonomousMode, setAutonomousMode] = useState(true);
  const [submittingTask, setSubmittingTask] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [liveFrame, setLiveFrame] = useState<LiveFrameState | null>(null);
  const [frameLoading, setFrameLoading] = useState(false);
  const [screenStreamActive, setScreenStreamActive] = useState(false);
  const [screenNotice, setScreenNotice] = useState<{
    tone: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [uploadingScreenshot, setUploadingScreenshot] = useState(false);
  const localScreenVideoRef = useRef<HTMLVideoElement | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const framePushTimerRef = useRef<number | null>(null);
  const screenshotInputRef = useRef<HTMLInputElement | null>(null);

  // Universal current-device session (works on PC, Mac, Linux, tablet, iOS, Android).
  // Device credentials stay in an encrypted HttpOnly cookie on the server (never localStorage).
  const detectedPlatform = useMemo(() => detectCurrentPlatform(), []);
  const isPhone = isPhonePlatform(detectedPlatform);
  const supportsScreenCapture = useMemo(
    () =>
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.getDisplayMedia === 'function',
    [],
  );
  const [deviceLabel, setDeviceLabel] = useState(() => getDefaultDeviceLabel(detectedPlatform));
  // Phones default ALL permissions OFF strictly; desktop browser also keeps sensitive capture/links explicit
  const [devicePerms, setDevicePerms] = useState<DevicePermissionsState>({
    media_files: false,
    system_links: false,
    screen_share: false,
    notifications: false,
  });
  const devicePermsRef = useRef(devicePerms);
  devicePermsRef.current = devicePerms;

  const [connectedLocalDevice, setConnectedLocalDevice] = useState<{
    id: string;
    name: string;
    platform: AgentDevicePlatform;
    isPhone: boolean;
  } | null>(null);
  const connectedLocalDeviceRef = useRef(connectedLocalDevice);
  connectedLocalDeviceRef.current = connectedLocalDevice;
  const savedLabelRef = useRef<string>(getDefaultDeviceLabel(detectedPlatform));
  const [screenNeedsResume, setScreenNeedsResume] = useState(false);
  const [incomingCmd, setIncomingCmd] = useState<IncomingDeviceCommand | null>(null);
  const incomingCmdRef = useRef<IncomingDeviceCommand | null>(null);
  incomingCmdRef.current = incomingCmd;
  const filePickerRef = useRef<HTMLInputElement | null>(null);
  const pendingFileStepRef = useRef<IncomingDeviceCommand | null>(null);

  // Manual pairing UI (desktop computers only)
  const [pairPlatform, setPairPlatform] = useState<AgentDevicePlatform>(
    isPhone ? 'macos' : detectedPlatform,
  );
  const [pairLabel, setPairLabel] = useState('');
  const [pairResult, setPairResult] = useState<PairingResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState('');

  const apiFetch = useCallback(
    async (path: string, init?: RequestInit) => {
      const token = await getAuthToken();
      if (!token) {
        setAuthDenied(true);
        throw new Error('Требуется вход в аккаунт разработчика.');
      }
      const headers = new Headers(init?.headers);
      headers.set('Authorization', `Bearer ${token}`);
      if (init?.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(path, { ...init, headers, credentials: 'same-origin' });
      if (res.status === 401 || res.status === 403) {
        setAuthDenied(true);
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Доступ разрешён только разработчику.');
      }
      return res;
    },
    [getAuthToken],
  );

  const applySnapshot = useCallback((data: AgentSnapshot) => {
    setSnapshot(data);
    setAuthDenied(false);
    setSelectedDeviceId((prev) => {
      if (prev && data.devices.some((d) => d.id === prev)) return prev;
      return data.devices.find((d) => d.online)?.id || data.devices[0]?.id || '';
    });
    setSelectedTaskId((prev) => {
      if (prev && data.tasks.some((t) => t.id === prev)) return prev;
      return data.tasks[0]?.id || '';
    });
  }, []);

  const loadState = useCallback(async () => {
    setErrorBanner(null);
    try {
      const res = await apiFetch('/api/admin/agent/state');
      const data = (await res.json()) as AgentSnapshot;
      applySnapshot(data);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Не удалось загрузить состояние агента.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, applySnapshot]);

  const fetchFrame = useCallback(
    async (deviceId: string) => {
      if (!deviceId) {
        setLiveFrame(null);
        return;
      }
      setFrameLoading(true);
      try {
        const res = await apiFetch(`/api/admin/agent/devices/${encodeURIComponent(deviceId)}/frame`);
        if (res.status === 404) {
          setLiveFrame(null);
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as LiveFrameState;
          setLiveFrame(data);
        }
      } catch {
        // ignore transient frame error
      } finally {
        setFrameLoading(false);
      }
    },
    [apiFetch],
  );

  const pushCurrentVideoFrame = useCallback(async () => {
    const video = localScreenVideoRef.current;
    if (!connectedLocalDeviceRef.current || !video || !devicePermsRef.current.screen_share || video.readyState < 2) return;
    const maxW = 960;
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    await fetch('/api/agent-bridge/frame', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ mimeType: 'image/jpeg', dataBase64: dataUrl, width: w, height: h }),
    }).catch(() => {});
  }, []);

  const stopScreenShare = useCallback(() => {
    if (framePushTimerRef.current !== null) {
      window.clearInterval(framePushTimerRef.current);
      framePushTimerRef.current = null;
    }
    if (localScreenStreamRef.current) {
      localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
    }
    if (localScreenVideoRef.current) {
      localScreenVideoRef.current.srcObject = null;
    }
    setScreenStreamActive(false);
  }, []);

  const sendDeviceStepResult = useCallback(
    async (cmd: IncomingDeviceCommand, ok: boolean, summary?: string, error?: string) => {
      if (!connectedLocalDeviceRef.current) return;
      await fetch('/api/agent-bridge/result', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          taskId: cmd.taskId,
          stepId: cmd.stepId,
          ok,
          summary,
          error,
        }),
      }).catch(() => {});
      if (incomingCmdRef.current?.stepId === cmd.stepId) {
        setIncomingCmd(null);
      }
    },
    [],
  );

  const persistCurrentDeviceSettings = useCallback(
    async (
      deviceId: string,
      platform: AgentDevicePlatform,
      perms: DevicePermissionsState,
      name?: string,
    ): Promise<AgentPublicDevice | null> => {
      const payload: Record<string, unknown> = {
        capabilities: buildDeviceCaps(platform, perms),
        permissionsGranted: buildPermList(perms),
      };
      if (typeof name === 'string' && name.trim()) {
        payload.name = name.trim().slice(0, 80);
      }
      const res = await apiFetch(`/api/admin/agent/devices/${encodeURIComponent(deviceId)}/settings`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Не удалось сохранить настройки устройства.');
      }
      const data = (await res.json()) as { device?: AgentPublicDevice };
      return data.device ?? null;
    },
    [apiFetch],
  );

  const runServerDirectAction = useCallback(
    async (cmd: IncomingDeviceCommand): Promise<{ ok: boolean; summary?: string; error?: string }> => {
      if (cmd.actionType === 'project_diagnose') {
        const res = await apiFetch('/api/admin/agent/diagnose');
        const data = (await res.json().catch(() => ({}))) as { summary?: string; error?: string };
        if (!res.ok) return { ok: false, error: data.error || 'Ошибка диагностики сервера.' };
        return { ok: true, summary: data.summary || 'Диагностика выполнена.' };
      }
      if (cmd.actionType === 'browser_extract') {
        const targetUrl = String(cmd.params.url || '').trim();
        const safe = isSafeUrl(targetUrl, false);
        if (!safe || !safe.startsWith('https://')) {
          return { ok: false, error: 'Для чтения страницы нужна публичная HTTPS-ссылка.' };
        }
        const res = await apiFetch('/api/admin/agent/browser-fetch', {
          method: 'POST',
          body: JSON.stringify({ url: safe }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          title?: string;
          excerpt?: string;
          error?: string;
        };
        if (!res.ok) return { ok: false, error: data.error || 'Не удалось прочитать страницу.' };
        return {
          ok: true,
          summary: `${data.title || safe}: ${(data.excerpt || '').slice(0, 420)}`,
        };
      }
      return { ok: false, error: 'Неподдерживаемое встроенное действие.' };
    },
    [apiFetch],
  );

  // Instant long-poll loop while THIS device (PC, Mac, Linux, iOS, Android) is connected
  useEffect(() => {
    if (!connectedLocalDevice) return;
    let active = true;
    const loopAbort = new AbortController();

    const runLongPoll = async () => {
      while (active) {
        try {
          const res = await fetch('/api/agent-bridge/poll', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              capabilities: buildDeviceCaps(connectedLocalDevice.platform, devicePermsRef.current),
              permissionsGranted: buildPermList(devicePermsRef.current),
              osVersion: `${connectedLocalDevice.platform.toUpperCase()} (Браузер)`,
              agentVersion: '1.2.0-universal-web',
              waitMs: 18000,
            }),
            signal: loopAbort.signal,
          });
          if (!active) break;
          if (res.status === 401) {
            setConnectedLocalDevice(null);
            setIncomingCmd(null);
            setScreenNeedsResume(false);
            stopScreenShare();
            setInfoBanner('Сессия этого устройства была отключена на сервере.');
            break;
          }
          const data = (await res.json().catch(() => ({}))) as {
            emergencyStop?: boolean;
            command?: IncomingDeviceCommand | null;
          };
          if (data.emergencyStop) {
            setIncomingCmd(null);
            stopScreenShare();
            await new Promise((r) => setTimeout(r, 800));
            continue;
          }
          if (data.command) {
            const cmd = data.command;
            // Safe read-only server diagnostics & HTTPS fetch execute immediately on non-phone devices
            if (!connectedLocalDevice.isPhone && SERVER_DIRECT_ACTIONS.has(cmd.actionType)) {
              const out = await runServerDirectAction(cmd).catch((err) => ({
                ok: false,
                summary: undefined,
                error: err instanceof Error ? err.message : 'Ошибка выполнения.',
              }));
              await sendDeviceStepResult(cmd, out.ok, out.summary, out.error);
              continue;
            }
            if (!incomingCmdRef.current) {
              setIncomingCmd(cmd);
              if (
                devicePermsRef.current.notifications &&
                typeof Notification !== 'undefined' &&
                Notification.permission === 'granted'
              ) {
                try {
                  new Notification('CODEX AGENT — требуется подтверждение', {
                    body: cmd.title,
                  });
                } catch {
                  // ignore notification errors on iOS Safari outside PWA
                }
              }
            }
            // Brief pause while waiting for user's confirmation decision on screen
            await new Promise((r) => setTimeout(r, 200));
            continue;
          }
        } catch {
          if (!active) break;
          await new Promise((r) => setTimeout(r, 900));
        }
      }
    };

    void runLongPoll();

    return () => {
      active = false;
      loopAbort.abort();
    };
  }, [connectedLocalDevice, stopScreenShare, runServerDirectAction, sendDeviceStepResult]);

  // Initial load + restore THIS device from encrypted HttpOnly cookie + SSE stream
  useEffect(() => {
    if (isPhone) return;
    let active = true;
    const abort = new AbortController();

    const restoreThisDevice = async (token: string) => {
      try {
        const res = await fetch('/api/admin/agent/this-device', {
          method: 'GET',
          credentials: 'same-origin',
          headers: { Authorization: `Bearer ${token}` },
          signal: abort.signal,
        });
        if (!active || !res.ok) return;
        const data = (await res.json()) as {
          connected?: boolean;
          device?: AgentPublicDevice | null;
        };
        if (!active || !data.connected || !data.device) return;
        const dev = data.device;
        const permsSet = new Set(dev.permissionsGranted || []);
        const notifGranted =
          typeof Notification !== 'undefined' && Notification.permission === 'granted';
        const restoredPerms: DevicePermissionsState = {
          media_files: permsSet.has('media_files'),
          system_links: permsSet.has('system_links'),
          screen_share: permsSet.has('screen_share'),
          notifications: permsSet.has('notifications') && notifGranted,
        };
        // Commit ref synchronously before setConnectedLocalDevice starts long-poll
        devicePermsRef.current = restoredPerms;
        setDevicePerms(restoredPerms);
        setDeviceLabel(dev.name);
        savedLabelRef.current = dev.name;
        setScreenNeedsResume(restoredPerms.screen_share);
        setSelectedDeviceId(dev.id);
        setConnectedLocalDevice({
          id: dev.id,
          name: dev.name,
          platform: dev.platform,
          isPhone: isPhonePlatform(dev.platform),
        });
      } catch {
        // ignore abort or transient restore error
      }
    };

    const connectStream = async () => {
      try {
        const token = await getAuthToken();
        if (!token || !active) {
          if (active) {
            setAuthDenied(true);
            setLoading(false);
          }
          return;
        }
        await restoreThisDevice(token);
        if (!active) return;

        const resp = await fetch('/api/admin/agent/stream', {
          method: 'GET',
          credentials: 'same-origin',
          headers: { Authorization: `Bearer ${token}` },
          signal: abort.signal,
        });
        if (resp.status === 401 || resp.status === 403) {
          if (active) {
            setAuthDenied(true);
            setLoading(false);
          }
          return;
        }
        if (!resp.ok || !resp.body) {
          if (active) void loadState();
          return;
        }
        if (active) {
          setStreamConnected(true);
          setLoading(false);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (active) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';
          for (const block of blocks) {
            const lines = block.split('\n');
            let eventType = 'message';
            let dataRaw = '';
            for (const line of lines) {
              if (line.startsWith('event:')) eventType = line.slice(6).trim();
              else if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
            }
            if (!dataRaw) continue;
            try {
              const payload = JSON.parse(dataRaw);
              if (eventType === 'snapshot') {
                applySnapshot(payload as AgentSnapshot);
                setLoading(false);
              } else if (eventType === 'device') {
                const updated = payload as AgentPublicDevice;
                setSnapshot((prev) => {
                  if (!prev) return prev;
                  const exists = prev.devices.some((d) => d.id === updated.id);
                  return {
                    ...prev,
                    devices: exists
                      ? prev.devices.map((d) => (d.id === updated.id ? updated : d))
                      : [...prev.devices, updated],
                  };
                });
                if (connectedLocalDeviceRef.current?.id === updated.id) {
                  savedLabelRef.current = updated.name;
                  setConnectedLocalDevice((prev) =>
                    prev && prev.id === updated.id && prev.name !== updated.name
                      ? { ...prev, name: updated.name }
                      : prev,
                  );
                }
              } else if (eventType === 'device_revoked') {
                const { deviceId } = payload as { deviceId: string };
                setSnapshot((prev) =>
                  prev
                    ? { ...prev, devices: prev.devices.filter((d) => d.id !== deviceId) }
                    : prev,
                );
                if (connectedLocalDeviceRef.current?.id === deviceId) {
                  stopScreenShare();
                  setConnectedLocalDevice(null);
                  setIncomingCmd(null);
                  setScreenNeedsResume(false);
                }
                setSelectedDeviceId((prev) => (prev === deviceId ? '' : prev));
                setLiveFrame(null);
              } else if (eventType === 'task') {
                const updated = payload as AgentTaskRecord;
                setSnapshot((prev) => {
                  if (!prev) return prev;
                  const exists = prev.tasks.some((t) => t.id === updated.id);
                  const tasks = exists
                    ? prev.tasks.map((t) => (t.id === updated.id ? updated : t))
                    : [updated, ...prev.tasks];
                  const pendingConfirmations = tasks.flatMap((t) =>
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
                  return { ...prev, tasks, pendingConfirmations };
                });
              } else if (eventType === 'chat') {
                setSnapshot((prev) =>
                  prev
                    ? {
                        ...prev,
                        chat: prev.chat.some((m) => m.id === payload.id)
                          ? prev.chat
                          : [...prev.chat, payload].slice(-80),
                      }
                    : prev,
                );
              } else if (eventType === 'audit') {
                const entry = payload as AgentAuditEntry;
                setSnapshot((prev) =>
                  prev
                    ? {
                        ...prev,
                        auditLog: prev.auditLog.some((a) => a.id === entry.id)
                          ? prev.auditLog
                          : [entry, ...prev.auditLog].slice(0, 120),
                      }
                    : prev,
                );
              } else if (eventType === 'frame') {
                const info = payload as { deviceId: string };
                if (info.deviceId && info.deviceId === selectedDeviceIdRef.current) {
                  void fetchFrame(info.deviceId);
                }
              } else if (eventType === 'emergency_stop') {
                setIncomingCmd(null);
                stopScreenShare();
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
      } catch {
        // stream aborted or disconnected
      } finally {
        if (active) setStreamConnected(false);
      }
    };

    void connectStream();

    return () => {
      active = false;
      abort.abort();
      stopScreenShare();
    };
  }, [loadState, applySnapshot, getAuthToken, fetchFrame, stopScreenShare]);

  const selectedDeviceIdRef = useRef(selectedDeviceId);
  selectedDeviceIdRef.current = selectedDeviceId;

  useEffect(() => {
    if (selectedDeviceId) {
      void fetchFrame(selectedDeviceId);
    } else {
      setLiveFrame(null);
    }
  }, [selectedDeviceId, fetchFrame]);

  const selectedDevice = useMemo(
    () => snapshot?.devices.find((d) => d.id === selectedDeviceId) || null,
    [snapshot, selectedDeviceId],
  );

  const selectedTask = useMemo(
    () =>
      snapshot?.tasks.find((t) => t.id === selectedTaskId) ||
      snapshot?.tasks[0] ||
      null,
    [snapshot, selectedTaskId],
  );

  const filteredAudit = useMemo(() => {
    const list = snapshot?.auditLog ?? [];
    const q = historyFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) =>
        a.message.toLowerCase().includes(q) ||
        (a.details || '').toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q),
    );
  }, [snapshot, historyFilter]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setInfoBanner('Скопируйте текст вручную.');
    }
  };

  const toggleDevicePermission = async (key: keyof DevicePermissionsState) => {
    const prevPerms = devicePermsRef.current;
    const nextVal = !prevPerms[key];
    if (key === 'notifications' && nextVal) {
      if (typeof Notification === 'undefined') {
        setInfoBanner('Этот браузер не поддерживает веб-уведомления.');
        return;
      }
      try {
        const res = await Notification.requestPermission();
        if (res !== 'granted') {
          setInfoBanner('Разрешение на уведомления не выдано в системе.');
          return;
        }
      } catch {
        setInfoBanner('Не удалось запросить разрешение на уведомления.');
        return;
      }
    }
    if (key === 'screen_share' && !nextVal) {
      stopScreenShare();
      setScreenNeedsResume(false);
    }
    const nextPerms: DevicePermissionsState = { ...prevPerms, [key]: nextVal };
    devicePermsRef.current = nextPerms;
    setDevicePerms(nextPerms);

    const activeLocal = connectedLocalDeviceRef.current;
    if (activeLocal) {
      try {
        await persistCurrentDeviceSettings(activeLocal.id, activeLocal.platform, nextPerms);
        setInfoBanner('Разрешение сохранено.');
      } catch (err) {
        devicePermsRef.current = prevPerms;
        setDevicePerms(prevPerms);
        setErrorBanner(err instanceof Error ? err.message : 'Не удалось сохранить разрешение.');
      }
    }
  };

  const handleSaveDeviceLabel = async () => {
    const activeLocal = connectedLocalDeviceRef.current;
    const trimmed = deviceLabel.trim().slice(0, 80);
    if (!activeLocal || !trimmed) return;
    setBusyAction('save-label');
    setErrorBanner(null);
    try {
      const updated = await persistCurrentDeviceSettings(
        activeLocal.id,
        activeLocal.platform,
        devicePermsRef.current,
        trimmed,
      );
      const savedName = updated?.name || trimmed;
      savedLabelRef.current = savedName;
      setDeviceLabel(savedName);
      setConnectedLocalDevice((prev) => (prev ? { ...prev, name: savedName } : prev));
      setInfoBanner('Название устройства сохранено.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Не удалось сохранить название.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectThisDevice = async (overrideLabel?: string) => {
    setBusyAction('connect-device');
    setErrorBanner(null);
    setInfoBanner(null);
    const label = (overrideLabel ?? deviceLabel).trim() || getDefaultDeviceLabel(detectedPlatform);
    try {
      const res = await apiFetch('/api/admin/agent/this-device/connect', {
        method: 'POST',
        body: JSON.stringify({
          name: label,
          platform: detectedPlatform,
          osVersion: `${detectedPlatform.toUpperCase()} (Браузер)`,
          agentVersion: '1.2.0-universal-web',
          capabilities: buildDeviceCaps(detectedPlatform, devicePermsRef.current),
          permissionsGranted: buildPermList(devicePermsRef.current),
        }),
      });
      const data = (await res.json()) as {
        device?: AgentPublicDevice;
        error?: string;
      };
      if (!res.ok || !data.device) {
        throw new Error(data.error || 'Не удалось подключить устройство.');
      }
      savedLabelRef.current = data.device.name;
      setDeviceLabel(data.device.name);
      setConnectedLocalDevice({
        id: data.device.id,
        name: data.device.name,
        platform: data.device.platform,
        isPhone: isPhonePlatform(data.device.platform),
      });
      setSelectedDeviceId(data.device.id);
      setInfoBanner(
        isPhone
          ? `Телефон «${data.device.name}» подключён и сохранён. Настройки не сбросятся после перезахода.`
          : `Устройство «${data.device.name}» подключено и сохранено. Настройки сохранятся после перезахода.`,
      );
      return data.device.id;
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка подключения устройства.');
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnectThisDevice = async () => {
    stopScreenShare();
    setScreenNeedsResume(false);
    setConnectedLocalDevice(null);
    setIncomingCmd(null);
    await apiFetch('/api/admin/agent/this-device/disconnect', {
      method: 'POST',
    }).catch(() => {});
    setInfoBanner('Это устройство отключено, все разрешения отозваны.');
  };

  const handleApproveIncomingCmd = async () => {
    const cmd = incomingCmd;
    if (!cmd) return;

    if (SERVER_DIRECT_ACTIONS.has(cmd.actionType)) {
      const out = await runServerDirectAction(cmd).catch((err) => ({
        ok: false,
        summary: undefined,
        error: err instanceof Error ? err.message : 'Ошибка выполнения.',
      }));
      await sendDeviceStepResult(cmd, out.ok, out.summary, out.error);
      return;
    }

    if (FILE_PICK_ACTIONS.has(cmd.actionType)) {
      if (isPhone && !devicePerms.media_files) {
        await sendDeviceStepResult(cmd, false, undefined, 'Не выдано разрешение на файлы и фото.');
        return;
      }
      pendingFileStepRef.current = cmd;
      filePickerRef.current?.click();
      return;
    }

    if (LINK_ACTIONS.has(cmd.actionType)) {
      if (isPhone && !devicePerms.system_links) {
        await sendDeviceStepResult(cmd, false, undefined, 'Не выдано разрешение на системные ссылки.');
        return;
      }
      const rawUrl = String(cmd.params.url || cmd.params.uri || cmd.params.shortcutUrl || '');
      const shortcutName = String(cmd.params.shortcut || cmd.params.name || '').trim();
      const targetUrl =
        rawUrl && isSafeUrl(rawUrl, isPhone)
          ? isSafeUrl(rawUrl, isPhone)
          : cmd.actionType === 'ios_shortcut' && shortcutName
            ? `shortcuts://run-shortcut?name=${encodeURIComponent(shortcutName)}`
            : null;
      if (!targetUrl) {
        await sendDeviceStepResult(cmd, false, undefined, 'Некорректная или небезопасная ссылка.');
        return;
      }
      const anchor = document.createElement('a');
      anchor.href = targetUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      await sendDeviceStepResult(cmd, true, `Открыто с разрешения: ${targetUrl}`);
      return;
    }

    if (cmd.actionType === 'fs_write') {
      const rawName = String(cmd.params.path || cmd.params.filename || cmd.params.name || 'codex-agent-file.txt');
      const fileName = sanitizeDownloadFilename(rawName);
      const content = String(cmd.params.content || cmd.description || '');
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      await sendDeviceStepResult(cmd, true, `Файл подготовлен и скачан: ${fileName}`);
      return;
    }

    if (cmd.actionType === 'fs_mkdir') {
      const folder = String(cmd.params.path || cmd.params.folder || 'new-folder').slice(0, 120);
      await sendDeviceStepResult(
        cmd,
        true,
        `В браузере прямое создание системной папки недоступно; для папки «${folder}» скачайте помощник ПК (.mjs) во вкладке «Устройства».`,
      );
      return;
    }

    if (cmd.actionType === 'desktop_type') {
      const text = String(cmd.params.text || '').slice(0, 1000);
      if (!text) {
        await sendDeviceStepResult(cmd, false, undefined, 'Нет текста для ввода.');
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        await sendDeviceStepResult(cmd, true, 'Текст скопирован в буфер обмена (для автоввода используйте ПК-помощник).');
      } catch {
        await sendDeviceStepResult(cmd, false, undefined, 'Не удалось скопировать текст в буфер обмена.');
      }
      return;
    }

    if (cmd.actionType === 'desktop_screenshot') {
      if (!devicePerms.screen_share && isPhone) {
        await sendDeviceStepResult(cmd, false, undefined, 'Не выдано разрешение на показ экрана.');
        return;
      }
      if (!screenStreamActive) {
        await toggleBrowserScreenShare();
      }
      await pushCurrentVideoFrame();
      await sendDeviceStepResult(cmd, true, 'Кадр экрана отправлен (если браузер выдал доступ).');
      return;
    }

    await sendDeviceStepResult(
      cmd,
      false,
      undefined,
      'Эта операция требует установленного локального помощника (или ручного выполнения).',
    );
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 10);
    e.target.value = '';
    const pendingCmd = pendingFileStepRef.current;
    pendingFileStepRef.current = null;
    if (files.length === 0) {
      if (pendingCmd) {
        await sendDeviceStepResult(pendingCmd, false, undefined, 'Выбор файлов отменён на устройстве.');
      }
      return;
    }
    const summary = files
      .map((f) => `${f.name} (${Math.max(1, Math.round(f.size / 1024))} КБ)`)
      .join(', ');
    if (connectedLocalDeviceRef.current) {
      await fetch('/api/agent-bridge/mobile/event', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          kind: 'files_selected',
          summary: `Выбрано файлов с разрешения: ${files.length}`,
          details: summary,
        }),
      }).catch(() => {});
    }
    setInfoBanner(`Переданы сведения о выбранных файлах: ${files.length}.`);
    if (pendingCmd) {
      await sendDeviceStepResult(pendingCmd, true, `Разработчик выбрал файлы: ${summary}`);
    }
  };

  // Attach MediaStream AFTER <video> actually mounts when screenStreamActive flips true
  useEffect(() => {
    if (!screenStreamActive) return;
    const video = localScreenVideoRef.current;
    const stream = localScreenStreamRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    const onLoaded = () => {
      void video.play().catch(() => {});
      void pushCurrentVideoFrame();
    };
    video.addEventListener('loadedmetadata', onLoaded, { once: true });
    if (video.readyState >= 1) {
      onLoaded();
    }
    return () => {
      video.removeEventListener('loadedmetadata', onLoaded);
    };
  }, [screenStreamActive, pushCurrentVideoFrame]);

  const handleUploadScreenshot = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setScreenNotice({ tone: 'error', text: 'Выберите изображение или скриншот.' });
      return;
    }
    setUploadingScreenshot(true);
    setScreenNotice(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onerror = () => reject(new Error('Не удалось декодировать изображение.'));
        el.onload = () => resolve(el);
        el.src = dataUrl;
      });
      const maxW = 960;
      const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Не удалось обработать изображение.');
      ctx.drawImage(img, 0, 0, w, h);
      const jpegUrl = canvas.toDataURL('image/jpeg', 0.72);
      const base64Only = jpegUrl.replace(/^data:image\/jpeg;base64,/, '');

      if (connectedLocalDeviceRef.current) {
        const res = await fetch('/api/agent-bridge/frame', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mimeType: 'image/jpeg', dataBase64: jpegUrl, width: w, height: h }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || 'Не удалось отправить скриншот на сервер.');
        }
        setLiveFrame({
          mimeType: 'image/jpeg',
          dataBase64: base64Only,
          width: w,
          height: h,
          updatedAt: Date.now(),
        });
        setScreenNeedsResume(false);
        setScreenNotice({ tone: 'info', text: 'Скриншот передан и сохранён как текущий кадр экрана.' });
      } else {
        setScreenNotice({
          tone: 'warning',
          text: 'Сначала подключите это устройство во вкладке «Устройства», чтобы передавать скриншоты.',
        });
      }
    } catch (err) {
      setScreenNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Не удалось загрузить скриншот.',
      });
    } finally {
      setUploadingScreenshot(false);
    }
  };

  const toggleBrowserScreenShare = async () => {
    setScreenNotice(null);
    if (screenStreamActive) {
      stopScreenShare();
      return;
    }
    if (!supportsScreenCapture) {
      setScreenNotice({
        tone: 'warning',
        text:
          detectedPlatform === 'ios'
            ? 'На iPhone/iPad браузеры не позволяют передавать живой экран с сайта (ограничение Apple). Нажмите «Скриншот», чтобы отправить снимок экрана.'
            : 'Этот браузер не поддерживает живой захват экрана. Нажмите «Скриншот», чтобы отправить снимок экрана.',
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      localScreenStreamRef.current = stream;
      setScreenStreamActive(true);
      setScreenNeedsResume(false);
      const nextPerms: DevicePermissionsState = { ...devicePermsRef.current, screen_share: true };
      devicePermsRef.current = nextPerms;
      setDevicePerms(nextPerms);
      if (connectedLocalDeviceRef.current) {
        void persistCurrentDeviceSettings(
          connectedLocalDeviceRef.current.id,
          connectedLocalDeviceRef.current.platform,
          nextPerms,
        ).catch(() => {});
        if (framePushTimerRef.current !== null) {
          window.clearInterval(framePushTimerRef.current);
        }
        framePushTimerRef.current = window.setInterval(() => {
          void pushCurrentVideoFrame();
        }, 1800);
      }
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        stopScreenShare();
      });
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError') {
        setScreenNotice({
          tone: 'warning',
          text: 'Доступ к экрану не выдан (отменено или запрещено внутри встроенного окна — откройте сайт в отдельной вкладке браузера).',
        });
      } else {
        setScreenNotice({
          tone: 'error',
          text: 'Не удалось запустить показ экрана в этом браузере. Используйте кнопку «Скриншот».',
        });
      }
    }
  };

  const handleSubmitTask = async (overrideText?: string, autoStartIfReady = true) => {
    const text = (overrideText ?? commandInput).trim();
    if (!text || submittingTask) return;
    setSubmittingTask(true);
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      let targetDeviceId = selectedDeviceId || null;
      const targetDevice = targetDeviceId
        ? snapshot?.devices.find((d) => d.id === targetDeviceId) || null
        : null;
      // On desktop/non-phone, auto-connect this browser device seamlessly if none is online yet
      if (!targetDevice?.online && !connectedLocalDevice && !isPhone) {
        const autoId = await handleConnectThisDevice();
        if (autoId) targetDeviceId = autoId;
      }
      const res = await apiFetch('/api/admin/agent/tasks', {
        method: 'POST',
        body: JSON.stringify({
          command: text,
          deviceId: targetDeviceId,
          autoStart: Boolean(autoStartIfReady && targetDeviceId),
          autonomousMode,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; task?: AgentTaskRecord; error?: string };
      if (!res.ok && !data.task) {
        throw new Error(data.error || 'Не удалось создать задачу.');
      }
      if (data.task) {
        setSelectedTaskId(data.task.id);
      }
      if (!overrideText) setCommandInput('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка создания задачи.');
    } finally {
      setSubmittingTask(false);
    }
  };

  const handleTaskAction = async (taskId: string, action: 'start' | 'pause' | 'stop') => {
    setBusyAction(`${taskId}-${action}`);
    setErrorBanner(null);
    setInfoBanner(null);
    try {
      let deviceIdToUse = selectedDeviceId || null;
      if (action === 'start' && !deviceIdToUse && !connectedLocalDevice) {
        const autoId = await handleConnectThisDevice();
        if (autoId) deviceIdToUse = autoId;
      }
      const res = await apiFetch(`/api/admin/agent/tasks/${encodeURIComponent(taskId)}/${action}`, {
        method: 'POST',
        body: JSON.stringify(action === 'start' ? { deviceId: deviceIdToUse } : {}),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось выполнить команду.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка управления задачей.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmStep = async (taskId: string, stepId: string, approved: boolean) => {
    setBusyAction(`${stepId}-${approved ? 'yes' : 'no'}`);
    setErrorBanner(null);
    try {
      const res = await apiFetch(`/api/admin/agent/tasks/${encodeURIComponent(taskId)}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ stepId, approved }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Не удалось отправить подтверждение.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка подтверждения.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEmergencyStop = async () => {
    setBusyAction('stop-all');
    setErrorBanner(null);
    stopScreenShare();
    setIncomingCmd(null);
    try {
      const res = await apiFetch('/api/admin/agent/stop-all', { method: 'POST' });
      const data = (await res.json()) as { stoppedCount?: number };
      setInfoBanner(`Экстренная остановка выполнена (остановлено задач: ${data.stoppedCount ?? 0}).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка экстренной остановки.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGeneratePairing = async () => {
    setBusyAction('pair');
    setErrorBanner(null);
    try {
      const res = await apiFetch('/api/admin/agent/pair-code', {
        method: 'POST',
        body: JSON.stringify({
          targetKind: 'computer',
          targetPlatformHint: pairPlatform,
          label: pairLabel.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { pairing?: PairingResult; error?: string };
      if (!res.ok || !data.pairing) throw new Error(data.error || 'Не удалось создать код.');
      setPairResult(data.pairing);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка генерации кода.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    setBusyAction(`revoke-${deviceId}`);
    setErrorBanner(null);
    try {
      const res = await apiFetch(`/api/admin/agent/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Не удалось отозвать доступ устройства.');
      if (connectedLocalDevice?.id === deviceId) {
        stopScreenShare();
        setScreenNeedsResume(false);
        setConnectedLocalDevice(null);
        setIncomingCmd(null);
      }
      setConfirmRevokeId(null);
      setInfoBanner('Доступ устройства отозван.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка отзыва устройства.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadFile = async (
    endpoint: string,
    filename: string,
    busyKey: string,
  ) => {
    setBusyAction(busyKey);
    setErrorBanner(null);
    try {
      const res = await apiFetch(endpoint);
      if (!res.ok) throw new Error(`Не удалось скачать ${filename}.`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setInfoBanner(`Файл ${filename} скачан.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Ошибка скачивания.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearAudit = async () => {
    setBusyAction('clear-audit');
    try {
      await apiFetch('/api/admin/agent/audit', { method: 'DELETE' });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Не удалось очистить журнал.');
    } finally {
      setBusyAction(null);
    }
  };

  if (isPhone) {
    return (
      <div className="rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-6 text-center space-y-3">
        <Monitor className="h-9 w-9 mx-auto text-[var(--cx-accent-text)]" />
        <div className="text-sm font-semibold text-[var(--cx-text)]">
          Данная функция доступна только на ПК
        </div>
        <p className="text-xs leading-relaxed text-[var(--cx-text-muted)] max-w-md mx-auto">
          Откройте «Настройки → Разработчик → CODEX AGENT» с компьютера (Windows, macOS или Linux).
        </p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-4 text-xs font-medium text-[var(--cx-text)] hover:bg-[var(--cx-hover)]"
        >
          <ArrowLeft className="h-4 w-4" />
          Назад
        </button>
      </div>
    );
  }

  if (authDenied) {
    return (
      <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-6 text-center space-y-3">
        <Shield className="h-8 w-8 mx-auto text-rose-400" />
        <div className="text-sm font-semibold text-rose-200">Доступ запрещён</div>
        <p className="text-xs text-rose-200/80 max-w-md mx-auto">
          CODEX AGENT доступен исключительно подтверждённому аккаунту разработчика. Права проверяются на сервере при каждом запросе.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg)] px-4 text-xs font-medium text-[var(--cx-text)] hover:bg-[var(--cx-hover)]"
        >
          <ArrowLeft className="h-4 w-4" />
          Назад
        </button>
      </div>
    );
  }

  const originForCmd = typeof window !== 'undefined' ? window.location.origin : 'https://YOUR-SITE';
  const onlineCount = snapshot?.devices.filter((d) => d.online).length ?? 0;
  const activeStep = selectedTask?.steps.find(
    (s) => s.status === 'running' || s.status === 'queued' || s.status === 'awaiting_confirmation',
  );

  const permRows: Array<{
    key: keyof DevicePermissionsState;
    label: string;
    desc: string;
    icon: typeof FolderOpen;
  }> = [
    {
      key: 'media_files',
      label: 'Файлы и фотографии',
      desc: 'Открытие системного выбора фото/файлов только по вашему нажатию',
      icon: FolderOpen,
    },
    {
      key: 'system_links',
      label:
        detectedPlatform === 'ios'
          ? 'Ссылки и Apple Команды'
          : detectedPlatform === 'android'
            ? 'Ссылки и Android Intents'
            : 'Открытие ссылок в браузере',
      desc: 'Открытие проверенных ссылок после вашего подтверждения',
      icon: Link2,
    },
    {
      key: 'screen_share',
      label: 'Показ экрана (в открытой вкладке)',
      desc: 'Передаёт кадры экрана только при явно включённом показе',
      icon: Monitor,
    },
    {
      key: 'notifications',
      label: 'Уведомления о запросах',
      desc: 'Сообщать, когда агент ждёт вашего разрешения на действие',
      icon: Bell,
    },
  ];

  const DeviceIcon = isPhone ? Smartphone : Laptop;

  return (
    <div className="space-y-4">
      <input
        ref={filePickerRef}
        type="file"
        multiple
        accept="image/*,*/*"
        className="hidden"
        onChange={(e) => void handleFilesSelected(e)}
      />
      <input
        ref={screenshotInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleUploadScreenshot(e)}
      />

      {/* Шапка */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 text-xs font-medium text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Назад</span>
          </button>
          <div className="flex items-center gap-2">
            <span className="font-[family-name:var(--font-display)] text-sm font-semibold text-[var(--cx-text)]">
              CODEX AGENT
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--cx-text-muted)] tabular-nums">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  streamConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {onlineCount > 0 ? `Онлайн: ${onlineCount}` : 'Готов к подключению'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadState()}
            className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
            aria-label="Обновить состояние агента"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            disabled={busyAction === 'stop-all'}
            onClick={() => void handleEmergencyStop()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-500/15 px-3 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/25 disabled:opacity-50"
          >
            <OctagonX className="h-4 w-4 shrink-0" />
            <span>Стоп всем</span>
          </button>
        </div>
      </div>

      {/* Активный запрос разрешения прямо на этом устройстве */}
      {incomingCmd && (
        <div className="space-y-2.5 rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] p-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--cx-text)]">
            <DeviceIcon className="h-4 w-4 text-[var(--cx-accent-text)]" />
            <span>Запрос действия на этом устройстве</span>
          </div>
          <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3 space-y-1">
            <div className="text-xs font-semibold text-[var(--cx-text)]">{incomingCmd.title}</div>
            <div className="text-[11px] text-[var(--cx-text-muted)]">{incomingCmd.description}</div>
            <div className="text-[10px] font-mono text-[var(--cx-text-dim)]">
              {incomingCmd.actionType}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleApproveIncomingCmd()}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-4 text-xs font-semibold text-emerald-200"
            >
              <Check className="h-4 w-4" />
              <span>Разрешить и выполнить</span>
            </button>
            <button
              type="button"
              onClick={() =>
                void sendDeviceStepResult(
                  incomingCmd,
                  false,
                  undefined,
                  'Отклонено разработчиком на экране устройства.',
                )
              }
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/15 px-4 text-xs font-semibold text-rose-200"
            >
              <XCircle className="h-4 w-4" />
              <span>Отклонить</span>
            </button>
          </div>
        </div>
      )}

      {/* Внутренние вкладки */}
      <div className="flex gap-1 overflow-x-auto border-b border-[var(--cx-border)] pb-1">
        {(
          [
            { id: 'control' as const, label: 'Управление', icon: Terminal },
            {
              id: 'devices' as const,
              label: `Устройства (${snapshot?.devices.length ?? 0})`,
              icon: Laptop,
            },
            { id: 'history' as const, label: 'История', icon: History },
            { id: 'capabilities' as const, label: 'Возможности', icon: Info },
          ]
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)] border border-[var(--cx-accent-border)]'
                  : 'text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] border border-transparent'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {errorBanner && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
          <span className="flex-1">{errorBanner}</span>
        </div>
      )}

      {infoBanner && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-400" />
          <span className="flex-1">{infoBanner}</span>
        </div>
      )}

      {/* Панель активного локального устройства */}
      {connectedLocalDevice && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs text-emerald-200 min-w-0">
            <DeviceIcon className="h-4 w-4 shrink-0 text-emerald-400" />
            <span className="truncate">
              Активно это устройство: <strong>{connectedLocalDevice.name}</strong>{' '}
              {connectedLocalDevice.isPhone
                ? '(все действия только с разрешения)'
                : '(мгновенное выполнение активных задач)'}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {(!connectedLocalDevice.isPhone || devicePerms.media_files) && (
              <button
                type="button"
                onClick={() => {
                  pendingFileStepRef.current = null;
                  filePickerRef.current?.click();
                }}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-emerald-500/35 bg-[var(--cx-bg)] px-2.5 text-[11px] text-emerald-200"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>Файлы</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleDisconnectThisDevice()}
              className="inline-flex min-h-[32px] items-center rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 text-[11px] text-rose-200"
            >
              Отключить
            </button>
          </div>
        </div>
      )}

      {/* Ожидающие подтверждения на сервере */}
      {(snapshot?.pendingConfirmations.length ?? 0) > 0 && (
        <div className="space-y-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            <span>Требуется подтверждение разработчика</span>
          </div>
          {snapshot?.pendingConfirmations.map((item) => (
            <div
              key={item.step.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-amber-500/25 bg-[var(--cx-bg)] p-3"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-medium text-[var(--cx-text)]">{item.step.title}</div>
                <div className="text-[11px] text-[var(--cx-text-muted)]">
                  {item.step.confirmationReason || item.step.description}
                </div>
                <div className="text-[10px] font-mono text-[var(--cx-text-dim)]">
                  {item.deviceName} · {item.step.actionType}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleConfirmStep(item.taskId, item.step.id, true)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  Подтвердить
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleConfirmStep(item.taskId, item.step.id, false)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Отклонить
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'control' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-3">
            {/* Мгновенное подключение ЭТОГО устройства (ПК, Mac, Linux, iOS, Android) */}
            {!connectedLocalDevice && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs text-[var(--cx-accent-text)] min-w-0">
                  <DeviceIcon className="h-4 w-4 shrink-0" />
                  <span className="leading-snug">
                    {isPhone
                      ? `Подключить этот телефон (${PLATFORM_LABELS[detectedPlatform]}) — все действия строго по разрешению`
                      : `Активировать агента на этом устройстве (${PLATFORM_LABELS[detectedPlatform]})`}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isPhone ? (
                    <button
                      type="button"
                      onClick={() => setSubTab('devices')}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--cx-accent-border)] bg-[var(--cx-bg)] px-3 text-xs font-semibold text-[var(--cx-accent-text)]"
                    >
                      Настроить разрешения
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyAction === 'connect-device'}
                      onClick={() => void handleConnectThisDevice()}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-3 text-xs font-semibold text-[var(--cx-on-accent)] hover:brightness-110 disabled:opacity-50"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      <span>Включить здесь</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Выбор устройства */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-2.5">
              <label
                htmlFor="codex-agent-device-select"
                className="text-xs font-medium text-[var(--cx-text-muted)] shrink-0 pl-1"
              >
                Устройство:
              </label>
              <select
                id="codex-agent-device-select"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-2.5 py-1.5 text-xs text-[var(--cx-text)] focus:outline-none focus:border-[var(--cx-accent)]"
              >
                <option value="">Без устройства (только планирование)</option>
                {(snapshot?.devices ?? []).map((dev) => (
                  <option key={dev.id} value={dev.id}>
                    {dev.online ? '● ' : '○ '}
                    {dev.name} ({PLATFORM_LABELS[dev.platform]})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setSubTab('devices')}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--cx-border)] px-2.5 text-[11px] font-medium text-[var(--cx-accent-text)] hover:bg-[var(--cx-accent-soft)] whitespace-nowrap"
              >
                Все устройства
              </button>
            </div>

            {selectedDevice?.online && selectedDevice.capabilities.mouseKeyboard ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-100">
                <div className="flex items-center gap-2 min-w-0">
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span className="font-medium">
                    Полное управление ПК активно (мышь · клавиатура · экран
                    {selectedDevice.capabilities.shellAccess ? ' · команды' : ''})
                  </span>
                </div>
                <span className="text-[10px] text-emerald-300/90">
                  Автономный цикл со зрением готов
                </span>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-100">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-300" />
                  <div className="space-y-0.5">
                    <div className="font-semibold text-amber-200">
                      Браузер не умеет двигать системную мышь
                    </div>
                    <p className="text-amber-100/85 leading-snug">
                      Чтобы агент сам двигал курсор, кликал, печатал и работал без вашего присутствия, запустите помощник <span className="font-mono">codex-agent-desktop.mjs</span> с флагом <span className="font-mono">--all</span>.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busyAction === 'dl-pc'}
                    onClick={() =>
                      void handleDownloadFile(
                        '/api/admin/agent/companion/desktop',
                        'codex-agent-desktop.mjs',
                        'dl-pc',
                      )
                    }
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 text-[11px] font-medium text-amber-100 hover:bg-amber-500/30 whitespace-nowrap disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Скачать</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('devices')}
                    className="inline-flex min-h-[32px] items-center rounded-lg border border-amber-400/30 px-2.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/15 whitespace-nowrap"
                  >
                    Подключить
                  </button>
                </div>
              </div>
            )}

            {/* Просмотр экрана */}
            <div className="overflow-hidden rounded-2xl border border-[var(--cx-border)] bg-[#05080f]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 py-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--cx-text)] min-w-0">
                  {selectedDevice?.kind === 'phone' ? (
                    <Smartphone className="h-3.5 w-3.5 shrink-0 text-[var(--cx-accent-text)]" />
                  ) : (
                    <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--cx-accent-text)]" />
                  )}
                  <span className="truncate">Экран устройства</span>
                  {liveFrame && (
                    <span className="text-[10px] font-mono text-[var(--cx-text-dim)] tabular-nums shrink-0">
                      {formatTimeShort(liveFrame.updatedAt)}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedDevice && (
                    <button
                      type="button"
                      onClick={() => void fetchFrame(selectedDevice.id)}
                      className="rounded-md border border-[var(--cx-border)] px-2.5 py-1 text-[11px] text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] whitespace-nowrap"
                    >
                      {frameLoading ? 'Загрузка...' : 'Кадр'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={uploadingScreenshot}
                    onClick={() => screenshotInputRef.current?.click()}
                    className="rounded-md border border-[var(--cx-border)] px-2.5 py-1 text-[11px] text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)] whitespace-nowrap disabled:opacity-50"
                  >
                    {uploadingScreenshot ? 'Отправка...' : 'Скриншот'}
                  </button>
                  {supportsScreenCapture && (
                    <button
                      type="button"
                      onClick={() => void toggleBrowserScreenShare()}
                      className="rounded-md border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-2.5 py-1 text-[11px] text-[var(--cx-accent-text)] hover:brightness-110 whitespace-nowrap"
                    >
                      {screenStreamActive ? 'Остановить' : 'Показ экрана'}
                    </button>
                  )}
                </div>
              </div>

              {screenNotice && (
                <div
                  className={`flex items-start gap-2 border-b px-3 py-2 text-[11px] leading-snug ${
                    screenNotice.tone === 'error'
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                      : screenNotice.tone === 'warning'
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  }`}
                >
                  <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span className="flex-1">{screenNotice.text}</span>
                </div>
              )}

              <div className="relative flex min-h-[190px] sm:min-h-[220px] items-center justify-center p-3">
                {screenStreamActive ? (
                  <video
                    ref={localScreenVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className="max-h-[260px] w-full rounded-lg object-contain bg-black"
                  />
                ) : liveFrame ? (
                  <img
                    src={`data:${liveFrame.mimeType};base64,${liveFrame.dataBase64}`}
                    alt="Экран подключённого устройства"
                    className="max-h-[260px] w-full rounded-lg object-contain bg-black"
                  />
                ) : (
                  <div className="text-center space-y-2.5 max-w-sm">
                    <Monitor className="h-8 w-8 mx-auto text-[var(--cx-text-dim)]" />
                    <div className="text-xs font-medium text-[var(--cx-text-body)]">
                      {!supportsScreenCapture && connectedLocalDevice?.id === selectedDevice?.id
                        ? 'Живая запись экрана с сайта недоступна в этом браузере'
                        : screenNeedsResume && connectedLocalDevice?.id === selectedDevice?.id
                          ? 'Показ экрана был включён ранее — нажмите «Показ экрана»'
                          : selectedDevice
                            ? selectedDevice.online
                              ? selectedDevice.capabilities.screenView
                                ? 'Ожидание первого кадра экрана с устройства...'
                                : 'Экран не транслируется (работают встроенные команды и файлы).'
                              : `Устройство «${selectedDevice.name}» не в сети.`
                            : 'Экран не подключён'}
                    </div>
                    <p className="text-[11px] leading-relaxed text-[var(--cx-text-dim)]">
                      {!supportsScreenCapture && connectedLocalDevice?.id === selectedDevice?.id
                        ? detectedPlatform === 'ios'
                          ? 'iPhone и iPad не разрешают сайтам записывать экран напрямую. Вы можете отправить скриншот — он сразу появится здесь и передастся агенту.'
                          : 'Мобильный браузер блокирует живой захват экрана. Вы можете отправить скриншот — он сразу появится здесь.'
                        : screenNeedsResume && connectedLocalDevice?.id === selectedDevice?.id
                          ? 'После перезагрузки браузер останавливает трансляцию экрана в целях безопасности — одно нажатие возобновит её.'
                          : 'Показ экрана включается только после явного разрешения пользователя на устройстве.'}
                    </p>
                    <button
                      type="button"
                      disabled={uploadingScreenshot}
                      onClick={() => screenshotInputRef.current?.click()}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-3.5 text-xs font-medium text-[var(--cx-accent-text)] hover:brightness-110 disabled:opacity-50"
                    >
                      <span>{uploadingScreenshot ? 'Отправка...' : 'Отправить скриншот'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Чат с агентом */}
            <div className="rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3 space-y-2.5">
              <div className="max-h-[180px] overflow-y-auto space-y-2 pr-1">
                {(snapshot?.chat.length ?? 0) === 0 ? (
                  <div className="space-y-2 py-2">
                    <p className="text-xs text-[var(--cx-text-muted)]">
                      Опишите задачу обычным языком — агент составит план и сразу выполнит безопасные шаги (на телефонах всегда с подтверждением).
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {EXAMPLE_COMMANDS.map((example) => (
                        <button
                          key={example}
                          type="button"
                          onClick={() => setCommandInput(example)}
                          className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-surface)] px-2.5 py-1 text-[11px] text-[var(--cx-text-body)] hover:border-[var(--cx-accent-border)] hover:text-[var(--cx-accent-text)] text-left"
                        >
                          {example}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  snapshot?.chat.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                        msg.role === 'developer'
                          ? 'ml-6 bg-[var(--cx-user-bubble)] border border-[var(--cx-user-bubble-border)] text-[var(--cx-text)]'
                          : msg.role === 'system'
                            ? 'bg-amber-500/10 border border-amber-500/25 text-amber-200'
                            : 'mr-6 bg-[var(--cx-surface)] border border-[var(--cx-border)] text-[var(--cx-text-body)]'
                      }`}
                    >
                      <div className="mb-0.5 flex items-center justify-between text-[10px] text-[var(--cx-text-dim)]">
                        <span>
                          {msg.role === 'developer'
                            ? 'Разработчик'
                            : msg.role === 'system'
                              ? 'Система'
                              : 'CODEX AGENT'}
                        </span>
                        <span className="tabular-nums">{formatTimeShort(msg.timestamp)}</span>
                      </div>
                      <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2 border-t border-[var(--cx-border)] pt-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-[11px] text-[var(--cx-text-body)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autonomousMode}
                      onChange={(e) => setAutonomousMode(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-[var(--cx-border-strong)] accent-sky-500"
                    />
                    <span>Автономный режим (без моего присутствия)</span>
                  </label>
                  <span className="text-[10px] text-[var(--cx-text-dim)]">
                    Стоп на CAPTCHA, 2FA и оплате
                  </span>
                </div>

                <div className="flex items-end gap-2">
                  <textarea
                    value={commandInput}
                    onChange={(e) => setCommandInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSubmitTask(undefined, true);
                      }
                    }}
                    rows={2}
                    maxLength={2000}
                    placeholder="Поручите задачу (например: Открой браузер и найди...)..."
                    className="min-h-[44px] flex-1 resize-none rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-3 py-2 text-xs text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)] focus:outline-none focus:border-[var(--cx-accent)]"
                  />
                  <button
                    type="button"
                    disabled={submittingTask || !commandInput.trim()}
                    onClick={() => void handleSubmitTask(undefined, true)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-3.5 text-xs font-medium text-[var(--cx-on-accent)] hover:brightness-110 disabled:opacity-50"
                  >
                    {submittingTask ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    <span className="hidden sm:inline">Выполнить</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Правая колонка: задача и этапы */}
          <div className="lg:col-span-5 space-y-3">
            {(snapshot?.tasks.length ?? 0) > 1 && (
              <select
                value={selectedTask?.id || ''}
                onChange={(e) => setSelectedTaskId(e.target.value)}
                className="w-full rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 py-2 text-xs text-[var(--cx-text)] focus:outline-none focus:border-[var(--cx-accent)]"
              >
                {snapshot?.tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{TASK_STATUS_LABEL[t.status]}] {t.command.slice(0, 56)}
                  </option>
                ))}
              </select>
            )}

            <div className="rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3.5 space-y-3">
              {!selectedTask ? (
                <div className="py-8 text-center space-y-1.5">
                  <Clock className="h-6 w-6 mx-auto text-[var(--cx-text-dim)]" />
                  <div className="text-xs font-medium text-[var(--cx-text-body)]">
                    Активных задач пока нет
                  </div>
                  <p className="text-[11px] text-[var(--cx-text-dim)]">
                    Напишите задачу слева и нажмите «Выполнить» — агент сразу составит план и запустит шаги на выбранном устройстве.
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--cx-accent-text)]">
                        {TASK_STATUS_LABEL[selectedTask.status]}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--cx-text-dim)] truncate">
                        {selectedTask.deviceName}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-[var(--cx-text)] break-words">
                      {selectedTask.command}
                    </div>
                    <div className="text-[11px] leading-relaxed text-[var(--cx-text-muted)]">
                      {selectedTask.summary}
                    </div>
                  </div>

                  {selectedTask.lastObservation && (
                    <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-3 py-2 text-[11px] text-[var(--cx-text-body)]">
                      <span className="font-semibold text-[var(--cx-text-muted)]">Видит на экране: </span>
                      {selectedTask.lastObservation}
                    </div>
                  )}

                  {activeStep && (
                    <div className="rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-3 py-2 text-[11px] text-[var(--cx-accent-text)]">
                      <span className="font-semibold">Текущее действие: </span>
                      {activeStep.title}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={
                        busyAction !== null ||
                        selectedTask.status === 'running' ||
                        selectedTask.status === 'completed' ||
                        selectedTask.status === 'stopped'
                      }
                      onClick={() => void handleTaskAction(selectedTask.id, 'start')}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Запуск</span>
                    </button>
                    <button
                      type="button"
                      disabled={
                        busyAction !== null ||
                        (selectedTask.status !== 'running' &&
                          selectedTask.status !== 'awaiting_confirmation')
                      }
                      onClick={() => void handleTaskAction(selectedTask.id, 'pause')}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
                    >
                      <Pause className="h-3.5 w-3.5" />
                      <span>Пауза</span>
                    </button>
                    <button
                      type="button"
                      disabled={
                        busyAction !== null ||
                        selectedTask.status === 'completed' ||
                        selectedTask.status === 'stopped'
                      }
                      onClick={() => void handleTaskAction(selectedTask.id, 'stop')}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2 text-xs font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-40"
                    >
                      <Square className="h-3.5 w-3.5" />
                      <span>Стоп</span>
                    </button>
                  </div>

                  <div className="space-y-2 max-h-[290px] overflow-y-auto pr-1">
                    {selectedTask.steps.map((step) => {
                      const meta = STEP_STATUS_META[step.status] ?? STEP_STATUS_META.pending;
                      return (
                        <div
                          key={step.id}
                          className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-2.5 space-y-1"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 text-xs font-medium text-[var(--cx-text)]">
                              <span className="text-[var(--cx-text-dim)] tabular-nums mr-1.5">
                                {step.order}.
                              </span>
                              {step.title}
                            </div>
                            <span
                              className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${meta.className}`}
                            >
                              {meta.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--cx-text-muted)]">
                            {step.description}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[var(--cx-text-dim)]">
                            <span>{step.actionType}</span>
                            {step.requiresConfirmation && (
                              <span className="text-amber-300">нужно разрешение</span>
                            )}
                          </div>
                          {step.resultSummary && (
                            <div className="rounded-lg bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-200 whitespace-pre-wrap break-words">
                              {step.resultSummary}
                            </div>
                          )}
                          {step.error && (
                            <div className="rounded-lg bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200 break-words">
                              {step.error}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {selectedTask.report && (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                      {selectedTask.report}
                    </div>
                  )}
                  {selectedTask.error && (
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                      {selectedTask.error}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'devices' && (
        <div className="space-y-4">
          {/* Подключить ЭТО устройство в один клик с явными разрешениями */}
          <div className="rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-bg)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <DeviceIcon className="h-4 w-4 text-[var(--cx-accent-text)]" />
                <div className="text-sm font-semibold text-[var(--cx-text)]">
                  Это устройство ({PLATFORM_LABELS[detectedPlatform]}) — с явными разрешениями
                </div>
              </div>
              {connectedLocalDevice && (
                <span className="text-[11px] font-medium text-emerald-400">Подключено</span>
              )}
            </div>

            <p className="text-[11px] leading-relaxed text-[var(--cx-text-muted)]">
              {isPhone
                ? 'На телефонах по умолчанию все разрешения выключены. Включите только нужные — перед каждым действием дополнительно появится подтверждение на экране.'
                : 'Подключите этот компьютер прямо в браузере для мгновенной диагностики, чтения страниц, скачивания созданных файлов и работы со ссылками. Для полного доступа к локальным папкам и программам скачайте помощник ПК (.mjs) ниже.'}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {permRows.map((row) => {
                const Icon = row.icon;
                const enabled = devicePerms[row.key];
                return (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => void toggleDevicePermission(row.key)}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors ${
                      enabled
                        ? 'border-emerald-500/40 bg-emerald-500/10'
                        : 'border-[var(--cx-border)] bg-[var(--cx-surface)] hover:border-[var(--cx-border-strong)]'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 mt-0.5 ${
                        enabled ? 'text-emerald-400' : 'text-[var(--cx-text-dim)]'
                      }`}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--cx-text)]">
                          {row.label}
                        </span>
                        <span
                          className={`text-[10px] font-semibold ${
                            enabled ? 'text-emerald-300' : 'text-[var(--cx-text-dim)]'
                          }`}
                        >
                          {enabled ? 'Вкл' : 'Выкл'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--cx-text-muted)]">{row.desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="text"
                value={deviceLabel}
                onChange={(e) => setDeviceLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && connectedLocalDevice) {
                    e.preventDefault();
                    void handleSaveDeviceLabel();
                  }
                }}
                maxLength={80}
                placeholder="Название устройства"
                className="min-w-[160px] flex-1 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-3 py-2 text-xs text-[var(--cx-text)]"
              />
              {!connectedLocalDevice ? (
                <button
                  type="button"
                  disabled={busyAction === 'connect-device'}
                  onClick={() => void handleConnectThisDevice()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl [background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] px-4 text-xs font-semibold text-[var(--cx-on-accent)] hover:brightness-110 disabled:opacity-50"
                >
                  <DeviceIcon className="h-4 w-4" />
                  <span>{isPhone ? 'Подключить этот телефон' : 'Подключить это устройство'}</span>
                </button>
              ) : (
                <>
                  {deviceLabel.trim() && deviceLabel.trim() !== savedLabelRef.current && (
                    <button
                      type="button"
                      disabled={busyAction === 'save-label'}
                      onClick={() => void handleSaveDeviceLabel()}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 text-xs font-medium text-emerald-200 disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" />
                      <span>Сохранить</span>
                    </button>
                  )}
                  {(!isPhone || devicePerms.media_files) && (
                    <button
                      type="button"
                      onClick={() => {
                        pendingFileStepRef.current = null;
                        filePickerRef.current?.click();
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-3.5 text-xs font-medium text-[var(--cx-accent-text)]"
                    >
                      <FolderOpen className="h-4 w-4" />
                      <span>Выбрать фото / файлы</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDisconnectThisDevice()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3.5 text-xs font-medium text-rose-200"
                  >
                    Отключить и отозвать разрешения
                  </button>
                </>
              )}
            </div>
            {connectedLocalDevice && (
              <p className="text-[11px] text-emerald-300/90">
                Настройки и разрешения этого устройства автоматически сохраняются на сервере и не сбрасываются после перезахода.
              </p>
            )}
          </div>

          {/* Скачиваемый помощник для компьютера */}
          <div className="rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 space-y-3">
            <div className="text-sm font-semibold text-[var(--cx-text)]">
              Помощник для полного управления компьютером (v2.1 турбо)
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--cx-text-muted)]">
              Скачайте <span className="font-mono">codex-agent-desktop.mjs</span> и запустите один раз с флагом <span className="font-mono">--all</span>. В версии v2.1 включены быстрые сжатые кадры (1024px), серии действий за один запрос ИИ, передача экрана внутри ответа и моментальная работа с мышью, клавиатурой (включая кириллицу), программами и терминалом.
            </p>
            <button
              type="button"
              disabled={busyAction === 'dl-pc'}
              onClick={() =>
                void handleDownloadFile(
                  '/api/admin/agent/companion/desktop',
                  'codex-agent-desktop.mjs',
                  'dl-pc',
                )
              }
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-4 text-xs font-medium text-[var(--cx-text)] hover:border-[var(--cx-accent-border)]"
            >
              <Download className="h-4 w-4 text-[var(--cx-accent-text)]" />
              <span>Скачать помощник для ПК (codex-agent-desktop.mjs)</span>
            </button>
          </div>

          {/* Ручное подключение по коду */}
          <div className="rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-4 space-y-3">
            <div className="text-sm font-semibold text-[var(--cx-text)]">
              Подключить компьютер по одноразовому коду
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={pairPlatform}
                onChange={(e) => setPairPlatform(e.target.value as AgentDevicePlatform)}
                className="rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-3 py-2 text-xs text-[var(--cx-text)]"
              >
                <option value="macos">macOS</option>
                <option value="windows">Windows</option>
                <option value="linux">Linux</option>
              </select>

              <input
                type="text"
                value={pairLabel}
                onChange={(e) => setPairLabel(e.target.value)}
                maxLength={80}
                placeholder="Название (напр. MacBook Pro или Рабочий ПК)"
                className="rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-surface)] px-3 py-2 text-xs text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)]"
              />
            </div>

            <button
              type="button"
              disabled={busyAction === 'pair'}
              onClick={() => void handleGeneratePairing()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-4 text-xs font-medium text-[var(--cx-accent-text)] hover:bg-[var(--cx-accent-soft-hover)] disabled:opacity-50"
            >
              <Shield className="h-4 w-4" />
              <span>Создать одноразовый код</span>
            </button>

            {pairResult && (() => {
              const pairCommand = `node codex-agent-desktop.mjs --server "${originForCmd}" --pair ${pairResult.code} --name "${pairResult.label || 'My PC'}" --workspace "." --all`;
              return (
                <div className="space-y-2.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] text-[var(--cx-text-muted)]">
                        Одноразовый код (действует 10 минут)
                      </div>
                      <div className="font-mono text-lg font-bold tracking-wider text-[var(--cx-text)] tabular-nums">
                        {pairResult.code}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void copyText(pairResult.code, 'code')}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--cx-border-strong)] bg-[var(--cx-bg)] px-3 text-xs text-[var(--cx-text)]"
                      >
                        {copiedKey === 'code' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedKey === 'code' ? 'Код скопирован' : 'Код'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyText(pairCommand, 'cmd')}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--cx-accent-border)] bg-[var(--cx-bg)] px-3 text-xs text-[var(--cx-accent-text)]"
                      >
                        {copiedKey === 'cmd' ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedKey === 'cmd' ? 'Команда скопирована' : 'Копировать команду'}</span>
                      </button>
                    </div>
                  </div>

                  <pre className="overflow-x-auto rounded-lg bg-[#05080f] p-2.5 font-mono text-[11px] text-sky-200">
                    {pairCommand}
                  </pre>

                  <p className="text-[11px] leading-relaxed text-[var(--cx-text-muted)]">
                    На macOS при первом запуске выдайте приложению Terminal / VS Code разрешения <span className="font-medium text-[var(--cx-text)]">Универсальный доступ (Accessibility)</span> и <span className="font-medium text-[var(--cx-text)]">Запись экрана (Screen Recording)</span> в Системных настройках → Конфиденциальность и безопасность.
                  </p>
                </div>
              );
            })()}
          </div>

          {/* Подключённые устройства */}
          <div className="space-y-2.5">
            {(snapshot?.devices.length ?? 0) === 0 ? (
              <div className="rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-6 text-center text-xs text-[var(--cx-text-muted)]">
                Пока нет подключённых устройств.
              </div>
            ) : (
              snapshot?.devices.map((dev) => (
                <div
                  key={dev.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-3.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {dev.online ? (
                        <Wifi className="h-4 w-4 text-emerald-400 shrink-0" />
                      ) : (
                        <WifiOff className="h-4 w-4 text-[var(--cx-text-dim)] shrink-0" />
                      )}
                      <span className="text-sm font-medium text-[var(--cx-text)]">{dev.name}</span>
                      <span className="rounded-md border border-[var(--cx-border)] px-1.5 py-0.5 text-[10px] text-[var(--cx-text-muted)]">
                        {PLATFORM_LABELS[dev.platform]}
                      </span>
                      <span
                        className={`text-[10px] font-medium ${
                          dev.online ? 'text-emerald-400' : 'text-[var(--cx-text-dim)]'
                        }`}
                      >
                        {dev.online ? 'В сети' : 'Не в сети'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--cx-text-muted)]">
                      Разрешения:{' '}
                      {dev.permissionsGranted.length > 0
                        ? dev.permissionsGranted.join(', ')
                        : 'базовые'}
                      {dev.workspaceHint ? ` · Папка: ${dev.workspaceHint}` : ''}
                    </div>
                    <div className="text-[10px] font-mono text-[var(--cx-text-dim)] tabular-nums">
                      Последний сигнал: {formatTimeShort(dev.lastSeenAt)} · {dev.osVersion || dev.platform}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {confirmRevokeId === dev.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleRevokeDevice(dev.id)}
                          className="min-h-[34px] rounded-lg border border-rose-500/40 bg-rose-500/20 px-3 text-xs font-medium text-rose-200"
                        >
                          Отключить
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(null)}
                          className="min-h-[34px] rounded-lg border border-[var(--cx-border)] px-2.5 text-xs text-[var(--cx-text-muted)]"
                        >
                          Отмена
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeId(dev.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-500/25 px-2.5 text-xs text-rose-300 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Отозвать</span>
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'history' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={historyFilter}
              onChange={(e) => setHistoryFilter(e.target.value)}
              placeholder="Фильтр по журналу..."
              className="min-w-0 flex-1 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 py-2 text-xs text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)]"
            />
            <button
              type="button"
              disabled={busyAction === 'clear-audit'}
              onClick={() => void handleClearAudit()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3 text-xs text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Очистить</span>
            </button>
          </div>

          <div className="max-h-[360px] overflow-y-auto space-y-2 pr-1">
            {filteredAudit.length === 0 ? (
              <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] p-6 text-center text-xs text-[var(--cx-text-muted)]">
                Записей в журнале нет.
              </div>
            ) : (
              filteredAudit.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-bg)] px-3.5 py-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[var(--cx-text-dim)]">
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-rose-400'
                          : entry.level === 'warning'
                            ? 'text-amber-300'
                            : entry.level === 'action'
                              ? 'text-[var(--cx-accent-text)]'
                              : 'text-emerald-400'
                      }
                    >
                      {entry.category.toUpperCase()} · {entry.level}
                    </span>
                    <span className="tabular-nums">{formatTimeShort(entry.timestamp)}</span>
                  </div>
                  <div className="text-xs text-[var(--cx-text)]">{entry.message}</div>
                  {entry.details && (
                    <div className="text-[11px] text-[var(--cx-text-muted)] break-words">
                      {entry.details}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'capabilities' && (
        <div className="space-y-2.5 text-xs">
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 space-y-1.5">
            <div className="font-semibold text-emerald-200">Реальные действия на компьютере (macOS / Windows / Linux)</div>
            <ul className="list-disc ml-4 space-y-1 text-emerald-100/90 text-[11px]">
              <li>Через помощник <span className="font-mono">codex-agent-desktop.mjs --all</span> агент реально двигает мышь, кликает, перетаскивает, прокручивает, печатает (включая кириллицу), нажимает горячие клавиши, открывает/закрывает программы, работает с файлами и выполняет команды терминала внутри рабочей папки.</li>
              <li>Автономный цикл со зрением: после каждого действия агент получает свежий снимок экрана (с учётом Retina/HiDPI масштабирования), сам проверяет результат и выбирает следующий шаг до выполнения задачи — без вашего присутствия.</li>
              <li>Встроенный браузерный режим работает без установки скрипта (диагностика сервера, чтение HTTPS-страниц, файлы), но не может двигать системную мышь.</li>
              <li>Разрешения и привязка сохраняются на сервере и в <span className="font-mono">~/.codex-agent/config.json</span>.</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 space-y-1.5">
            <div className="font-semibold text-amber-200">Ограничения и безопасность</div>
            <ul className="list-disc ml-4 space-y-1 text-amber-100/90 text-[11px]">
              <li>CODEX AGENT доступен только на компьютере — подключение телефонов (iOS / Android) отключено.</li>
              <li>На macOS для реальной мыши и снимков экрана требуются системные разрешения Универсальный доступ (Accessibility) и Запись экрана (Screen Recording).</li>
              <li>Агент всегда останавливается и передаёт управление вам при CAPTCHA, входе в аккаунт, 2FA или оплате. Аварийная остановка доступна в любой момент.</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
