import type { VoiceName } from '../types/chat';

export interface VoiceCapabilities {
  hasMediaRecorder: boolean;
  hasAudioContext: boolean;
  isIos: boolean;
  isMobile: boolean;
  isSafari: boolean;
  supportsAutoBargeIn: boolean;
  limitationNote: string | null;
}

export function detectVoiceCapabilities(): VoiceCapabilities {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      hasMediaRecorder: false,
      hasAudioContext: false,
      isIos: false,
      isMobile: false,
      isSafari: false,
      supportsAutoBargeIn: false,
      limitationNote: 'Голосовой режим доступен только в браузере.',
    };
  }

  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIos || isAndroid;
  const isSafari =
    isIos || (/Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Android/i.test(ua));
  const hasMediaRecorder =
    Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const hasAudioContext = Boolean(AudioCtx);

  let limitationNote: string | null = null;
  if (!hasMediaRecorder) {
    limitationNote =
      'Этот браузер не поддерживает запись аудио через MediaRecorder. Непрерывный голосовой диалог недоступен.';
  } else if (isMobile) {
    limitationNote =
      'На смартфоне одновременная работа микрофона и динамика сильно снижает громкость, поэтому во время ответа ИИ микрофон отключается для максимальной громкости. Чтобы перебить Codex AI, нажмите «Перебить и сказать».';
  } else if (!hasAudioContext) {
    limitationNote =
      'Браузер не поддерживает Web Audio API: автоматическое определение паузы речи может не работать — используйте кнопку «Отправить фразу».';
  }

  return {
    hasMediaRecorder,
    hasAudioContext,
    isIos,
    isMobile,
    isSafari,
    supportsAutoBargeIn: hasMediaRecorder && hasAudioContext && !isMobile,
    limitationNote,
  };
}

export function pickVoiceRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return undefined;
}

export function cleanTextForSpeech(rawText: string): string {
  if (typeof rawText !== 'string' || !rawText) return '';
  return rawText
    .replace(/```[\s\S]*?```/g, ' код приведён в чате ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, 'ссылка в чате')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_~>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type VoiceTtsEngine = 'auto' | 'browser';

export class TtsApiError extends Error {
  code?: string;
  status?: number;
  fallback?: string;

  constructor(message: string, meta?: { code?: string; status?: number; fallback?: string }) {
    super(message);
    this.name = 'TtsApiError';
    this.code = meta?.code;
    this.status = meta?.status;
    this.fallback = meta?.fallback;
  }
}

export function isTtsQuotaError(err: unknown): boolean {
  if (err instanceof TtsApiError) {
    if (err.code === 'TTS_DAILY_LIMIT' || err.code === 'RATE_LIMIT' || err.status === 429) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : '';
  return /лимит|429|RESOURCE_EXHAUSTED|перегружен|квот/i.test(msg);
}

export function extractSpeakableChunks(
  fullRawText: string,
  consumedRawLen: number,
  isFinal: boolean,
): { chunks: string[]; nextRawOffset: number } {
  const remaining = fullRawText.slice(consumedRawLen);
  if (!remaining) {
    return { chunks: [], nextRawOffset: consumedRawLen };
  }

  const chunks: string[] = [];
  let cursor = 0;

  // Не разрезаем незавершённый блок кода ```...``` до закрытия
  const openFenceIdx = remaining.indexOf('```');
  const safeSearchLimit =
    openFenceIdx >= 0 && remaining.indexOf('```', openFenceIdx + 3) === -1 && !isFinal
      ? openFenceIdx
      : remaining.length;

  const sliceForScan = remaining.slice(0, safeSearchLimit);
  const boundaryRe = /([.!?…]+(?:\s+|$)|\n{2,})/g;
  let match: RegExpExecArray | null;

  // Группируем последующие короткие предложения (до ~200 символов), чтобы тратить меньше запросов TTS в сутки,
  // при этом самую первую фразу отдаём мгновенно для минимальной задержки старта речи.
  let pendingGroup = '';
  let pendingGroupStart = 0;
  let pendingGroupEnd = 0;
  const maxMergedChunkLen = 140;

  const flushPendingGroup = () => {
    if (pendingGroup) {
      chunks.push(pendingGroup);
      cursor = pendingGroupEnd;
      pendingGroup = '';
    }
  };

  while ((match = boundaryRe.exec(sliceForScan)) !== null) {
    const endIdx = match.index + match[0].length;
    const isFirstChunkEver = consumedRawLen === 0 && chunks.length === 0 && !pendingGroup;
    const segStart = pendingGroup ? pendingGroupEnd : cursor;
    const candidateRaw = sliceForScan.slice(segStart, endIdx);
    const cleaned = cleanTextForSpeech(candidateRaw);
    const isParagraphBreak = /\n{2,}/.test(match[0]);

    if (isFirstChunkEver) {
      if (cleaned.length >= 4 || isFinal) {
        if (cleaned) chunks.push(cleaned);
        cursor = endIdx;
      }
      continue;
    }

    if (!cleaned) {
      if (isFinal) {
        cursor = endIdx;
      }
      continue;
    }

    if (!pendingGroup) {
      pendingGroup = cleaned;
      pendingGroupStart = segStart;
      pendingGroupEnd = endIdx;
    } else if (pendingGroup.length + 1 + cleaned.length <= maxMergedChunkLen && !isParagraphBreak) {
      pendingGroup = `${pendingGroup} ${cleaned}`;
      pendingGroupEnd = endIdx;
    } else {
      flushPendingGroup();
      pendingGroup = cleaned;
      pendingGroupStart = segStart;
      pendingGroupEnd = endIdx;
    }

    if (isParagraphBreak || pendingGroup.length >= maxMergedChunkLen - 40 || isFinal) {
      flushPendingGroup();
    }
  }

  if (pendingGroup && (isFinal || safeSearchLimit - pendingGroupStart >= maxMergedChunkLen)) {
    flushPendingGroup();
  }

  // Для самой первой фразы в голосовом диалоге начинаем озвучку на первой же естественной паузе
  if (!isFinal && consumedRawLen === 0 && chunks.length === 0 && cursor === 0) {
    const firstPart = sliceForScan.slice(0, 90);
    const earlyBreakIdx = Math.max(
      firstPart.indexOf(', ', 10),
      firstPart.indexOf('; ', 10),
      firstPart.indexOf(': ', 10),
      firstPart.indexOf(' — ', 10),
      firstPart.indexOf('\n', 8),
    );
    if (earlyBreakIdx >= 8) {
      const candidateRaw = sliceForScan.slice(0, earlyBreakIdx + 1);
      const cleaned = cleanTextForSpeech(candidateRaw);
      if (cleaned.length >= 8) {
        chunks.push(cleaned);
        cursor = earlyBreakIdx + 1;
      }
    }
  }

  // Если пришло слишком много текста без точки — режем мягко по запятой/переводу строки
  if (!isFinal && safeSearchLimit - cursor > 195) {
    const sub = sliceForScan.slice(cursor);
    const softIdx = Math.max(
      sub.lastIndexOf(', ', 185),
      sub.lastIndexOf('; ', 185),
      sub.lastIndexOf('\n', 185),
    );
    if (softIdx >= 55) {
      const candidateRaw = sub.slice(0, softIdx + 1);
      const cleaned = cleanTextForSpeech(candidateRaw);
      if (cleaned) chunks.push(cleaned);
      cursor += softIdx + 1;
    }
  }

  if (isFinal && cursor < remaining.length) {
    const tail = cleanTextForSpeech(remaining.slice(cursor));
    if (tail) {
      chunks.push(tail);
    }
    cursor = remaining.length;
  }

  return {
    chunks,
    nextRawOffset: consumedRawLen + cursor,
  };
}

// ============================================================================
// Единый глобальный контроллер воспроизведения TTS (никогда не допускает 2 одновременных аудио)
// ============================================================================

export interface TtsPlaybackTimeline {
  nextStartTime: number;
  hadAudioBefore: boolean;
}

let sharedAudioCtx: AudioContext | null = null;
let sharedMicAudioCtx: AudioContext | null = null;
let masterOutputInputNode: AudioNode | null = null;
let masterOutputOwnerCtx: AudioContext | null = null;
let masterOutputAnalyser: AnalyserNode | null = null;
let masterOutputAnalyserData: Uint8Array<ArrayBuffer> | null = null;
let outputContextUnlockedPulseDone = false;
const activeScheduledSources = new Set<AudioBufferSourceNode>();
let activeHtmlAudio: HTMLAudioElement | null = null;
let activeHtmlObjectUrl: string | null = null;
let activeAbortController: AbortController | null = null;
let activePlayingId: string | null = null;
let playbackGeneration = 0;
let activeBrowserSpeechCancel: (() => void) | null = null;

export function isBrowserSpeechSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function warmupBrowserVoices(): void {
  if (!isBrowserSpeechSupported()) return;
  try {
    window.speechSynthesis.getVoices();
  } catch {
    // ignore
  }
}

export function pickBestRussianBrowserVoice(): SpeechSynthesisVoice | null {
  if (!isBrowserSpeechSupported()) return null;
  let voices: SpeechSynthesisVoice[] = [];
  try {
    voices = window.speechSynthesis.getVoices();
  } catch {
    return null;
  }
  if (!voices.length) return null;

  let bestVoice: SpeechSynthesisVoice | null = null;
  let bestScore = -1;

  for (const v of voices) {
    const lang = (v.lang || '').toLowerCase();
    const name = (v.name || '').toLowerCase();
    const isRu = lang === 'ru' || lang.startsWith('ru-') || lang.startsWith('ru_') || /russian|русск/.test(name);
    if (!isRu) continue;

    let score = 1;
    if (lang === 'ru-ru' || lang === 'ru_ru') score += 10;
    if (/google/.test(name)) score += 50;
    if (/yandex|яндекс/.test(name)) score += 48;
    if (/microsoft/.test(name) && /svetlana|dmitry|dariya|natural|online/.test(name)) score += 45;
    if (/milena/.test(name)) score += /enhanced|premium/.test(name) ? 44 : 36;
    if (/katya|yuri|alisa/.test(name)) score += 35;
    if (/enhanced|premium|natural|neural|wavenet/.test(name)) score += 20;
    if (v.localService) score += 2;

    if (score > bestScore) {
      bestScore = score;
      bestVoice = v;
    }
  }

  return bestVoice;
}

export function stopBrowserSpeech(): void {
  if (activeBrowserSpeechCancel) {
    const cancel = activeBrowserSpeechCancel;
    activeBrowserSpeechCancel = null;
    try {
      cancel();
    } catch {
      // ignore
    }
  }
  if (isBrowserSpeechSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function splitTextForBrowserSpeech(text: string, maxLen = 200): string[] {
  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const segments: string[] = [];
  let remaining = cleaned;
  while (remaining.length > maxLen) {
    const windowSlice = remaining.slice(0, maxLen + 1);
    let cut = Math.max(
      windowSlice.lastIndexOf('. '),
      windowSlice.lastIndexOf('! '),
      windowSlice.lastIndexOf('? '),
      windowSlice.lastIndexOf('… '),
    );
    if (cut < 45) {
      cut = Math.max(
        windowSlice.lastIndexOf(', '),
        windowSlice.lastIndexOf('; '),
        windowSlice.lastIndexOf(': '),
        windowSlice.lastIndexOf(' — '),
      );
    }
    if (cut < 35) {
      cut = windowSlice.lastIndexOf(' ');
    }
    if (cut < 20) {
      cut = maxLen - 1;
    }
    const piece = remaining.slice(0, cut + 1).trim();
    if (piece) segments.push(piece);
    remaining = remaining.slice(cut + 1).trim();
  }
  if (remaining) {
    segments.push(remaining);
  }
  return segments;
}

export async function speakTextWithBrowserVoice(
  text: string,
  options: {
    playbackId: string;
    signal?: AbortSignal;
    keepPlayingIdOnFinish?: boolean;
    onAudioStart?: () => void;
    rate?: number;
    pitch?: number;
  },
): Promise<void> {
  if (!isBrowserSpeechSupported()) {
    throw new Error('Встроенная озвучка не поддерживается в этом браузере.');
  }
  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const segments = splitTextForBrowserSpeech(text);
  if (!segments.length) return;

  const genAtStart = playbackGeneration;
  cleanupAudioNodesOnly();

  if (activePlayingId !== options.playbackId) {
    activePlayingId = options.playbackId;
    notifyPlaybackListeners();
  }

  const clearIfOwner = () => {
    if (
      !options.keepPlayingIdOnFinish &&
      playbackGeneration === genAtStart &&
      activePlayingId === options.playbackId
    ) {
      activePlayingId = null;
      notifyPlaybackListeners();
    }
  };

  const caps = detectVoiceCapabilities();
  const synth = window.speechSynthesis;
  const preferredVoice = pickBestRussianBrowserVoice();
  let startedNotified = false;
  let cancelled = false;
  let keepAliveTimer: number | null = null;
  let chunkTimeoutTimer: number | null = null;
  let startFallbackTimer: number | null = null;
  let rejectCurrent: ((err: unknown) => void) | null = null;

  const clearTimers = () => {
    if (keepAliveTimer !== null) {
      window.clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
    if (chunkTimeoutTimer !== null) {
      window.clearTimeout(chunkTimeoutTimer);
      chunkTimeoutTimer = null;
    }
    if (startFallbackTimer !== null) {
      window.clearTimeout(startFallbackTimer);
      startFallbackTimer = null;
    }
  };

  const notifyStartedOnce = () => {
    if (startedNotified || cancelled || options.signal?.aborted || playbackGeneration !== genAtStart) {
      return;
    }
    startedNotified = true;
    if (startFallbackTimer !== null) {
      window.clearTimeout(startFallbackTimer);
      startFallbackTimer = null;
    }
    options.onAudioStart?.();
  };

  const cancelAll = () => {
    if (cancelled) return;
    cancelled = true;
    clearTimers();
    try {
      synth.cancel();
    } catch {
      // ignore
    }
    const r = rejectCurrent;
    rejectCurrent = null;
    r?.(new DOMException('Aborted', 'AbortError'));
  };

  const onAbort = () => cancelAll();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  activeBrowserSpeechCancel = cancelAll;

  try {
    // Предохраняемся от зависшей очереди в Chromium
    try {
      if (synth.speaking || synth.pending) {
        synth.cancel();
      }
    } catch {
      // ignore
    }

    // Обход ограничения ~15 сек на десктопном Chromium (на iOS/Android pause/resume не используем, чтобы не терять фразы)
    if (!caps.isMobile) {
      keepAliveTimer = window.setInterval(() => {
        if (cancelled || options.signal?.aborted || playbackGeneration !== genAtStart) return;
        try {
          if (synth.speaking && !synth.paused) {
            synth.pause();
            synth.resume();
          }
        } catch {
          // ignore
        }
      }, 8000);
    }

    startFallbackTimer = window.setTimeout(notifyStartedOnce, 280);

    for (let i = 0; i < segments.length; i++) {
      if (cancelled || options.signal?.aborted || playbackGeneration !== genAtStart) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const chunkText = segments[i];
      await new Promise<void>((resolve, reject) => {
        rejectCurrent = reject;
        let settled = false;
        const finish = (err?: unknown) => {
          if (settled) return;
          settled = true;
          rejectCurrent = null;
          if (chunkTimeoutTimer !== null) {
            window.clearTimeout(chunkTimeoutTimer);
            chunkTimeoutTimer = null;
          }
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        };

        const utter = new SpeechSynthesisUtterance(chunkText);
        utter.lang = preferredVoice?.lang || 'ru-RU';
        if (preferredVoice) {
          utter.voice = preferredVoice;
        }
        utter.rate = options.rate ?? 1.04;
        utter.pitch = options.pitch ?? 1.0;
        utter.volume = 1.0;

        utter.onstart = () => {
          notifyStartedOnce();
        };
        utter.onend = () => {
          finish();
        };
        utter.onerror = (ev) => {
          if (cancelled || options.signal?.aborted || playbackGeneration !== genAtStart) {
            finish(new DOMException('Aborted', 'AbortError'));
            return;
          }
          const reason = (ev as SpeechSynthesisErrorEvent).error;
          if (reason === 'canceled' || reason === 'interrupted') {
            finish(new DOMException('Aborted', 'AbortError'));
            return;
          }
          // На единичных сбоях движка не обрываем разговор — просто переходим к следующей фразе
          finish();
        };

        // Защита от редкого зависания системного движка речи без вызова onend
        const maxWaitMs = Math.max(12000, chunkText.length * 165);
        chunkTimeoutTimer = window.setTimeout(() => {
          try {
            synth.cancel();
          } catch {
            // ignore
          }
          finish();
        }, maxWaitMs);

        try {
          synth.speak(utter);
        } catch {
          finish();
        }
      });
    }
  } finally {
    if (activeBrowserSpeechCancel === cancelAll) {
      activeBrowserSpeechCancel = null;
    }
    clearTimers();
    options.signal?.removeEventListener('abort', onAbort);
    clearIfOwner();
  }
}

type PlaybackListener = (playingId: string | null) => void;

const playbackListeners = new Set<PlaybackListener>();

function notifyPlaybackListeners(): void {
  for (const listener of playbackListeners) {
    try {
      listener(activePlayingId);
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeTtsPlayback(listener: PlaybackListener): () => void {
  playbackListeners.add(listener);
  listener(activePlayingId);
  return () => {
    playbackListeners.delete(listener);
  };
}

export function getActiveTtsPlaybackId(): string | null {
  return activePlayingId;
}

export function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
    return sharedAudioCtx;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    sharedAudioCtx = new AudioCtx();
    masterOutputInputNode = null;
    masterOutputOwnerCtx = null;
    masterOutputAnalyser = null;
    masterOutputAnalyserData = null;
    outputContextUnlockedPulseDone = false;
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function getMicAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedMicAudioCtx && sharedMicAudioCtx.state !== 'closed') {
    return sharedMicAudioCtx;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    sharedMicAudioCtx = new AudioCtx();
    return sharedMicAudioCtx;
  } catch {
    return null;
  }
}

export function suspendMicAudioContext(): void {
  if (!sharedMicAudioCtx) return;
  try {
    if (sharedMicAudioCtx.state === 'running') {
      void sharedMicAudioCtx.suspend().catch(() => {});
    }
  } catch {
    // ignore
  }
}

export function closeMicAudioContext(): void {
  if (!sharedMicAudioCtx) return;
  try {
    if (sharedMicAudioCtx.state !== 'closed') {
      void sharedMicAudioCtx.close().catch(() => {});
    }
  } catch {
    // ignore
  }
  sharedMicAudioCtx = null;
}

function createSoftLimiterCurve(): Float32Array<ArrayBuffer> {
  // Вход в WaveShaper масштабирован на 1/3, поэтому диапазон x в [-1, 1] покрывает до ±3.0 амплитуды без жёсткого клиппинга
  const size = 4097;
  const curve = new Float32Array(new ArrayBuffer(size * 4));
  const knee = 0.72;
  const headroom = 0.27; // max = 0.72 + 0.27 = 0.990
  for (let i = 0; i < size; i++) {
    const x = (i * 2) / (size - 1) - 1;
    const u = x * 3.0;
    const absU = Math.abs(u);
    if (absU <= knee) {
      curve[i] = u;
    } else {
      const sign = u < 0 ? -1 : 1;
      curve[i] = sign * (knee + headroom * Math.tanh((absU - knee) / headroom));
    }
  }
  return curve;
}

function getMasterVoiceOutputNode(ctx: AudioContext): AudioNode {
  if (masterOutputInputNode && masterOutputOwnerCtx === ctx) {
    return masterOutputInputNode;
  }
  try {
    // 1. Убираем инфразвук (<95 Гц), который съедает запас динамика телефона без пользы для речи
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 95;
    highpass.Q.value = 0.707;

    // 2. Плотность середины (1.2 кГц, +2.0 дБ) + разборчивость и громкость речи на динамиках (2.6 кГц, +4.2 дБ)
    const warmBody = ctx.createBiquadFilter();
    warmBody.type = 'peaking';
    warmBody.frequency.value = 1200;
    warmBody.Q.value = 0.7;
    warmBody.gain.value = 2.0;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2600;
    presence.Q.value = 0.85;
    presence.gain.value = 4.2;

    // 3. Мощное усиление перед мягким компрессором (+12.5 дБ)
    const preGain = ctx.createGain();
    preGain.gain.value = 4.2;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -8.5;
    compressor.knee.value = 6;
    compressor.ratio.value = 5.5;
    compressor.attack.value = 0.002;
    compressor.release.value = 0.075;

    // 4. Громкая компенсация после компрессора (эффективный гейн 3.36x = 1.12 * 3.0 перед мягким лимитером)
    const postGain = ctx.createGain();
    postGain.gain.value = 1.12;

    const softLimiter = ctx.createWaveShaper();
    softLimiter.curve = createSoftLimiterCurve();
    softLimiter.oversample = '2x';

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.55;

    highpass.connect(warmBody);
    warmBody.connect(presence);
    presence.connect(preGain);
    preGain.connect(compressor);
    compressor.connect(postGain);
    postGain.connect(softLimiter);
    softLimiter.connect(analyser);
    analyser.connect(ctx.destination);

    masterOutputInputNode = highpass;
    masterOutputOwnerCtx = ctx;
    masterOutputAnalyser = analyser;
    masterOutputAnalyserData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    return highpass;
  } catch {
    const fallbackGain = ctx.createGain();
    fallbackGain.gain.value = 4.0;
    fallbackGain.connect(ctx.destination);
    masterOutputInputNode = fallbackGain;
    masterOutputOwnerCtx = ctx;
    masterOutputAnalyser = null;
    masterOutputAnalyserData = null;
    return fallbackGain;
  }
}

export function getVoiceOutputLevel(): number {
  if (
    !masterOutputAnalyser ||
    !masterOutputAnalyserData ||
    !sharedAudioCtx ||
    sharedAudioCtx.state !== 'running'
  ) {
    return 0;
  }
  try {
    masterOutputAnalyser.getByteTimeDomainData(masterOutputAnalyserData);
    let sumSq = 0;
    for (let i = 0; i < masterOutputAnalyserData.length; i++) {
      const norm = (masterOutputAnalyserData[i] - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / masterOutputAnalyserData.length);
    return Math.min(1, Math.max(0, (rms - 0.03) * 1.9));
  } catch {
    return 0;
  }
}

async function safeResumeAudioContext(ctx: AudioContext): Promise<boolean> {
  if (ctx.state === 'running') return true;
  try {
    await Promise.race([
      ctx.resume(),
      new Promise<void>((resolve) => window.setTimeout(resolve, 450)),
    ]);
  } catch {
    // ignore
  }
  return String(ctx.state) === 'running';
}

export async function unlockVoiceAudioOutput(prewarmMic = false): Promise<AudioContext | null> {
  const ctx = getSharedAudioContext();
  if (prewarmMic) {
    const micCtx = getMicAudioContext();
    if (micCtx && micCtx.state !== 'running') {
      void safeResumeAudioContext(micCtx);
    }
  }
  if (!ctx) return null;
  const wasNotRunning = ctx.state !== 'running';
  try {
    await safeResumeAudioContext(ctx);
    if (wasNotRunning || !outputContextUnlockedPulseDone) {
      // Короткий беззвучный импульс внутри пользовательского клика разблокирует вывод на iOS Safari
      const buffer = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start(0);
      outputContextUnlockedPulseDone = true;
    }
  } catch {
    // ignore
  }
  return ctx;
}

function cleanupAudioNodesOnly(): void {
  if (activeScheduledSources.size > 0) {
    for (const src of activeScheduledSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    activeScheduledSources.clear();
  }
  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.onended = null;
      activeHtmlAudio.onerror = null;
      activeHtmlAudio.pause();
      activeHtmlAudio.src = '';
    } catch {
      // ignore
    }
    activeHtmlAudio = null;
  }
  if (activeHtmlObjectUrl) {
    try {
      URL.revokeObjectURL(activeHtmlObjectUrl);
    } catch {
      // ignore
    }
    activeHtmlObjectUrl = null;
  }
  stopBrowserSpeech();
}

export function stopAllTtsPlayback(): void {
  playbackGeneration += 1;
  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {
      // ignore
    }
    activeAbortController = null;
  }
  cleanupAudioNodesOnly();
  if (activePlayingId !== null) {
    activePlayingId = null;
    notifyPlaybackListeners();
  }
}

export function stopTtsNodesKeepingVoiceLock(): void {
  cleanupAudioNodesOnly();
}

export async function fetchTtsWavBuffer(
  text: string,
  voiceName: VoiceName,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const cleaned = cleanTextForSpeech(text).slice(0, 3200);
  if (!cleaned) {
    throw new Error('Нет текста для озвучивания.');
  }

  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ text: cleaned, voiceName }),
  });

  if (!res.ok) {
    let errText = 'Не удалось озвучить ответ.';
    let code: string | undefined;
    let fallback: string | undefined;
    try {
      const data = (await res.json()) as { error?: string; code?: string; fallback?: string };
      if (data.error) errText = data.error;
      code = data.code;
      fallback = data.fallback;
    } catch {
      // ignore
    }
    throw new TtsApiError(errText, { code, status: res.status, fallback });
  }

  const buf = await res.arrayBuffer();
  if (buf.byteLength <= 44) {
    throw new Error('Сервер вернул пустой аудиопоток.');
  }
  return buf;
}

export function startTtsStreamFetch(
  text: string,
  voiceName: VoiceName,
  signal?: AbortSignal,
): Promise<Response> {
  const cleaned = cleanTextForSpeech(text).slice(0, 3200);
  if (!cleaned) {
    return Promise.reject(new Error('Нет текста для озвучивания.'));
  }

  return fetch('/api/tts?stream=1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ text: cleaned, voiceName }),
  });
}

export async function playTtsStreamResponse(
  responsePromise: Promise<Response>,
  options: {
    playbackId: string;
    signal?: AbortSignal;
    keepPlayingIdOnFinish?: boolean;
    preserveScheduledOnStart?: boolean;
    timeline?: TtsPlaybackTimeline;
    onAudioStart?: () => void;
  },
): Promise<void> {
  const genAtStart = playbackGeneration;
  if (!options.preserveScheduledOnStart) {
    cleanupAudioNodesOnly();
  }

  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const res = await responsePromise;
  if (options.signal?.aborted || playbackGeneration !== genAtStart) {
    throw new DOMException('Aborted', 'AbortError');
  }
  if (!res) {
    throw new TtsApiError('Не удалось подключиться к серверной озвучке.', { fallback: 'browser' });
  }

  if (!res.ok) {
    let errText = 'Не удалось озвучить ответ.';
    let code: string | undefined;
    let fallback: string | undefined;
    try {
      const data = (await res.json()) as { error?: string; code?: string; fallback?: string };
      if (data.error) errText = data.error;
      code = data.code;
      fallback = data.fallback;
    } catch {
      // ignore
    }
    throw new TtsApiError(errText, { code, status: res.status, fallback });
  }

  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  if (!ctype.includes('audio/l16') || !res.body) {
    const wavBytes = await res.arrayBuffer();
    if (wavBytes.byteLength <= 44) {
      throw new Error('Сервер вернул пустой аудиопоток.');
    }
    options.onAudioStart?.();
    await playWavArrayBuffer(wavBytes, options);
    return;
  }

  const sampleRateHeader = Number(res.headers.get('x-sample-rate') || '24000');
  const sampleRate =
    Number.isFinite(sampleRateHeader) && sampleRateHeader >= 8000 && sampleRateHeader <= 96000
      ? sampleRateHeader
      : 24000;

  const ctx = await unlockVoiceAudioOutput();
  if (options.signal?.aborted || playbackGeneration !== genAtStart) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (!ctx || ctx.state !== 'running') {
    // Fallback для редких случаев заблокированного AudioContext: собираем PCM в WAV Blob
    const pcmAll = new Uint8Array(await res.arrayBuffer());
    if (pcmAll.byteLength < 4) {
      throw new Error('Сервер вернул пустой аудиопоток.');
    }
    const wavBuffer = wrapPcmAsWav(pcmAll, sampleRate);
    options.onAudioStart?.();
    await playWavArrayBuffer(wavBuffer, options);
    return;
  }

  if (activePlayingId !== options.playbackId) {
    activePlayingId = options.playbackId;
    notifyPlaybackListeners();
  }

  const clearIfOwner = () => {
    if (
      !options.keepPlayingIdOnFinish &&
      playbackGeneration === genAtStart &&
      activePlayingId === options.playbackId
    ) {
      activePlayingId = null;
      notifyPlaybackListeners();
    }
  };

  const reader = res.body.getReader();
  let leftoverByte: number | null = null;
  const timeline = options.timeline;
  const sentenceGapSec = timeline?.hadAudioBefore ? 0.025 : 0;
  let nextStartTime =
    timeline && timeline.nextStartTime > ctx.currentTime + 0.006
      ? timeline.nextStartTime + sentenceGapSec
      : 0;
  let scheduledCount = 0;
  let startedNotified = false;
  let lastSourcePromise: Promise<void> = Promise.resolve();
  let abortRejector: ((reason?: unknown) => void) | null = null;
  let watchdogTimer: number | null = null;

  const onAbort = () => {
    if (watchdogTimer !== null) {
      window.clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
    try {
      void reader.cancel();
    } catch {
      // ignore
    }
    cleanupAudioNodesOnly();
    clearIfOwner();
    abortRejector?.(new DOMException('Aborted', 'AbortError'));
  };

  if (options.signal) {
    if (options.signal.aborted) {
      onAbort();
      throw new DOMException('Aborted', 'AbortError');
    }
    options.signal.addEventListener('abort', onAbort, { once: true });
  }

  // Если на iOS/Safari AudioContext внезапно перешёл в suspended/interrupted во время речи, мягко восстанавливаем его
  watchdogTimer = window.setInterval(() => {
    if (options.signal?.aborted || playbackGeneration !== genAtStart) {
      if (watchdogTimer !== null) {
        window.clearInterval(watchdogTimer);
        watchdogTimer = null;
      }
      return;
    }
    if (String(ctx.state) !== 'running' && ctx.state !== 'closed') {
      void ctx.resume().catch(() => {});
    }
  }, 350);

  // Адаптивный джиттер-буфер: накапливаем ~160 мс аудио перед стартом (или до 120 мс ожидания),
  // чтобы речь не заикалась и не зависала посередине фразы при скачках сети.
  const PREBUFFER_TARGET_BYTES = Math.round(sampleRate * 2 * 0.16);
  const PREBUFFER_MAX_WAIT_MS = 120;
  let prebufferChunks: Uint8Array[] = [];
  let prebufferBytes = 0;
  let prebufferStartedAt = 0;
  let prebufferFlushed = timeline?.hadAudioBefore === true;

  const flushPrebuffer = (isFinalFlush: boolean) => {
    if (prebufferFlushed || prebufferChunks.length === 0) return;
    prebufferFlushed = true;
    if (prebufferChunks.length === 1) {
      schedulePcmChunk(prebufferChunks[0], scheduledCount === 0);
    } else {
      const merged = new Uint8Array(prebufferBytes);
      let off = 0;
      for (const c of prebufferChunks) {
        merged.set(c, off);
        off += c.length;
      }
      schedulePcmChunk(merged, scheduledCount === 0);
    }
    prebufferChunks = [];
    prebufferBytes = 0;
    if (isFinalFlush && scheduledCount === 0) return;
  };

  const schedulePcmChunk = (rawChunk: Uint8Array, isVeryFirstChunkOfTurn: boolean) => {
    if (options.signal?.aborted || playbackGeneration !== genAtStart) return;

    let combined = rawChunk;
    if (leftoverByte !== null) {
      const merged = new Uint8Array(rawChunk.length + 1);
      merged[0] = leftoverByte;
      merged.set(rawChunk, 1);
      combined = merged;
      leftoverByte = null;
    }

    if (combined.length % 2 === 1) {
      leftoverByte = combined[combined.length - 1];
      combined = combined.subarray(0, combined.length - 1);
    }
    if (combined.length < 2) return;

    const sampleCount = combined.length / 2;
    const audioBuffer = ctx.createBuffer(1, sampleCount, sampleRate);
    const channel = audioBuffer.getChannelData(0);
    const view = new DataView(combined.buffer, combined.byteOffset, combined.byteLength);
    for (let i = 0; i < sampleCount; i++) {
      channel[i] = view.getInt16(i * 2, true) / 32768;
    }

    const now = ctx.currentTime;
    const hadDiscontinuity = nextStartTime === 0 || nextStartTime < now + 0.008;
    if (hadDiscontinuity) {
      // На старте хода даём 40 мс запаса; при повторной микропаузе в потоке — 60 мс подушку,
      // чтобы не было серии зависаний и рывков посреди фразы.
      nextStartTime = now + (isVeryFirstChunkOfTurn ? 0.04 : 0.06);
    }

    // Короткий мягкий fade-in (4 мс) только на старте нового потока или после микропаузы — убирает щелчки
    if (hadDiscontinuity) {
      const fadeSamples = Math.min(sampleCount, Math.round(sampleRate * 0.004));
      for (let i = 0; i < fadeSamples; i++) {
        channel[i] *= i / fadeSamples;
      }
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(getMasterVoiceOutputNode(ctx));
    activeScheduledSources.add(source);

    const startAt = nextStartTime;
    nextStartTime += audioBuffer.duration;
    if (timeline) {
      timeline.nextStartTime = nextStartTime;
      timeline.hadAudioBefore = true;
    }
    scheduledCount += 1;

    if (!startedNotified) {
      startedNotified = true;
      options.onAudioStart?.();
    }

    lastSourcePromise = new Promise<void>((resolve) => {
      source.onended = () => {
        activeScheduledSources.delete(source);
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        resolve();
      };
      try {
        source.start(startAt);
      } catch {
        activeScheduledSources.delete(source);
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        resolve();
      }
    });
  };

  try {
    await Promise.race([
      (async () => {
        while (true) {
          if (options.signal?.aborted || playbackGeneration !== genAtStart) {
            throw new DOMException('Aborted', 'AbortError');
          }
          const { done, value } = await reader.read();
          if (done) {
            flushPrebuffer(true);
            break;
          }
          if (value && value.length > 0) {
            if (!prebufferFlushed) {
              if (prebufferStartedAt === 0) prebufferStartedAt = Date.now();
              prebufferChunks.push(value);
              prebufferBytes += value.length;
              if (
                prebufferBytes >= PREBUFFER_TARGET_BYTES ||
                Date.now() - prebufferStartedAt >= PREBUFFER_MAX_WAIT_MS
              ) {
                flushPrebuffer(false);
              }
            } else {
              schedulePcmChunk(value, scheduledCount === 0);
            }
          }
        }
        if (scheduledCount === 0) {
          throw new Error('Сервер вернул пустой аудиопоток.');
        }
        const remainingAudioMs = Math.max(4500, (nextStartTime - ctx.currentTime) * 1000 + 6000);
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(tailGuard);
            resolve();
          };
          const tailGuard = window.setTimeout(finish, remainingAudioMs);
          void lastSourcePromise.then(finish, finish);
        });
      })(),
      new Promise<never>((_, reject) => {
        abortRejector = reject;
      }),
    ]);
  } finally {
    if (watchdogTimer !== null) {
      window.clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
    options.signal?.removeEventListener('abort', onAbort);
    clearIfOwner();
  }
}

function softBoostSpeechSample(u: number): number {
  const knee = 0.72;
  const headroom = 0.27;
  const absU = Math.abs(u);
  if (absU <= knee) return u;
  const sign = u < 0 ? -1 : 1;
  return sign * (knee + headroom * Math.tanh((absU - knee) / headroom));
}

function wrapPcmAsWav(pcmBytes: Uint8Array, sampleRate: number): ArrayBuffer {
  const dataSize = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const srcView = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, dataSize);
  const sampleCount = dataSize / 2;
  let prevIn = 0;
  let prevOut = 0;
  const hpAlpha = 0.975;
  for (let i = 0; i < sampleCount; i++) {
    const sample = srcView.getInt16(i * 2, true) / 32768;
    const hp = hpAlpha * (prevOut + sample - prevIn);
    prevIn = sample;
    prevOut = hp;
    const boosted = softBoostSpeechSample(hp * 6.2);
    view.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(boosted * 32767))), true);
  }
  return out;
}

function findWavDataRegion(view: DataView, byteLength: number): { offset: number; size: number } | null {
  if (byteLength < 44) return null;
  let pos = 12;
  while (pos + 8 <= byteLength) {
    const id =
      String.fromCharCode(view.getUint8(pos)) +
      String.fromCharCode(view.getUint8(pos + 1)) +
      String.fromCharCode(view.getUint8(pos + 2)) +
      String.fromCharCode(view.getUint8(pos + 3));
    const chunkSize = view.getUint32(pos + 4, true);
    if (id === 'data') {
      const dataStart = pos + 8;
      const available = Math.max(0, Math.min(chunkSize, byteLength - dataStart));
      return { offset: dataStart, size: available };
    }
    const step = 8 + chunkSize + (chunkSize % 2);
    if (step <= 8) break;
    pos += step;
  }
  return null;
}

function boostWavForHtmlAudio(wavBytes: ArrayBuffer): ArrayBuffer {
  if (wavBytes.byteLength <= 44) return wavBytes;
  const srcView = new DataView(wavBytes);
  const channels = srcView.getUint16(22, true);
  const bitsPerSample = srcView.getUint16(34, true);
  if (channels !== 1 || bitsPerSample !== 16) return wavBytes;
  const region = findWavDataRegion(srcView, wavBytes.byteLength) ?? {
    offset: 44,
    size: wavBytes.byteLength - 44,
  };
  if (region.size < 2) return wavBytes;
  const copy = wavBytes.slice(0);
  const outView = new DataView(copy);
  const sampleCount = Math.floor(region.size / 2);
  let prevIn = 0;
  let prevOut = 0;
  const hpAlpha = 0.975;
  for (let i = 0; i < sampleCount; i++) {
    const sample = outView.getInt16(region.offset + i * 2, true) / 32768;
    const hp = hpAlpha * (prevOut + sample - prevIn);
    prevIn = sample;
    prevOut = hp;
    const boosted = softBoostSpeechSample(hp * 6.2);
    outView.setInt16(
      region.offset + i * 2,
      Math.max(-32767, Math.min(32767, Math.round(boosted * 32767))),
      true,
    );
  }
  return copy;
}

export async function playWavArrayBuffer(
  wavBytes: ArrayBuffer,
  options: {
    playbackId: string;
    signal?: AbortSignal;
    keepPlayingIdOnFinish?: boolean;
  },
): Promise<void> {
  const genAtStart = playbackGeneration;
  cleanupAudioNodesOnly();

  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (activePlayingId !== options.playbackId) {
    activePlayingId = options.playbackId;
    notifyPlaybackListeners();
  }

  const clearIfOwner = () => {
    if (
      !options.keepPlayingIdOnFinish &&
      playbackGeneration === genAtStart &&
      activePlayingId === options.playbackId
    ) {
      activePlayingId = null;
      notifyPlaybackListeners();
    }
  };

  const ctx = await unlockVoiceAudioOutput();
  if (options.signal?.aborted || playbackGeneration !== genAtStart) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (ctx && ctx.state === 'running') {
    try {
      // decodeAudioData может отсоединить переданный ArrayBuffer, поэтому передаём копию
      const decoded = await ctx.decodeAudioData(wavBytes.slice(0));
      if (options.signal?.aborted || playbackGeneration !== genAtStart) {
        throw new DOMException('Aborted', 'AbortError');
      }

      await new Promise<void>((resolve, reject) => {
        const source = ctx.createBufferSource();
        source.buffer = decoded;
        source.connect(getMasterVoiceOutputNode(ctx));
        activeScheduledSources.add(source);

        const onAbort = () => {
          cleanupAudioNodesOnly();
          clearIfOwner();
          reject(new DOMException('Aborted', 'AbortError'));
        };

        if (options.signal) {
          if (options.signal.aborted) {
            onAbort();
            return;
          }
          options.signal.addEventListener('abort', onAbort, { once: true });
        }

        source.onended = () => {
          options.signal?.removeEventListener('abort', onAbort);
          activeScheduledSources.delete(source);
          try {
            source.disconnect();
          } catch {
            // ignore
          }
          clearIfOwner();
          resolve();
        };

        try {
          source.start(0);
        } catch (err) {
          options.signal?.removeEventListener('abort', onAbort);
          activeScheduledSources.delete(source);
          clearIfOwner();
          reject(err);
        }
      });
      return;
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      // Fallback ниже через HTMLAudioElement, если decodeAudioData не сработал
    }
  }

  if (options.signal?.aborted || playbackGeneration !== genAtStart) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const boostedWav = boostWavForHtmlAudio(wavBytes);
  const blob = new Blob([boostedWav], { type: 'audio/wav' });
  const objectUrl = URL.createObjectURL(blob);
  activeHtmlObjectUrl = objectUrl;

  await new Promise<void>((resolve, reject) => {
    const audio = new Audio(objectUrl);
    audio.volume = 1;
    audio.setAttribute('playsinline', 'true');
    activeHtmlAudio = audio;

    const cleanup = () => {
      options.signal?.removeEventListener('abort', onAbort);
      if (activeHtmlAudio === audio) {
        activeHtmlAudio = null;
      }
      if (activeHtmlObjectUrl === objectUrl) {
        URL.revokeObjectURL(objectUrl);
        activeHtmlObjectUrl = null;
      }
      clearIfOwner();
    };

    const onAbort = () => {
      try {
        audio.pause();
      } catch {
        // ignore
      }
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    audio.onended = () => {
      cleanup();
      resolve();
    };
    audio.onerror = () => {
      cleanup();
      reject(new Error('Ошибка воспроизведения аудио.'));
    };

    void audio.play().catch((err) => {
      cleanup();
      reject(
        err instanceof Error
          ? err
          : new Error('Браузер заблокировал воспроизведение звука.'),
      );
    });
  });
}

export async function speakSingleText(
  id: string,
  text: string,
  voiceName: VoiceName,
  options?: { engine?: VoiceTtsEngine },
): Promise<void> {
  stopAllTtsPlayback();
  const controller = new AbortController();
  activeAbortController = controller;
  const gen = playbackGeneration;

  activePlayingId = id;
  notifyPlaybackListeners();

  try {
    const cleaned = cleanTextForSpeech(text);
    if (!cleaned) {
      throw new Error('В сообщении нет текста для озвучивания.');
    }

    const forceBrowser = options?.engine === 'browser';

    if (forceBrowser && isBrowserSpeechSupported()) {
      await speakTextWithBrowserVoice(cleaned, {
        playbackId: id,
        signal: controller.signal,
      });
      return;
    }

    await unlockVoiceAudioOutput();

    // Длинные ответы из обычного чата делим на части по ~900 символов, чтобы не превышать лимит TTS
    const segments: string[] = [];
    let remaining = cleaned;
    while (remaining.length > 900) {
      let cut = remaining.lastIndexOf('. ', 900);
      if (cut < 300) cut = remaining.lastIndexOf(' ', 900);
      if (cut < 200) cut = 900;
      segments.push(remaining.slice(0, cut + 1).trim());
      remaining = remaining.slice(cut + 1).trim();
    }
    if (remaining) {
      segments.push(remaining);
    }

    let nextStreamPromise: Promise<Response> | null = startTtsStreamFetch(
      segments[0],
      voiceName,
      controller.signal,
    );

    const timeline: TtsPlaybackTimeline = { nextStartTime: 0, hadAudioBefore: false };

    for (let i = 0; i < segments.length; i++) {
      if (controller.signal.aborted || playbackGeneration !== gen) return;
      const curPromise = nextStreamPromise!;
      nextStreamPromise =
        i + 1 < segments.length
          ? startTtsStreamFetch(segments[i + 1], voiceName, controller.signal).catch(() => null as unknown as Response)
          : null;

      try {
        await playTtsStreamResponse(curPromise, {
          playbackId: id,
          signal: controller.signal,
          keepPlayingIdOnFinish: i + 1 < segments.length,
          preserveScheduledOnStart: i > 0,
          timeline,
        });
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          playbackGeneration !== gen ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          throw err;
        }
        // Резервный тихий переход, только если все серверные пулы одновременно недоступны
        if (isBrowserSpeechSupported()) {
          const restText = segments.slice(i).join(' ');
          await speakTextWithBrowserVoice(restText, {
            playbackId: id,
            signal: controller.signal,
          });
          return;
        }
        throw err;
      }
    }
  } finally {
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    if (playbackGeneration === gen && activePlayingId === id) {
      activePlayingId = null;
      notifyPlaybackListeners();
    }
  }
}

export function startGlobalVoiceSessionLock(): number {
  stopAllTtsPlayback();
  playbackGeneration += 1;
  activePlayingId = 'voice-mode';
  notifyPlaybackListeners();
  return playbackGeneration;
}

export function finishGlobalVoiceSessionLock(expectedGen?: number): void {
  if (expectedGen !== undefined && playbackGeneration !== expectedGen) {
    return;
  }
  stopAllTtsPlayback();
}

export interface PcmWavCollector {
  markSpeechStarted: () => void;
  finish: () => Blob | null;
  dispose: () => void;
}

const MAX_INLINE_WAV_BYTES = 14_500_000;

function encodeInt16SegmentsWav(
  chunks: Int16Array[],
  totalSamples: number,
  srcSampleRate: number,
  peak: number,
): Blob {
  // Keep normal phrases at full 16 kHz; automatically step down to 8 kHz for >7 min monologues
  // so 15 uninterrupted minutes fit safely under server & Gemini inline payload limits.
  let factor = 1;
  if (srcSampleRate >= 16000 && totalSamples * 2 > MAX_INLINE_WAV_BYTES) {
    factor = 2;
  }
  const targetRate = Math.max(8000, Math.round(srcSampleRate / factor));
  const outSamples = Math.max(1, Math.floor(totalSamples / factor));

  // Лёгкое выравнивание громкости для тихой речи без переусиления фонового шума
  let gain = 1;
  if (peak >= 0.005 && peak < 0.35) {
    gain = Math.min(4.2, 0.55 / peak);
  }

  const dataBytes = outSamples * 2;
  const wavBuffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(wavBuffer);
  const writeAscii = (pos: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(pos + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let writeIdx = 0;
  let pairCarry = 0;
  let hasCarry = false;
  for (let c = 0; c < chunks.length && writeIdx < outSamples; c++) {
    const seg = chunks[c];
    for (let i = 0; i < seg.length && writeIdx < outSamples; i++) {
      let norm: number;
      if (factor === 1) {
        norm = seg[i] / 32767;
      } else if (!hasCarry) {
        pairCarry = seg[i];
        hasCarry = true;
        continue;
      } else {
        norm = (pairCarry + seg[i]) * 0.5 / 32767;
        hasCarry = false;
      }
      let s = norm * gain;
      if (s > 0.96 || s < -0.96) {
        s = Math.tanh(s);
      }
      const clamped = Math.max(-1, Math.min(1, s));
      view.setInt16(44 + writeIdx * 2, Math.round(clamped * 32767), true);
      writeIdx += 1;
    }
  }

  return new Blob([wavBuffer], { type: 'audio/wav' });
}

export function createPcmWavCollector(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode,
): PcmWavCollector | null {
  if (!ctx || ctx.state === 'closed' || typeof ctx.createScriptProcessor !== 'function') {
    return null;
  }

  const srcRate = ctx.sampleRate || 48000;
  const targetRate = srcRate >= 16000 ? 16000 : Math.max(8000, Math.round(srcRate));
  const maxPreRollSamples = Math.round(targetRate * 1.4);
  const keepBeforeSpeechSamples = Math.round(targetRate * 0.55);
  // Up to 902s (15 min) per uninterrupted utterance stored as Int16 (~28.8 MB max RAM — half of Float32)
  const maxUtteranceSamples = Math.round(targetRate * 902);

  let disposed = false;
  let speechStarted = false;
  let speechStartSample = 0;
  let totalCapturedSamples = 0;

  interface PcmSegment {
    startSample: number;
    data: Int16Array;
    peak: number;
  }
  const segments: PcmSegment[] = [];
  let queuedSamples = 0;

  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const muteGain = ctx.createGain();
  muteGain.gain.value = 0;

  processor.onaudioprocess = (ev) => {
    if (disposed) return;
    const ch = ev.inputBuffer.getChannelData(0);
    if (!ch || ch.length === 0) return;

    let copy: Int16Array;
    let segPeak = 0;
    if (srcRate === targetRate) {
      copy = new Int16Array(ch.length);
      for (let i = 0; i < ch.length; i++) {
        const v = ch[i];
        const clamped = v > 1 ? 1 : v < -1 ? -1 : v;
        copy[i] = Math.round(clamped * 32767);
        const a = v < 0 ? -v : v;
        if (a > segPeak) segPeak = a;
      }
    } else {
      const ratio = srcRate / targetRate;
      const outLen = Math.max(1, Math.floor(ch.length / ratio));
      copy = new Int16Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const start = Math.floor(i * ratio);
        let end = Math.ceil((i + 1) * ratio);
        if (end <= start) end = start + 1;
        if (end > ch.length) end = ch.length;
        let sum = 0;
        const count = end - start;
        for (let j = start; j < end; j++) {
          sum += ch[j];
        }
        const v = count > 0 ? sum / count : 0;
        const clamped = v > 1 ? 1 : v < -1 ? -1 : v;
        copy[i] = Math.round(clamped * 32767);
        const a = v < 0 ? -v : v;
        if (a > segPeak) segPeak = a;
      }
    }

    segments.push({
      startSample: totalCapturedSamples,
      data: copy,
      peak: segPeak,
    });
    totalCapturedSamples += copy.length;
    queuedSamples += copy.length;

    if (!speechStarted) {
      while (segments.length > 1 && queuedSamples - segments[0].data.length > maxPreRollSamples) {
        const dropped = segments.shift()!;
        queuedSamples -= dropped.data.length;
      }
    } else if (queuedSamples > maxUtteranceSamples) {
      while (segments.length > 1 && queuedSamples > maxUtteranceSamples) {
        const dropped = segments.shift()!;
        queuedSamples -= dropped.data.length;
      }
    }
  };

  source.connect(processor);
  processor.connect(muteGain);
  muteGain.connect(ctx.destination);

  const disconnectAll = () => {
    if (disposed) return;
    disposed = true;
    processor.onaudioprocess = null;
    try {
      source.disconnect(processor);
    } catch {
      // ignore
    }
    try {
      processor.disconnect();
    } catch {
      // ignore
    }
    try {
      muteGain.disconnect();
    } catch {
      // ignore
    }
  };

  return {
    markSpeechStarted: () => {
      if (speechStarted) return;
      speechStarted = true;
      speechStartSample = Math.max(0, totalCapturedSamples - keepBeforeSpeechSamples);
      while (
        segments.length > 1 &&
        segments[0].startSample + segments[0].data.length < speechStartSample
      ) {
        const dropped = segments.shift()!;
        queuedSamples -= dropped.data.length;
      }
    },
    finish: () => {
      disconnectAll();
      if (segments.length === 0) return null;

      const selected: Int16Array[] = [];
      let selectedCount = 0;
      let peak = 0;

      for (const seg of segments) {
        if (speechStarted && seg.startSample + seg.data.length <= speechStartSample) {
          continue;
        }
        selected.push(seg.data);
        selectedCount += seg.data.length;
        if (seg.peak > peak) peak = seg.peak;
      }

      segments.length = 0;
      if (selectedCount < Math.round(targetRate * 0.12) || peak < 0.00025) {
        return null;
      }
      return encodeInt16SegmentsWav(selected, selectedCount, targetRate, peak);
    },
    dispose: () => {
      disconnectAll();
      segments.length = 0;
    },
  };
}


