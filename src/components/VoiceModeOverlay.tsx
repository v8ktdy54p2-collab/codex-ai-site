import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Hand,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  Send,
  Settings,
  Timer,
  Waves,
  X,
} from 'lucide-react';
import { VOICE_OPTIONS } from '../constants/voices';
import type { Message, VoiceName } from '../types/chat';
import {
  cleanTextForSpeech,
  createPcmWavCollector,
  detectVoiceCapabilities,
  extractSpeakableChunks,
  finishGlobalVoiceSessionLock,
  getMicAudioContext,
  getVoiceOutputLevel,
  isBrowserSpeechSupported,
  pickVoiceRecorderMimeType,
  playTtsStreamResponse,
  speakTextWithBrowserVoice,
  startGlobalVoiceSessionLock,
  startTtsStreamFetch,
  stopAllTtsPlayback,
  stopTtsNodesKeepingVoiceLock,
  suspendMicAudioContext,
  unlockVoiceAudioOutput,
  warmupBrowserVoices,
  type PcmWavCollector,
  type TtsPlaybackTimeline,
} from '../utils/voiceAudio';
import { CodexLogo } from './CodexLogo';

export type VoicePhase = 'idle' | 'listening' | 'thinking' | 'speaking' | 'paused' | 'error';

type VoicePauseMode = 'smart' | 'long' | 'manual';
const VOICE_PAUSE_MODE_KEY = 'codex_voice_pause_mode';
const readInitialPauseMode = (): VoicePauseMode => {
  try {
    const saved = window.localStorage.getItem(VOICE_PAUSE_MODE_KEY);
    if (saved === 'smart' || saved === 'long' || saved === 'manual') return saved;
  } catch {
    // ignore storage errors
  }
  return 'smart';
};

interface VoiceModeOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  voiceName: VoiceName;
  voiceInputEnabled: boolean;
  voiceOutputEnabled: boolean;
  messages: Message[];
  activeModelName: string;
  onExecuteVoiceTurn: (params: {
    userText: string;
    signal: AbortSignal;
    onDelta: (accumulatedText: string) => void;
  }) => Promise<{ assistantText: string; error?: string }>;
  onExecuteVoiceAudioTurn?: (params: {
    audioBlob: Blob;
    signal: AbortSignal;
    onUserTranscriptDelta: (accumulatedText: string) => void;
    onUserTranscriptFinal: (finalText: string) => void;
    onAssistantDelta: (accumulatedText: string) => void;
  }) => Promise<{ noSpeech?: boolean; userText: string; assistantText: string; error?: string }>;
  onOpenVoiceSettings: () => void;
}

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // ignore
    }
  }
}

function setStreamMicEnabled(stream: MediaStream | null, enabled: boolean): void {
  if (!stream) return;
  for (const track of stream.getAudioTracks()) {
    try {
      track.enabled = enabled;
    } catch {
      // ignore
    }
  }
}

function isLiveMicStream(stream: MediaStream | null): stream is MediaStream {
  if (!stream || !stream.active) return false;
  const tracks = stream.getAudioTracks();
  return tracks.length > 0 && tracks.every((t) => t.readyState === 'live');
}

function stripTrailingSpeechPunct(raw: string): string {
  return raw.trim().replace(/[\s.,!?;:…—–\-·•。！？、]+$/u, '');
}

export function VoiceModeOverlay({
  isOpen,
  onClose,
  voiceName,
  voiceInputEnabled,
  voiceOutputEnabled,
  messages,
  activeModelName,
  onExecuteVoiceTurn,
  onExecuteVoiceAudioTurn,
  onOpenVoiceSettings,
}: VoiceModeOverlayProps) {
  const capabilities = useMemo(() => detectVoiceCapabilities(), []);
  const activeVoiceOption = useMemo(
    () => VOICE_OPTIONS.find((v) => v.id === voiceName) ?? VOICE_OPTIONS[0],
    [voiceName],
  );

  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [statusDetail, setStatusDetail] = useState<string>('Подготовка голосового режима...');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [nonFatalNotice, setNonFatalNotice] = useState<string | null>(null);
  const [liveUserDraft, setLiveUserDraft] = useState<string>('');
  const [liveAssistantDraft, setLiveAssistantDraft] = useState<string>('');
  const [autoBargeIn, setAutoBargeIn] = useState<boolean>(() => capabilities.supportsAutoBargeIn);
  const [speechDetectedNow, setSpeechDetectedNow] = useState<boolean>(false);
  const [micMuted, setMicMuted] = useState<boolean>(false);
  const [pauseMode, setPauseMode] = useState<VoicePauseMode>(readInitialPauseMode);

  const mountedRef = useRef(true);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const phaseRef = useRef<VoicePhase>('idle');
  const autoBargeInRef = useRef<boolean>(autoBargeIn);
  autoBargeInRef.current = autoBargeIn;
  const micMutedRef = useRef<boolean>(false);
  const pauseModeRef = useRef<VoicePauseMode>(pauseMode);
  pauseModeRef.current = pauseMode;
  const browserVoiceSupported = useMemo(() => isBrowserSpeechSupported(), []);

  const cyclePauseMode = useCallback(() => {
    setPauseMode((prev) => {
      const next: VoicePauseMode = prev === 'smart' ? 'long' : prev === 'long' ? 'manual' : 'smart';
      try {
        window.localStorage.setItem(VOICE_PAUSE_MODE_KEY, next);
      } catch {
        // ignore storage errors
      }
      pauseModeRef.current = next;
      if (phaseRef.current === 'listening') {
        setStatusDetail(
          next === 'manual'
            ? 'Без авто-паузы — говорите сколько нужно и нажмите «Отправить фразу»'
            : next === 'long'
              ? 'Долгие паузы (3.5 с) — можно спокойно думать между фразами'
              : 'Слушаю вас — можно делать естественные паузы...',
        );
      }
      return next;
    });
  }, []);

  const sessionGenRef = useRef(0);
  const turnGenRef = useRef(0);
  const globalLockGenRef = useRef<number | null>(null);

  const micStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const markRecorderDiscardedRef = useRef<(() => void) | null>(null);
  const activeTurnAbortRef = useRef<AbortController | null>(null);

  const vadTimerRef = useRef<number | null>(null);
  const vadSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const pcmCollectorRef = useRef<PcmWavCollector | null>(null);
  const pendingFallbackBlobRef = useRef<Blob | null>(null);
  const bargeTimerRef = useRef<number | null>(null);
  const bargeSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const resumeTimerRef = useRef<number | null>(null);
  const stopSafetyTimerRef = useRef<number | null>(null);
  const consecutiveTransientErrRef = useRef(0);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);

  // Реактивная визуализация орбиты и звуковых волн через CSS-переменные (60 FPS без ре-рендеров)
  const orbStageRef = useRef<HTMLDivElement | null>(null);
  const targetAudioLevelRef = useRef(0);
  const smoothAudioLevelRef = useRef(0);

  const setPhaseSync = useCallback((next: VoicePhase) => {
    phaseRef.current = next;
    if (next !== 'listening' && next !== 'speaking') {
      targetAudioLevelRef.current = 0;
    }
    setPhase(next);
  }, []);

  const clearVadMonitor = useCallback(() => {
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (pcmCollectorRef.current) {
      pcmCollectorRef.current.dispose();
      pcmCollectorRef.current = null;
    }
    if (vadSourceRef.current) {
      try {
        vadSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      vadSourceRef.current = null;
    }
    setSpeechDetectedNow(false);
    if (phaseRef.current !== 'speaking') {
      targetAudioLevelRef.current = 0;
    }
  }, []);

  const clearBargeInMonitor = useCallback(() => {
    if (bargeTimerRef.current !== null) {
      window.clearInterval(bargeTimerRef.current);
      bargeTimerRef.current = null;
    }
    if (bargeSourceRef.current) {
      try {
        bargeSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      bargeSourceRef.current = null;
    }
  }, []);

  const clearPendingTimers = useCallback(() => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    if (stopSafetyTimerRef.current !== null) {
      window.clearTimeout(stopSafetyTimerRef.current);
      stopSafetyTimerRef.current = null;
    }
    clearVadMonitor();
    clearBargeInMonitor();
  }, [clearVadMonitor, clearBargeInMonitor]);

  const stopActiveRecorder = useCallback(
    (discard: boolean) => {
      if (discard) {
        pendingFallbackBlobRef.current = null;
        markRecorderDiscardedRef.current?.();
        markRecorderDiscardedRef.current = null;
      }
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        if (discard) {
          mediaRecorderRef.current = null;
          try {
            rec.ondataavailable = null;
            rec.onstop = null;
            rec.onerror = null;
          } catch {
            // ignore
          }
        }
        try {
          if (
            !discard &&
            !capabilities.isIos &&
            !capabilities.isSafari &&
            typeof rec.requestData === 'function'
          ) {
            try {
              rec.requestData();
            } catch {
              // ignore
            }
          }
          rec.stop();
        } catch {
          mediaRecorderRef.current = null;
        }
      } else {
        mediaRecorderRef.current = null;
      }
    },
    [capabilities.isIos, capabilities.isSafari],
  );

  const teardownHardwareAndTasks = useCallback(
    (releaseMicCompletely: boolean) => {
      turnGenRef.current += 1;
      clearPendingTimers();
      if (activeTurnAbortRef.current) {
        try {
          activeTurnAbortRef.current.abort();
        } catch {
          // ignore
        }
        activeTurnAbortRef.current = null;
      }
      // Сначала останавливаем MediaRecorder, затем освобождаем дорожки микрофона
      stopActiveRecorder(true);
      if (releaseMicCompletely) {
        stopAllTtsPlayback();
        stopMediaStream(micStreamRef.current);
        micStreamRef.current = null;
        suspendMicAudioContext();
      } else {
        stopTtsNodesKeepingVoiceLock();
        if (capabilities.isMobile || !autoBargeInRef.current) {
          stopMediaStream(micStreamRef.current);
          micStreamRef.current = null;
          suspendMicAudioContext();
        } else {
          setStreamMicEnabled(micStreamRef.current, false);
        }
      }
    },
    [clearPendingTimers, stopActiveRecorder, capabilities.isMobile],
  );

  // Плавный 60 FPS цикл обновления визуала сферы (работает как на микрофон, так и на живую речь ИИ)
  useEffect(() => {
    if (!isOpen) {
      smoothAudioLevelRef.current = 0;
      targetAudioLevelRef.current = 0;
      return;
    }

    let rafId = 0;
    const tick = (nowMs: number) => {
      const currentPhase = phaseRef.current;
      let target = targetAudioLevelRef.current;
      if (currentPhase === 'speaking') {
        const realLevel = getVoiceOutputLevel();
        const cadenceFallback =
          realLevel > 0.02
            ? realLevel
            : 0.16 + 0.1 * Math.sin(nowMs * 0.008) + 0.06 * Math.sin(nowMs * 0.019);
        target = Math.min(1, cadenceFallback);
      } else if (currentPhase === 'thinking') {
        target = 0.12 + 0.08 * Math.sin(nowMs * 0.005);
      } else if (currentPhase !== 'listening') {
        target = 0;
      }

      const prev = smoothAudioLevelRef.current;
      const alpha = target > prev ? 0.24 : 0.12;
      const next = prev + (target - prev) * alpha;
      smoothAudioLevelRef.current = next;

      const el = orbStageRef.current;
      if (el) {
        el.style.setProperty('--cx-orb-level', next.toFixed(3));
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isOpen]);

  // Если браузер приостановил AudioContext до жеста пользователя, возобновляем при любом касании внутри оверлея
  useEffect(() => {
    if (!isOpen) return;
    const resumeOnTouch = () => {
      void unlockVoiceAudioOutput(true);
    };
    window.addEventListener('pointerdown', resumeOnTouch, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', resumeOnTouch);
    };
  }, [isOpen]);

  // Автопрокрутка ленты распознанных фраз и ответов
  useEffect(() => {
    const el = transcriptScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages.length, liveUserDraft, liveAssistantDraft, phase]);

  const acquireMicStream = useCallback(async (expectedSessionGen: number): Promise<MediaStream> => {
    if (!mountedRef.current || !isOpenRef.current || sessionGenRef.current !== expectedSessionGen) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    if (isLiveMicStream(micStreamRef.current)) {
      setStreamMicEnabled(micStreamRef.current, true);
      return micStreamRef.current;
    }
    stopMediaStream(micStreamRef.current);
    micStreamRef.current = null;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    // КРИТИЧНО: если пользователь вышел из голосового режима пока getUserMedia запрашивал микрофон — сразу гасим поток
    if (!mountedRef.current || !isOpenRef.current || sessionGenRef.current !== expectedSessionGen) {
      stopMediaStream(stream);
      throw new DOMException('Cancelled', 'AbortError');
    }

    micStreamRef.current = stream;
    setStreamMicEnabled(stream, true);
    return stream;
  }, []);

  const transcribeAudioBlob = useCallback(
    async (blob: Blob, signal: AbortSignal, turnGen: number): Promise<string> => {
      if (blob.size < 240) return '';
      const formData = new FormData();
      const bType = (blob.type || '').toLowerCase();
      const ext = bType.includes('wav')
        ? 'wav'
        : bType.includes('mp4') || bType.includes('m4a') || bType.includes('aac')
          ? 'm4a'
          : bType.includes('ogg')
            ? 'ogg'
            : bType.includes('mpeg') || bType.includes('mp3')
              ? 'mp3'
              : 'webm';
      formData.append('audio', blob, `voice_turn.${ext}`);

      const res = await fetch('/api/transcribe?stream=1', {
        method: 'POST',
        signal,
        body: formData,
      });

      if (!res.ok) {
        let msg = 'Не удалось распознать речь.';
        try {
          const data = (await res.json()) as { error?: string };
          if (data.error) msg = data.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }

      const ctype = res.headers.get('content-type') || '';
      if (!ctype.includes('text/event-stream') || !res.body) {
        const data = (await res.json()) as { text?: string };
        return stripTrailingSpeechPunct(data.text || '');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let streamedRaw = '';
      let finalText: string | null = null;
      let errMsg: string | null = null;

      const parseLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith('data:')) return;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') return;
        try {
          const parsed = JSON.parse(payload) as {
            delta?: string;
            text?: string;
            error?: string;
          };
          if (parsed.error) {
            errMsg = parsed.error;
            return;
          }
          if (parsed.delta) {
            streamedRaw += parsed.delta;
            const cleanLive = stripTrailingSpeechPunct(streamedRaw);
            const upper = cleanLive.toUpperCase();
            if (
              mountedRef.current &&
              isOpenRef.current &&
              turnGenRef.current === turnGen &&
              cleanLive &&
              !'[NO_SPEECH]'.startsWith(upper) &&
              !upper.includes('[NO_SPEECH')
            ) {
              setLiveUserDraft(cleanLive);
            }
          }
          if (typeof parsed.text === 'string') {
            finalText = stripTrailingSpeechPunct(parsed.text);
          }
        } catch {
          // ignore incomplete chunk
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) parseLine(buffer);
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          parseLine(line);
        }
      }

      if (errMsg) {
        throw new Error(errMsg);
      }

      const resolved = stripTrailingSpeechPunct(finalText ?? streamedRaw);
      if (!resolved || resolved.includes('[NO_SPEECH]')) {
        return '';
      }
      return resolved;
    },
    [],
  );

  // Forward reference чтобы цикл ходов никогда не замыкал устаревшие коллбэки
  const startListeningRef = useRef<() => Promise<void>>(async () => {});

  const handleInterruptAndListen = useCallback(() => {
    if (!isOpenRef.current || !voiceInputEnabled) return;
    micMutedRef.current = false;
    setMicMuted(false);
    setErrorText(null);
    teardownHardwareAndTasks(false);
    setLiveUserDraft('');
    setLiveAssistantDraft('');
    void unlockVoiceAudioOutput(true);
    void startListeningRef.current();
  }, [voiceInputEnabled, teardownHardwareAndTasks]);

  const startPlaybackBargeInMonitor = useCallback(
    async (sessionGen: number, turnGen: number) => {
      if (
        !capabilities.supportsAutoBargeIn ||
        !autoBargeInRef.current ||
        !voiceInputEnabled ||
        micMutedRef.current ||
        !isOpenRef.current
      ) {
        return;
      }
      clearBargeInMonitor();

      const ctx = getMicAudioContext();
      if (!ctx) return;

      let stream = micStreamRef.current;
      if (!isLiveMicStream(stream)) {
        try {
          stream = await acquireMicStream(sessionGen);
        } catch {
          return;
        }
      } else {
        setStreamMicEnabled(stream, true);
      }

      if (
        !mountedRef.current ||
        !isOpenRef.current ||
        sessionGenRef.current !== sessionGen ||
        turnGenRef.current !== turnGen ||
        phaseRef.current !== 'speaking'
      ) {
        return;
      }

      try {
        if (ctx.state !== 'running') {
          await Promise.race([
            ctx.resume(),
            new Promise<void>((resolve) => window.setTimeout(resolve, 250)),
          ]);
        }
        if (
          !mountedRef.current ||
          !isOpenRef.current ||
          sessionGenRef.current !== sessionGen ||
          turnGenRef.current !== turnGen ||
          phaseRef.current !== 'speaking'
        ) {
          return;
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.25;
        source.connect(analyser);
        bargeSourceRef.current = source;

        const data = new Uint8Array(analyser.fftSize);
        const startedAt = Date.now();
        let consecutiveLoud = 0;

        bargeTimerRef.current = window.setInterval(() => {
          if (
            !mountedRef.current ||
            !isOpenRef.current ||
            sessionGenRef.current !== sessionGen ||
            turnGenRef.current !== turnGen ||
            phaseRef.current !== 'speaking' ||
            !autoBargeInRef.current ||
            micMutedRef.current
          ) {
            clearBargeInMonitor();
            return;
          }
          // Короткая задержка 520мс после старта звука, чтобы эхоподавление адаптировалось и ответ не перебивал сам себя
          if (Date.now() - startedAt < 520) {
            return;
          }

          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const norm = (data[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / data.length);
          if (rms > 0.088) {
            consecutiveLoud += 1;
            if (consecutiveLoud >= 5) {
              clearBargeInMonitor();
              handleInterruptAndListen();
            }
          } else {
            consecutiveLoud = Math.max(0, consecutiveLoud - 1);
          }
        }, 45);
      } catch {
        clearBargeInMonitor();
      }
    },
    [
      capabilities.supportsAutoBargeIn,
      voiceInputEnabled,
      clearBargeInMonitor,
      acquireMicStream,
      handleInterruptAndListen,
    ],
  );

  const processRecordedTurn = useCallback(
    async (
      audioBlob: Blob,
      sessionGen: number,
      turnGen: number,
      fallbackAudioBlob?: Blob | null,
    ) => {
      if (
        !mountedRef.current ||
        !isOpenRef.current ||
        sessionGenRef.current !== sessionGen ||
        turnGenRef.current !== turnGen
      ) {
        return;
      }

      const abortController = new AbortController();
      activeTurnAbortRef.current = abortController;
      const maxBlobSize = Math.max(audioBlob?.size ?? 0, fallbackAudioBlob?.size ?? 0);
      const estimatedTimeoutMs = Math.min(
        180000,
        Math.max(28000, 22000 + Math.ceil(maxBlobSize / 120000) * 1500),
      );
      let turnTimedOut = false;
      let turnTimeoutId: number | null = null;
      const clearTurnTimeout = () => {
        if (turnTimeoutId !== null) {
          window.clearTimeout(turnTimeoutId);
          turnTimeoutId = null;
        }
      };
      const bumpTurnTimeout = (ms = estimatedTimeoutMs) => {
        clearTurnTimeout();
        if (abortController.signal.aborted) return;
        turnTimeoutId = window.setTimeout(() => {
          turnTimeoutId = null;
          if (!abortController.signal.aborted) {
            turnTimedOut = true;
            abortController.abort(new DOMException('Voice turn timed out', 'TimeoutError'));
          }
        }, ms);
      };
      bumpTurnTimeout(estimatedTimeoutMs);

      setPhaseSync('thinking');
      setStatusDetail(onExecuteVoiceAudioTurn ? 'Слушаю смысл и готовлю ответ...' : 'Распознаю вашу фразу...');
      setLiveUserDraft('');
      setLiveAssistantDraft('');
      setErrorText(null);
      setNonFatalNotice(null);

      try {
        const usablePrimary = audioBlob && audioBlob.size >= 240 ? audioBlob : null;
        const usableBackup =
          fallbackAudioBlob && fallbackAudioBlob.size >= 240 && fallbackAudioBlob !== usablePrimary
            ? fallbackAudioBlob
            : null;
        const activeBlob = usablePrimary ?? usableBackup;

        if (!activeBlob) {
          setStatusDetail('Речь не обнаружена — слушаю снова...');
          resumeTimerRef.current = window.setTimeout(() => {
            if (
              mountedRef.current &&
              isOpenRef.current &&
              sessionGenRef.current === sessionGen &&
              turnGenRef.current === turnGen
            ) {
              void startListeningRef.current();
            }
          }, 140);
          return;
        }

        let fallbackTranscriptCandidate: string | null = null;

        // Быстрый путь: один потоковый вызов (распознавание с контекстом + мгновенный ответ + параллельный TTS)
        if (onExecuteVoiceAudioTurn) {
          const pendingSentenceTexts: string[] = [];
          const turnTimeline: TtsPlaybackTimeline = { nextStartTime: 0, hadAudioBefore: false };
          let streamFinished = false;
          const queueSignal: { wake: (() => void) | null } = { wake: null };
          const wakeWorker = () => {
            const fn = queueSignal.wake;
            queueSignal.wake = null;
            fn?.();
          };
          abortController.signal.addEventListener('abort', wakeWorker, { once: true });
          let consumedRawOffset = 0;

          const enqueueChunksFromText = (accumulatedText: string, isFinal: boolean) => {
            if (!voiceOutputEnabled) return;
            const { chunks, nextRawOffset } = extractSpeakableChunks(
              accumulatedText,
              consumedRawOffset,
              isFinal,
            );
            consumedRawOffset = nextRawOffset;
            if (chunks.length > 0) {
              for (const c of chunks) {
                pendingSentenceTexts.push(c);
              }
              wakeWorker();
            }
          };

          const runAudioTurnTtsWorker = async (): Promise<void> => {
            if (!voiceOutputEnabled) return;
            let prefetchedIndex = -1;
            let prefetchedStreamPromise: Promise<Response | null> | null = null;

            const startPrefetchIfReady = (idx: number) => {
              if (
                idx < pendingSentenceTexts.length &&
                prefetchedIndex !== idx &&
                !abortController.signal.aborted
              ) {
                prefetchedIndex = idx;
                const p = startTtsStreamFetch(
                  pendingSentenceTexts[idx],
                  voiceName,
                  abortController.signal,
                );
                // Swallow unhandled rejections if turn ends or aborts before this chunk is consumed
                prefetchedStreamPromise = p.catch(() => null);
              }
            };

            let cursor = 0;
            let bargeMonitorStarted = false;

            while (true) {
              if (
                !mountedRef.current ||
                !isOpenRef.current ||
                sessionGenRef.current !== sessionGen ||
                turnGenRef.current !== turnGen ||
                abortController.signal.aborted
              ) {
                return;
              }

              if (cursor >= pendingSentenceTexts.length) {
                if (streamFinished) {
                  break;
                }
                await new Promise<void>((resolve) => {
                  queueSignal.wake = resolve;
                });
                continue;
              }

              const chunkText = pendingSentenceTexts[cursor];

              const handleAudioStarted = () => {
                if (
                  !mountedRef.current ||
                  !isOpenRef.current ||
                  sessionGenRef.current !== sessionGen ||
                  turnGenRef.current !== turnGen ||
                  abortController.signal.aborted
                ) {
                  return;
                }
                setPhaseSync('speaking');
                setStatusDetail(
                  micMutedRef.current
                    ? `Отвечает ${activeVoiceOption.name} · микрофон выключен`
                    : `Отвечает ${activeVoiceOption.name}...`,
                );
                if (!bargeMonitorStarted && !micMutedRef.current) {
                  bargeMonitorStarted = true;
                  void startPlaybackBargeInMonitor(sessionGen, turnGen);
                }
                startPrefetchIfReady(cursor + 1);
              };

              const prefetched =
                prefetchedIndex === cursor ? await prefetchedStreamPromise : null;
              const currentStreamPromise = prefetched
                ? Promise.resolve(prefetched)
                : startTtsStreamFetch(
                    chunkText,
                    voiceName,
                    abortController.signal,
                  );

              startPrefetchIfReady(cursor + 1);

              try {
                await playTtsStreamResponse(currentStreamPromise, {
                  playbackId: 'voice-mode',
                  signal: abortController.signal,
                  keepPlayingIdOnFinish: true,
                  preserveScheduledOnStart: cursor > 0,
                  timeline: turnTimeline,
                  onAudioStart: handleAudioStarted,
                });
              } catch (ttsErr: unknown) {
                if (
                  abortController.signal.aborted ||
                  (ttsErr instanceof Error && ttsErr.name === 'AbortError')
                ) {
                  return;
                }
                // Повторная попытка тем же самым голосом (сервер сам переключится между резервными пулами Gemini)
                let recoveredWithSameVoice = false;
                try {
                  await new Promise<void>((resolve) => window.setTimeout(resolve, 350));
                  if (abortController.signal.aborted) return;
                  const retryPromise = startTtsStreamFetch(
                    chunkText,
                    voiceName,
                    abortController.signal,
                  );
                  await playTtsStreamResponse(retryPromise, {
                    playbackId: 'voice-mode',
                    signal: abortController.signal,
                    keepPlayingIdOnFinish: true,
                    preserveScheduledOnStart: cursor > 0,
                    timeline: turnTimeline,
                    onAudioStart: handleAudioStarted,
                  });
                  recoveredWithSameVoice = true;
                } catch (retryErr: unknown) {
                  if (
                    abortController.signal.aborted ||
                    (retryErr instanceof Error && retryErr.name === 'AbortError')
                  ) {
                    return;
                  }
                }

                if (!recoveredWithSameVoice && browserVoiceSupported) {
                  try {
                    await speakTextWithBrowserVoice(chunkText, {
                      playbackId: 'voice-mode',
                      signal: abortController.signal,
                      keepPlayingIdOnFinish: true,
                      onAudioStart: handleAudioStarted,
                    });
                  } catch (localErr: unknown) {
                    if (
                      abortController.signal.aborted ||
                      (localErr instanceof Error && localErr.name === 'AbortError')
                    ) {
                      return;
                    }
                  }
                }
              }

              cursor += 1;
            }
          };

          const workerPromise = runAudioTurnTtsWorker();

          let audioTurnResult = await onExecuteVoiceAudioTurn({
            audioBlob: activeBlob,
            signal: abortController.signal,
            onUserTranscriptDelta: (accumulatedTr) => {
              if (
                !mountedRef.current ||
                !isOpenRef.current ||
                sessionGenRef.current !== sessionGen ||
                turnGenRef.current !== turnGen ||
                abortController.signal.aborted
              ) {
                return;
              }
              bumpTurnTimeout(24000);
              setLiveUserDraft(accumulatedTr);
            },
            onUserTranscriptFinal: (finalTr) => {
              if (
                !mountedRef.current ||
                !isOpenRef.current ||
                sessionGenRef.current !== sessionGen ||
                turnGenRef.current !== turnGen ||
                abortController.signal.aborted
              ) {
                return;
              }
              bumpTurnTimeout(24000);
              setLiveUserDraft(finalTr);
              setStatusDetail('Codex AI отвечает...');
            },
            onAssistantDelta: (accumulated) => {
              if (
                !mountedRef.current ||
                !isOpenRef.current ||
                sessionGenRef.current !== sessionGen ||
                turnGenRef.current !== turnGen ||
                abortController.signal.aborted
              ) {
                return;
              }
              bumpTurnTimeout(24000);
              setLiveAssistantDraft(accumulated);
              enqueueChunksFromText(accumulated, false);
            },
          });

          // Если основной аудио-формат отклонился (не из-за тишины или лимита) и есть резервный WAV/Blob — пробуем его один раз
          if (
            audioTurnResult.error &&
            !audioTurnResult.noSpeech &&
            !audioTurnResult.userText &&
            !/лимит|слишком много|ключ|остановлено разработчиком|429/i.test(audioTurnResult.error) &&
            usableBackup &&
            activeBlob !== usableBackup &&
            !abortController.signal.aborted &&
            mountedRef.current &&
            isOpenRef.current &&
            sessionGenRef.current === sessionGen &&
            turnGenRef.current === turnGen
          ) {
            audioTurnResult = await onExecuteVoiceAudioTurn({
              audioBlob: usableBackup,
              signal: abortController.signal,
              onUserTranscriptDelta: (accumulatedTr) => {
                if (
                  !mountedRef.current ||
                  !isOpenRef.current ||
                  sessionGenRef.current !== sessionGen ||
                  turnGenRef.current !== turnGen ||
                  abortController.signal.aborted
                ) {
                  return;
                }
                setLiveUserDraft(accumulatedTr);
              },
              onUserTranscriptFinal: (finalTr) => {
                if (
                  !mountedRef.current ||
                  !isOpenRef.current ||
                  sessionGenRef.current !== sessionGen ||
                  turnGenRef.current !== turnGen ||
                  abortController.signal.aborted
                ) {
                  return;
                }
                setLiveUserDraft(finalTr);
                setStatusDetail('Codex AI отвечает...');
              },
              onAssistantDelta: (accumulated) => {
                if (
                  !mountedRef.current ||
                  !isOpenRef.current ||
                  sessionGenRef.current !== sessionGen ||
                  turnGenRef.current !== turnGen ||
                  abortController.signal.aborted
                ) {
                  return;
                }
                setLiveAssistantDraft(accumulated);
                enqueueChunksFromText(accumulated, false);
              },
            });
          }

          if (
            !mountedRef.current ||
            !isOpenRef.current ||
            sessionGenRef.current !== sessionGen ||
            turnGenRef.current !== turnGen ||
            abortController.signal.aborted
          ) {
            streamFinished = true;
            wakeWorker();
            return;
          }

          if (audioTurnResult.noSpeech) {
            streamFinished = true;
            wakeWorker();
            await workerPromise;
            setStatusDetail('Речь не обнаружена — слушаю снова...');
            resumeTimerRef.current = window.setTimeout(() => {
              if (
                mountedRef.current &&
                isOpenRef.current &&
                sessionGenRef.current === sessionGen &&
                turnGenRef.current === turnGen
              ) {
                void startListeningRef.current();
              }
            }, capabilities.isIos ? 240 : 140);
            return;
          }

          if (audioTurnResult.error) {
            const canTryTwoStep =
              !audioTurnResult.userText &&
              !/лимит|слишком много|ключ|остановлено разработчиком|429/i.test(
                audioTurnResult.error,
              );
            if (canTryTwoStep) {
              try {
                const tr = await transcribeAudioBlob(
                  usableBackup ?? activeBlob,
                  abortController.signal,
                  turnGen,
                );
                if (tr) {
                  fallbackTranscriptCandidate = tr;
                }
              } catch {
                // fallback below will show error cleanly
              }
            }

            if (fallbackTranscriptCandidate === null) {
              streamFinished = true;
              clearTurnTimeout();
              wakeWorker();
              stopTtsNodesKeepingVoiceLock();
              clearBargeInMonitor();
              const isFatalErr = /лимит|ключ|остановлено разработчиком|запрещ|микрофон/i.test(
                audioTurnResult.error,
              );
              if (!isFatalErr && consecutiveTransientErrRef.current < 5 && voiceInputEnabled && !micMutedRef.current) {
                consecutiveTransientErrRef.current += 1;
                const retryDelayMs = Math.min(3000, 900 + consecutiveTransientErrRef.current * 400);
                setNonFatalNotice('Связь на секунду прервалась — слушаю дальше...');
                setStatusDetail('Восстанавливаю диалог...');
                setPhaseSync('thinking');
                resumeTimerRef.current = window.setTimeout(() => {
                  if (
                    mountedRef.current &&
                    isOpenRef.current &&
                    sessionGenRef.current === sessionGen &&
                    turnGenRef.current === turnGen &&
                    !micMutedRef.current
                  ) {
                    void startListeningRef.current();
                  }
                }, retryDelayMs);
                return;
              }
              setErrorText(audioTurnResult.error);
              setPhaseSync('error');
              setStatusDetail('Не удалось получить ответ');
              return;
            }
          }

          if (fallbackTranscriptCandidate === null) {
            consecutiveTransientErrRef.current = 0;
            if (audioTurnResult.assistantText) {
              setLiveAssistantDraft(audioTurnResult.assistantText);
              enqueueChunksFromText(audioTurnResult.assistantText, true);
            }
            streamFinished = true;
            clearTurnTimeout();
            wakeWorker();

            await workerPromise;
            clearBargeInMonitor();

            if (
              !mountedRef.current ||
              !isOpenRef.current ||
              sessionGenRef.current !== sessionGen ||
              turnGenRef.current !== turnGen ||
              abortController.signal.aborted
            ) {
              return;
            }

            if (!voiceInputEnabled) {
              setPhaseSync('paused');
              setStatusDetail('Голосовой ввод отключён в настройках.');
            } else if (micMutedRef.current) {
              setPhaseSync('paused');
              setStatusDetail('Микрофон выключен — Codex AI вас не слышит.');
            } else {
              setPhaseSync('thinking');
              setStatusDetail('Готов слушать следующую фразу...');
              const resumeDelay = voiceOutputEnabled
                ? capabilities.isIos
                  ? 180
                  : capabilities.isMobile
                    ? 100
                    : 30
                : 350;
              resumeTimerRef.current = window.setTimeout(() => {
                if (
                  mountedRef.current &&
                  isOpenRef.current &&
                  sessionGenRef.current === sessionGen &&
                  turnGenRef.current === turnGen &&
                  !micMutedRef.current
                ) {
                  void startListeningRef.current();
                }
              }, resumeDelay);
            }
            return;
          }

          // Завершаем воркер первого шага и переходим на двухшаговый запасной маршрут ниже
          streamFinished = true;
          wakeWorker();
          await workerPromise;
        }

        let recognized = fallbackTranscriptCandidate ?? '';
        if (!recognized) {
          try {
            recognized = await transcribeAudioBlob(activeBlob, abortController.signal, turnGen);
          } catch (firstTrErr: unknown) {
            if (
              abortController.signal.aborted ||
              (firstTrErr instanceof Error && firstTrErr.name === 'AbortError')
            ) {
              return;
            }
            const msg = firstTrErr instanceof Error ? firstTrErr.message : '';
            if (!/лимит|запрещ|ключ|остановлено|429/i.test(msg)) {
              recognized = await transcribeAudioBlob(
                usableBackup ?? activeBlob,
                abortController.signal,
                turnGen,
              );
            } else {
              throw firstTrErr;
            }
          }
        }
        if (
          !mountedRef.current ||
          !isOpenRef.current ||
          sessionGenRef.current !== sessionGen ||
          turnGenRef.current !== turnGen ||
          abortController.signal.aborted
        ) {
          return;
        }

        if (!recognized) {
          setStatusDetail('Речь не обнаружена — слушаю снова...');
          resumeTimerRef.current = window.setTimeout(() => {
            if (
              mountedRef.current &&
              isOpenRef.current &&
              sessionGenRef.current === sessionGen &&
              turnGenRef.current === turnGen
            ) {
              void startListeningRef.current();
            }
          }, 90);
          return;
        }

        setLiveUserDraft(recognized);
        setStatusDetail('Codex AI формирует ответ...');

        // Очередь озвучивания предложений параллельно потоковому ответу ИИ на единой шкале AudioContext
        const pendingSentenceTexts: string[] = [];
        const prefetchedMap = new Map<number, Promise<Response | null>>();
        const PREFETCH_LOOKAHEAD = 2;
        const turnTimeline: TtsPlaybackTimeline = { nextStartTime: 0, hadAudioBefore: false };
        let streamFinished = false;
        let currentCursor = 0;
        const queueSignal: { wake: (() => void) | null } = { wake: null };

        const fillPrefetchWindow = (fromCursor: number) => {
          if (!voiceOutputEnabled || abortController.signal.aborted) return;
          const endIdx = Math.min(pendingSentenceTexts.length, fromCursor + PREFETCH_LOOKAHEAD + 1);
          for (let i = fromCursor; i < endIdx; i++) {
            if (!prefetchedMap.has(i)) {
              const p = startTtsStreamFetch(
                pendingSentenceTexts[i],
                voiceName,
                abortController.signal,
              ).catch(() => null);
              prefetchedMap.set(i, p);
            }
          }
        };

        const wakeWorker = () => {
          fillPrefetchWindow(currentCursor);
          const fn = queueSignal.wake;
          queueSignal.wake = null;
          fn?.();
        };
        abortController.signal.addEventListener('abort', wakeWorker, { once: true });
        let consumedRawOffset = 0;

        const enqueueChunksFromText = (accumulatedText: string, isFinal: boolean) => {
          if (!voiceOutputEnabled) return;
          const { chunks, nextRawOffset } = extractSpeakableChunks(
            accumulatedText,
            consumedRawOffset,
            isFinal,
          );
          consumedRawOffset = nextRawOffset;
          if (chunks.length > 0) {
            for (const c of chunks) {
              pendingSentenceTexts.push(c);
            }
            wakeWorker();
          }
        };

        const runTtsQueueWorker = async (): Promise<void> => {
          if (!voiceOutputEnabled) return;
          let bargeMonitorStarted = false;

          while (true) {
            if (
              !mountedRef.current ||
              !isOpenRef.current ||
              sessionGenRef.current !== sessionGen ||
              turnGenRef.current !== turnGen ||
              abortController.signal.aborted
            ) {
              return;
            }

            if (currentCursor >= pendingSentenceTexts.length) {
              if (streamFinished) {
                break;
              }
              await new Promise<void>((resolve) => {
                queueSignal.wake = resolve;
              });
              continue;
            }

            const cursor = currentCursor;
            const chunkText = pendingSentenceTexts[cursor];

            // Мгновенно запускаем предзагрузку следующих 2 предложений, пока текущее стримится и звучит
            fillPrefetchWindow(cursor);

            const handleAudioStarted = () => {
              if (
                !mountedRef.current ||
                !isOpenRef.current ||
                sessionGenRef.current !== sessionGen ||
                turnGenRef.current !== turnGen ||
                abortController.signal.aborted
              ) {
                return;
              }
              setPhaseSync('speaking');
              setStatusDetail(
                micMutedRef.current
                  ? `Отвечает ${activeVoiceOption.name} · микрофон выключен`
                  : `Отвечает ${activeVoiceOption.name}...`,
              );
              if (!bargeMonitorStarted && !micMutedRef.current) {
                bargeMonitorStarted = true;
                void startPlaybackBargeInMonitor(sessionGen, turnGen);
              }
              fillPrefetchWindow(cursor + 1);
            };

            const existingPrefetch = prefetchedMap.get(cursor);
            prefetchedMap.delete(cursor);
            const prefetched = existingPrefetch ? await existingPrefetch : null;
            const currentStreamPromise = prefetched
              ? Promise.resolve(prefetched)
              : startTtsStreamFetch(
                  chunkText,
                  voiceName,
                  abortController.signal,
                );

            fillPrefetchWindow(cursor + 1);

            try {
              await playTtsStreamResponse(currentStreamPromise, {
                playbackId: 'voice-mode',
                signal: abortController.signal,
                keepPlayingIdOnFinish: true,
                preserveScheduledOnStart: cursor > 0,
                timeline: turnTimeline,
                onAudioStart: handleAudioStarted,
              });
            } catch (ttsErr: unknown) {
              if (
                abortController.signal.aborted ||
                (ttsErr instanceof Error && ttsErr.name === 'AbortError')
              ) {
                return;
              }
              let recoveredWithSameVoice = false;
              try {
                await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
                if (abortController.signal.aborted) return;
                const retryPromise = startTtsStreamFetch(
                  chunkText,
                  voiceName,
                  abortController.signal,
                );
                await playTtsStreamResponse(retryPromise, {
                  playbackId: 'voice-mode',
                  signal: abortController.signal,
                  keepPlayingIdOnFinish: true,
                  preserveScheduledOnStart: cursor > 0,
                  timeline: turnTimeline,
                  onAudioStart: handleAudioStarted,
                });
                recoveredWithSameVoice = true;
              } catch (retryErr: unknown) {
                if (
                  abortController.signal.aborted ||
                  (retryErr instanceof Error && retryErr.name === 'AbortError')
                ) {
                  return;
                }
              }

              if (!recoveredWithSameVoice && browserVoiceSupported) {
                try {
                  await speakTextWithBrowserVoice(chunkText, {
                    playbackId: 'voice-mode',
                    signal: abortController.signal,
                    keepPlayingIdOnFinish: true,
                    onAudioStart: handleAudioStarted,
                  });
                } catch (localErr: unknown) {
                  if (
                    abortController.signal.aborted ||
                    (localErr instanceof Error && localErr.name === 'AbortError')
                  ) {
                    return;
                  }
                }
              }
            }

            currentCursor += 1;
          }
        };

        const workerPromise = runTtsQueueWorker();

        const turnResult = await onExecuteVoiceTurn({
          userText: recognized,
          signal: abortController.signal,
          onDelta: (accumulated) => {
            if (
              !mountedRef.current ||
              !isOpenRef.current ||
              sessionGenRef.current !== sessionGen ||
              turnGenRef.current !== turnGen ||
              abortController.signal.aborted
            ) {
              return;
            }
            setLiveAssistantDraft(accumulated);
            enqueueChunksFromText(accumulated, false);
          },
        });

        if (
          !mountedRef.current ||
          !isOpenRef.current ||
          sessionGenRef.current !== sessionGen ||
          turnGenRef.current !== turnGen ||
          abortController.signal.aborted
        ) {
          streamFinished = true;
          wakeWorker();
          return;
        }

        if (turnResult.error) {
          streamFinished = true;
          wakeWorker();
          stopTtsNodesKeepingVoiceLock();
          clearBargeInMonitor();
          setErrorText(turnResult.error);
          setPhaseSync('error');
          setStatusDetail('Не удалось получить ответ');
          return;
        }

        if (turnResult.assistantText) {
          setLiveAssistantDraft(turnResult.assistantText);
          enqueueChunksFromText(turnResult.assistantText, true);
        }
        streamFinished = true;
        wakeWorker();

        await workerPromise;
        clearBargeInMonitor();

        if (
          !mountedRef.current ||
          !isOpenRef.current ||
          sessionGenRef.current !== sessionGen ||
          turnGenRef.current !== turnGen ||
          abortController.signal.aborted
        ) {
          return;
        }

        // Мгновенный переход обратно к слушанию следующей реплики пользователя
        if (!voiceInputEnabled) {
          setPhaseSync('paused');
          setStatusDetail('Голосовой ввод отключён в настройках.');
        } else if (micMutedRef.current) {
          setPhaseSync('paused');
          setStatusDetail('Микрофон выключен — Codex AI вас не слышит.');
        } else {
          setPhaseSync('thinking');
          setStatusDetail('Готов слушать следующую фразу...');
          const resumeDelay = voiceOutputEnabled
            ? capabilities.isIos
              ? 180
              : capabilities.isMobile
                ? 100
                : 40
            : 400;
          resumeTimerRef.current = window.setTimeout(() => {
            if (
              mountedRef.current &&
              isOpenRef.current &&
              sessionGenRef.current === sessionGen &&
              turnGenRef.current === turnGen &&
              !micMutedRef.current
            ) {
              void startListeningRef.current();
            }
          }, resumeDelay);
        }
      } catch (err: unknown) {
        if (turnTimedOut) {
          if (
            mountedRef.current &&
            isOpenRef.current &&
            sessionGenRef.current === sessionGen &&
            turnGenRef.current === turnGen
          ) {
            stopTtsNodesKeepingVoiceLock();
            clearBargeInMonitor();
            setErrorText('Ответ занял слишком много времени. Попробуйте сказать фразу ещё раз.');
            setPhaseSync('error');
            setStatusDetail('Время ожидания истекло');
          }
          return;
        }
        if (
          abortController.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        if (
          !mountedRef.current ||
          !isOpenRef.current ||
          sessionGenRef.current !== sessionGen ||
          turnGenRef.current !== turnGen
        ) {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Произошла ошибка во время голосового диалога.';
        setErrorText(message);
        setPhaseSync('error');
        setStatusDetail('Ошибка голосового диалога');
      } finally {
        clearTurnTimeout();
        if (activeTurnAbortRef.current === abortController) {
          activeTurnAbortRef.current = null;
        }
      }
    },
    [
      setPhaseSync,
      transcribeAudioBlob,
      voiceOutputEnabled,
      voiceName,
      activeVoiceOption.name,
      onExecuteVoiceTurn,
      onExecuteVoiceAudioTurn,
      startPlaybackBargeInMonitor,
      clearBargeInMonitor,
      voiceInputEnabled,
      capabilities.isIos,
      capabilities.isMobile,
    ],
  );

  const commitCurrentListeningUtterance = useCallback(() => {
    if (phaseRef.current !== 'listening') return;
    const pcmWavBlob = pcmCollectorRef.current?.finish() ?? null;
    pcmCollectorRef.current = null;
    clearVadMonitor();

    const rec = mediaRecorderRef.current;
    const activeSessionGen = sessionGenRef.current;
    const activeTurnGen = turnGenRef.current;

    // На iOS / Safari чистый 16 кГц PCM WAV надёжнее MP4-контейнера MediaRecorder на 2+ вопросах
    if ((capabilities.isIos || capabilities.isSafari) && pcmWavBlob && pcmWavBlob.size >= 3800) {
      stopActiveRecorder(true);
      if (capabilities.isMobile || !autoBargeInRef.current) {
        stopMediaStream(micStreamRef.current);
        micStreamRef.current = null;
        suspendMicAudioContext();
      } else {
        setStreamMicEnabled(micStreamRef.current, false);
      }
      void processRecordedTurn(pcmWavBlob, activeSessionGen, activeTurnGen, null);
      return;
    }

    if (rec && rec.state !== 'inactive') {
      pendingFallbackBlobRef.current = pcmWavBlob;
      setPhaseSync('thinking');
      setStatusDetail('Обрабатываю фразу...');
      if (stopSafetyTimerRef.current !== null) {
        window.clearTimeout(stopSafetyTimerRef.current);
      }
      // Защита от зависания, если браузер не вызвал onstop после остановки рекордера
      stopSafetyTimerRef.current = window.setTimeout(() => {
        stopSafetyTimerRef.current = null;
        if (
          mountedRef.current &&
          isOpenRef.current &&
          sessionGenRef.current === activeSessionGen &&
          turnGenRef.current === activeTurnGen &&
          mediaRecorderRef.current === rec
        ) {
          const fallback = pendingFallbackBlobRef.current;
          pendingFallbackBlobRef.current = null;
          mediaRecorderRef.current = null;
          if (capabilities.isMobile || !autoBargeInRef.current) {
            stopMediaStream(micStreamRef.current);
            micStreamRef.current = null;
            suspendMicAudioContext();
          } else {
            setStreamMicEnabled(micStreamRef.current, false);
          }
          if (fallback && fallback.size >= 3800) {
            void processRecordedTurn(fallback, activeSessionGen, activeTurnGen, null);
          } else {
            void startListeningRef.current();
          }
        }
      }, 550);

      try {
        if (!capabilities.isIos && !capabilities.isSafari && typeof rec.requestData === 'function') {
          try {
            rec.requestData();
          } catch {
            // ignore
          }
        }
        rec.stop();
      } catch {
        if (stopSafetyTimerRef.current !== null) {
          window.clearTimeout(stopSafetyTimerRef.current);
          stopSafetyTimerRef.current = null;
        }
        const fallback = pendingFallbackBlobRef.current;
        pendingFallbackBlobRef.current = null;
        mediaRecorderRef.current = null;
        if (fallback && fallback.size >= 3800) {
          void processRecordedTurn(fallback, activeSessionGen, activeTurnGen, null);
        } else {
          void startListeningRef.current();
        }
      }
    } else if (pcmWavBlob && pcmWavBlob.size >= 3800) {
      mediaRecorderRef.current = null;
      if (capabilities.isMobile || !autoBargeInRef.current) {
        stopMediaStream(micStreamRef.current);
        micStreamRef.current = null;
        suspendMicAudioContext();
      } else {
        setStreamMicEnabled(micStreamRef.current, false);
      }
      void processRecordedTurn(pcmWavBlob, activeSessionGen, activeTurnGen, null);
    } else {
      mediaRecorderRef.current = null;
      void startListeningRef.current();
    }
  }, [
    clearVadMonitor,
    setPhaseSync,
    capabilities.isIos,
    capabilities.isSafari,
    capabilities.isMobile,
    stopActiveRecorder,
    processRecordedTurn,
  ]);

  const startListening = useCallback(async () => {
    const sessionGen = sessionGenRef.current;
    if (!mountedRef.current || !isOpenRef.current) return;

    if (!capabilities.hasMediaRecorder && !capabilities.hasAudioContext) {
      setErrorText(
        'Ваш браузер не поддерживает запись аудио. Попробуйте открыть сайт в Chrome, Edge или Safari.',
      );
      setPhaseSync('error');
      setStatusDetail('Браузер не поддерживается');
      return;
    }

    if (!voiceInputEnabled) {
      setPhaseSync('paused');
      setStatusDetail('Голосовой ввод отключён в настройках.');
      return;
    }

    clearPendingTimers();
    stopActiveRecorder(true);
    stopTtsNodesKeepingVoiceLock();

    const turnGen = ++turnGenRef.current;
    setErrorText(null);
    setLiveUserDraft('');

    let stream: MediaStream;
    try {
      stream = await acquireMicStream(sessionGen);
    } catch (err: unknown) {
      if (
        (err instanceof Error && err.name === 'AbortError') ||
        !mountedRef.current ||
        !isOpenRef.current ||
        sessionGenRef.current !== sessionGen ||
        turnGenRef.current !== turnGen
      ) {
        return;
      }
      const errName =
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setErrorText(
          'Доступ к микрофону запрещён. Разрешите использование микрофона в настройках браузера и нажмите «Повторить».',
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setErrorText('Микрофон не найден. Подключите микрофон и попробуйте снова.');
      } else {
        setErrorText('Не удалось включить микрофон. Проверьте разрешения устройства.');
      }
      setPhaseSync('error');
      setStatusDetail('Нет доступа к микрофону');
      return;
    }

    if (
      !mountedRef.current ||
      !isOpenRef.current ||
      sessionGenRef.current !== sessionGen ||
      turnGenRef.current !== turnGen
    ) {
      if (micStreamRef.current !== stream) {
        stopMediaStream(stream);
      }
      return;
    }

    // Заранее возобновляем Mic AudioContext до старта анализатора и записи PCM
    const ctx = getMicAudioContext();
    if (ctx && ctx.state !== 'running') {
      try {
        await Promise.race([
          ctx.resume(),
          new Promise<void>((resolve) => window.setTimeout(resolve, 420)),
        ]);
      } catch {
        // ignore
      }
    }

    if (
      !mountedRef.current ||
      !isOpenRef.current ||
      sessionGenRef.current !== sessionGen ||
      turnGenRef.current !== turnGen
    ) {
      if (micStreamRef.current !== stream) {
        stopMediaStream(stream);
      }
      return;
    }

    if (capabilities.hasMediaRecorder) {
      const mimeType = pickVoiceRecorderMimeType();
      const useSinglePassContainer = capabilities.isIos || capabilities.isSafari;
      let recorder: MediaRecorder | null = null;
      try {
        recorder = mimeType
          ? new MediaRecorder(
              stream,
              useSinglePassContainer ? { mimeType } : { mimeType, audioBitsPerSecond: 32000 },
            )
          : new MediaRecorder(stream, useSinglePassContainer ? undefined : { audioBitsPerSecond: 32000 });
      } catch {
        try {
          recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        } catch {
          recorder = null;
        }
      }

      if (recorder) {
        const localChunks: Blob[] = [];
        let isRecorderDiscarded = false;
        markRecorderDiscardedRef.current = () => {
          isRecorderDiscarded = true;
        };
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (!isRecorderDiscarded && ev.data && ev.data.size > 0) {
            localChunks.push(ev.data);
          }
        };

        recorder.onstop = () => {
          if (stopSafetyTimerRef.current !== null) {
            window.clearTimeout(stopSafetyTimerRef.current);
            stopSafetyTimerRef.current = null;
          }
          const isCurrentTurn =
            mountedRef.current &&
            isOpenRef.current &&
            sessionGenRef.current === sessionGen &&
            turnGenRef.current === turnGen;

          if (isCurrentTurn) {
            clearVadMonitor();
          }
          const fallbackWav = pendingFallbackBlobRef.current;
          pendingFallbackBlobRef.current = null;

          const chunks = localChunks.splice(0, localChunks.length);
          if (mediaRecorderRef.current === recorder) {
            mediaRecorderRef.current = null;
          }
          const recMime = recorder.mimeType || mimeType || 'audio/webm';

          if (isCurrentTurn && !isRecorderDiscarded) {
            if (capabilities.isMobile || !autoBargeInRef.current) {
              if (micStreamRef.current === stream) {
                stopMediaStream(stream);
                micStreamRef.current = null;
              }
              suspendMicAudioContext();
            } else if (micStreamRef.current === stream) {
              setStreamMicEnabled(stream, false);
            }
          } else if (micStreamRef.current !== stream) {
            stopMediaStream(stream);
          }

          if (isRecorderDiscarded || !isCurrentTurn) {
            return;
          }

          const recBlob = new Blob(chunks, { type: recMime });
          const hasValidWavBackup = Boolean(fallbackWav && fallbackWav.size >= 3800);
          const primaryBlob =
            recBlob.size >= (hasValidWavBackup ? 1600 : 400)
              ? recBlob
              : hasValidWavBackup
                ? fallbackWav!
                : recBlob;
          const backupBlob = primaryBlob === recBlob ? fallbackWav : null;
          void processRecordedTurn(primaryBlob, sessionGen, turnGen, backupBlob);
        };

        recorder.onerror = () => {
          if (mediaRecorderRef.current === recorder) {
            mediaRecorderRef.current = null;
          }
          if (
            isRecorderDiscarded ||
            !mountedRef.current ||
            !isOpenRef.current ||
            sessionGenRef.current !== sessionGen ||
            turnGenRef.current !== turnGen
          ) {
            return;
          }
          const fallbackWav = pendingFallbackBlobRef.current ?? pcmCollectorRef.current?.finish() ?? null;
          pendingFallbackBlobRef.current = null;
          pcmCollectorRef.current = null;
          if (fallbackWav && fallbackWav.size >= 3800) {
            clearVadMonitor();
            if (capabilities.isMobile || !autoBargeInRef.current) {
              stopMediaStream(stream);
              if (micStreamRef.current === stream) micStreamRef.current = null;
              suspendMicAudioContext();
            }
            void processRecordedTurn(fallbackWav, sessionGen, turnGen, null);
            return;
          }
          clearVadMonitor();
          setErrorText('Ошибка записи звука с микрофона.');
          setPhaseSync('error');
          setStatusDetail('Ошибка микрофона');
        };

        // Без 100мс timeslice на iOS/Safari, чтобы не ломать MP4-контейнер со 2-й фразы
        recorder.start(useSinglePassContainer ? undefined : 100);
      }
    }

    setPhaseSync('listening');
    setStatusDetail(
      pauseModeRef.current === 'manual'
        ? 'Без авто-паузы — говорите сколько нужно и нажмите «Отправить фразу»'
        : pauseModeRef.current === 'long'
          ? 'Долгие паузы (3.5 с) — можно спокойно думать между фразами'
          : 'Слушаю вас — можно делать естественные паузы...',
    );

    // Запускаем анализатор уровня звука и параллельный PCM->WAV сборщик в Mic AudioContext
    if (ctx) {
      try {
        if (ctx.state !== 'running') {
          await Promise.race([
            ctx.resume(),
            new Promise<void>((resolve) => window.setTimeout(resolve, 300)),
          ]);
        }
        if (
          !mountedRef.current ||
          !isOpenRef.current ||
          sessionGenRef.current !== sessionGen ||
          turnGenRef.current !== turnGen ||
          phaseRef.current !== 'listening'
        ) {
          return;
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.25;
        source.connect(analyser);
        vadSourceRef.current = source;

        try {
          pcmCollectorRef.current = createPcmWavCollector(ctx, source);
        } catch {
          pcmCollectorRef.current = null;
        }

        const buffer = new Uint8Array(analyser.fftSize);
        const startTime = Date.now();
        let noiseFloor = 0.008;
        let speechFrames = 0;
        let hasSpoken = false;
        let firstSpeechAt = 0;
        let lastSpeechAt = 0;
        let triggeringStop = false;

        vadTimerRef.current = window.setInterval(() => {
          if (
            triggeringStop ||
            !mountedRef.current ||
            !isOpenRef.current ||
            sessionGenRef.current !== sessionGen ||
            turnGenRef.current !== turnGen ||
            phaseRef.current !== 'listening'
          ) {
            return;
          }

          if (String(ctx.state) !== 'running' && ctx.state !== 'closed') {
            void ctx.resume().catch(() => {});
          }

          analyser.getByteTimeDomainData(buffer);
          let sumSq = 0;
          for (let i = 0; i < buffer.length; i++) {
            const norm = (buffer[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / buffer.length);
          const now = Date.now();

          targetAudioLevelRef.current = Math.min(1, rms * 6.0);

          // Быстрая калибровка фонового шума комнаты за 120 мс с ограничением потолка, чтобы не терять тихую речь
          if (!hasSpoken && now - startTime < 120) {
            noiseFloor = Math.min(0.022, Math.max(0.004, noiseFloor * 0.65 + rms * 1.3 * 0.35));
            return;
          }

          // Если мобильный ОС неожиданно сбросил микрофон (звонок, Bluetooth), мягко перезапускаем запись
          const audioTracks = stream.getAudioTracks();
          if (audioTracks.length > 0 && audioTracks.every((t) => t.readyState === 'ended')) {
            triggeringStop = true;
            clearVadMonitor();
            stopActiveRecorder(true);
            if (micStreamRef.current === stream) {
              stopMediaStream(stream);
              micStreamRef.current = null;
            }
            if (!micMutedRef.current && voiceInputEnabled) {
              setNonFatalNotice('Микрофон на секунду переподключился — слушаю дальше...');
              resumeTimerRef.current = window.setTimeout(() => {
                if (
                  mountedRef.current &&
                  isOpenRef.current &&
                  sessionGenRef.current === sessionGen &&
                  turnGenRef.current === turnGen &&
                  !micMutedRef.current
                ) {
                  void startListeningRef.current();
                }
              }, 600);
            }
            return;
          }

          const speechThreshold = Math.max(0.009, noiseFloor * 1.4);
          if (rms >= speechThreshold) {
            speechFrames += 1;
            lastSpeechAt = now;
            if (!hasSpoken && speechFrames >= 2) {
              hasSpoken = true;
              firstSpeechAt = now;
              pcmCollectorRef.current?.markSpeechStarted();
              setSpeechDetectedNow(true);
              setStatusDetail(
                pauseModeRef.current === 'manual'
                  ? 'Записываю без перерыва — нажмите «Отправить фразу», когда закончите'
                  : pauseModeRef.current === 'long'
                    ? 'Слышу вас — жду долгую паузу (3.5 с) перед отправкой'
                    : 'Слышу вас — можно делать паузы, не перебью',
              );
            }
          } else {
            if (!hasSpoken) {
              speechFrames = 0;
              noiseFloor = Math.min(0.022, Math.max(0.004, noiseFloor * 0.94 + rms * 1.3 * 0.06));
            }
          }

          if (hasSpoken) {
            const silenceDuration = now - lastSpeechAt;
            const utteranceDuration = now - firstSpeechAt;
            const currentPauseMode = pauseModeRef.current;
            const hitMaxDuration = utteranceDuration >= 900000; // 15 минут без перерыва
            if (currentPauseMode === 'manual') {
              if (hitMaxDuration) {
                triggeringStop = true;
                commitCurrentListeningUtterance();
              }
            } else {
              const requiredSilence =
                currentPauseMode === 'long'
                  ? 3500
                  : utteranceDuration >= 12000
                    ? 1150
                    : utteranceDuration >= 3000
                      ? 780
                      : 520;
              if (
                (silenceDuration >= requiredSilence && utteranceDuration >= 180) ||
                hitMaxDuration
              ) {
                triggeringStop = true;
                commitCurrentListeningUtterance();
              }
            }
          }
        }, 30);
      } catch {
        // Если AudioContext не запустился, пользователь всегда может нажать «Отправить фразу»
      }
    }
  }, [
    capabilities.hasMediaRecorder,
    capabilities.hasAudioContext,
    capabilities.isIos,
    capabilities.isSafari,
    capabilities.isMobile,
    voiceInputEnabled,
    clearPendingTimers,
    stopActiveRecorder,
    acquireMicStream,
    clearVadMonitor,
    setPhaseSync,
    processRecordedTurn,
    commitCurrentListeningUtterance,
  ]);

  startListeningRef.current = startListening;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Старт и полная очистка при открытии/закрытии оверлея
  useEffect(() => {
    if (!isOpen) {
      sessionGenRef.current += 1;
      micMutedRef.current = false;
      setMicMuted(false);
      teardownHardwareAndTasks(true);
      if (globalLockGenRef.current !== null) {
        finishGlobalVoiceSessionLock();
        globalLockGenRef.current = null;
      }
      setPhaseSync('idle');
      setLiveUserDraft('');
      setLiveAssistantDraft('');
      setErrorText(null);
      setNonFatalNotice(null);
      return;
    }

    sessionGenRef.current += 1;
    micMutedRef.current = false;
    setMicMuted(false);
    warmupBrowserVoices();
    globalLockGenRef.current = startGlobalVoiceSessionLock();
    setErrorText(null);
    setNonFatalNotice(null);
    setLiveUserDraft('');
    setLiveAssistantDraft('');

    if (voiceInputEnabled) {
      void startListeningRef.current();
    } else {
      setPhaseSync('paused');
      setStatusDetail('Голосовой ввод отключён в настройках.');
    }

    return () => {
      sessionGenRef.current += 1;
      consecutiveTransientErrRef.current = 0;
      teardownHardwareAndTasks(true);
      if (globalLockGenRef.current !== null) {
        finishGlobalVoiceSessionLock();
        globalLockGenRef.current = null;
      }
    };
  }, [isOpen, voiceInputEnabled, teardownHardwareAndTasks, setPhaseSync]);

  // Screen Wake Lock: не даём экрану телефона/планшета гаснуть во время долгого голосового разговора
  useEffect(() => {
    if (!isOpen) return;
    const nav = navigator as Navigator & {
      wakeLock?: {
        request: (type: 'screen') => Promise<{ release: () => Promise<void> }>;
      };
    };
    if (!nav.wakeLock) return;

    let disposed = false;
    let sentinel: { release: () => Promise<void> } | null = null;

    const requestLock = async () => {
      if (disposed || document.visibilityState !== 'visible' || sentinel) return;
      try {
        const acquired = await nav.wakeLock!.request('screen');
        if (disposed) {
          void acquired.release().catch(() => {});
          return;
        }
        sentinel = acquired;
      } catch {
        // Игнорируем, если браузер не позволяет удерживать Wake Lock
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        sentinel = null;
        void requestLock();
      }
    };

    void requestLock();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (sentinel) {
        const toRelease = sentinel;
        sentinel = null;
        void toRelease.release().catch(() => {});
      }
    };
  }, [isOpen]);

  const handleToggleMicMute = () => {
    if (!voiceInputEnabled) return;
    void unlockVoiceAudioOutput(true);

    if (phase === 'error') {
      micMutedRef.current = false;
      setMicMuted(false);
      void startListeningRef.current();
      return;
    }

    // Включить микрофон обратно (не прерывая речь ИИ, если он сейчас говорит)
    if (micMutedRef.current || phase === 'paused' || phase === 'idle') {
      micMutedRef.current = false;
      setMicMuted(false);
      if (phase === 'speaking') {
        setStatusDetail(`Отвечает ${activeVoiceOption.name}...`);
        if (autoBargeInRef.current) {
          void startPlaybackBargeInMonitor(sessionGenRef.current, turnGenRef.current);
        }
      } else if (phase === 'thinking') {
        setStatusDetail('Codex AI формирует ответ...');
      } else {
        void startListeningRef.current();
      }
      return;
    }

    // Выключить микрофон так, чтобы Codex AI НЕ слышал пользователя (и продолжал говорить, если отвечает)
    micMutedRef.current = true;
    setMicMuted(true);
    clearBargeInMonitor();
    clearVadMonitor();
    if (capabilities.isMobile || !autoBargeInRef.current) {
      stopMediaStream(micStreamRef.current);
      micStreamRef.current = null;
      suspendMicAudioContext();
    } else {
      setStreamMicEnabled(micStreamRef.current, false);
    }

    if (phase === 'listening') {
      turnGenRef.current += 1;
      stopActiveRecorder(true);
      setPhaseSync('paused');
      setStatusDetail('Микрофон выключен — Codex AI вас не слышит.');
    } else if (phase === 'speaking') {
      setStatusDetail(`Отвечает ${activeVoiceOption.name} · микрофон выключен`);
    }
  };

  const handleEndConversation = () => {
    isOpenRef.current = false;
    sessionGenRef.current += 1;
    micMutedRef.current = false;
    setMicMuted(false);
    teardownHardwareAndTasks(true);
    if (globalLockGenRef.current !== null) {
      finishGlobalVoiceSessionLock();
      globalLockGenRef.current = null;
    }
    onClose();
  };

  const recentTranscript = useMemo(
    () =>
      Array.isArray(messages)
        ? messages.filter((m): m is Message => Boolean(m && typeof m === 'object' && m.id)).slice(-6)
        : [],
    [messages],
  );

  const phaseHeadline =
    phase === 'listening'
      ? speechDetectedNow
        ? 'Слышу вас'
        : 'Слушаю'
      : phase === 'thinking'
        ? micMuted
          ? 'Думаю · микрофон выкл.'
          : 'Думаю над ответом'
        : phase === 'speaking'
          ? micMuted
            ? 'Говорит Codex AI · микрофон выкл.'
            : 'Говорит Codex AI'
          : phase === 'error'
            ? 'Нужна проверка'
            : 'Микрофон выключен';

  const isListening = phase === 'listening';
  const isSpeaking = phase === 'speaking';
  const isThinking = phase === 'thinking';
  const isError = phase === 'error';

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="voice-mode-overlay"
          initial={{ opacity: 0, scale: 0.985 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.985 }}
          transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
          className={`fixed inset-0 z-50 flex flex-col overflow-hidden bg-[var(--cx-bg)]/96 backdrop-blur-md text-[var(--cx-text)] pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] will-change-transform ${
            isOpen ? '' : 'pointer-events-none'
          }`}
          role="dialog"
          aria-modal="true"
          aria-label="Голосовой режим Codex AI"
        >
          {/* Мягкая фоновая подсветка под текущую фазу диалога */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-500"
          >
            <div
              className="absolute left-1/2 top-[22%] h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[90px] will-change-[background,opacity] transition-[background,opacity] duration-700"
              style={{
                background: isSpeaking
                  ? 'radial-gradient(circle, rgba(16,185,129,0.22) 0%, rgba(20,184,166,0.06) 60%, transparent 100%)'
                  : isThinking
                    ? 'radial-gradient(circle, rgba(245,158,11,0.18) 0%, rgba(245,158,11,0.04) 60%, transparent 100%)'
                    : isError
                      ? 'radial-gradient(circle, rgba(244,63,94,0.18) 0%, transparent 70%)'
                      : 'radial-gradient(circle, var(--cx-accent-glow) 0%, transparent 72%)',
              }}
            />
          </div>

          {/* Верхняя панель */}
          <header className="relative z-10 flex shrink-0 items-center justify-between gap-3 border-b border-[var(--cx-border)]/80 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)]">
                <CodexLogo size={20} />
              </div>
              <div className="min-w-0">
                <div className="font-[family-name:var(--font-display)] text-sm sm:text-base font-semibold text-[var(--cx-text)] truncate">
                  Голосовой разговор
                </div>
                <div className="flex items-center gap-1.5 text-xs text-[var(--cx-text-muted)] truncate">
                  <span>{activeModelName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[var(--cx-accent-text)] font-medium">
                    {activeVoiceOption.name}
                  </span>
                  {!voiceOutputEnabled && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Озвучивание выкл.</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {capabilities.supportsAutoBargeIn && voiceInputEnabled && voiceOutputEnabled && (
                <button
                  type="button"
                  onClick={() => setAutoBargeIn((v) => !v)}
                  className={`hidden sm:inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    autoBargeIn
                      ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)]'
                      : 'border-[var(--cx-border)] bg-[var(--cx-card)] text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]'
                  }`}
                  title="Автоматически прерывать ответ ИИ, когда вы начинаете говорить"
                >
                  <Waves className="h-3.5 w-3.5 shrink-0" />
                  <span>{autoBargeIn ? 'Перебивание: авто' : 'Перебивание: кнопка'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  handleEndConversation();
                  onOpenVoiceSettings();
                }}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)] text-[var(--cx-text-muted)] transition-colors hover:border-[var(--cx-accent-border)] hover:text-[var(--cx-text)]"
                aria-label="Настройки голоса"
                title="Выбрать голос и настройки аудио"
              >
                <Settings className="h-4.5 w-4.5" />
              </button>

              <button
                type="button"
                onClick={handleEndConversation}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--cx-text-muted)] transition-colors hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
                aria-label="Закрыть голосовой режим"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </header>

          {/* Информационные уведомления (ограничения браузера или сбои TTS) */}
          {(capabilities.limitationNote || nonFatalNotice || !voiceOutputEnabled) && (
            <div className="relative z-10 mx-auto mt-2.5 w-full max-w-2xl px-4 shrink-0 space-y-2">
              {!voiceOutputEnabled && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs leading-relaxed text-[var(--cx-text-body)]">
                  Озвучивание ответов сейчас выключено в настройках — ответы Codex AI отображаются только текстом.
                </div>
              )}
              {capabilities.limitationNote && (
                <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-card)]/90 px-3.5 py-2 text-[11px] leading-relaxed text-[var(--cx-text-muted)]">
                  {capabilities.limitationNote}
                </div>
              )}
              {nonFatalNotice && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-[var(--cx-text)]">
                  <span>{nonFatalNotice}</span>
                  <button
                    type="button"
                    onClick={() => setNonFatalNotice(null)}
                    className="text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                    aria-label="Скрыть уведомление"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Основная сцена: живая голосовая сфера + лента диалога + панель управления */}
          <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-between px-4 py-3 sm:py-5 mx-auto w-full max-w-2xl">
            {/* Реактивная голосовая сфера */}
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.34, delay: 0.04, ease: [0.16, 1, 0.3, 1] }}
              className="flex shrink-0 flex-col items-center pt-1 sm:pt-2"
            >
              <div
                ref={orbStageRef}
                className="relative flex h-40 w-40 sm:h-48 sm:w-48 items-center justify-center"
                style={{ ['--cx-orb-level' as string]: 0 }}
              >
                {/* Внешнее звуковое кольцо 1 */}
                <div
                  aria-hidden="true"
                  className={`absolute inset-1 rounded-full border transition-colors duration-500 ${
                    isSpeaking
                      ? 'border-emerald-400/30 bg-emerald-500/10'
                      : isThinking
                        ? 'border-amber-400/25 bg-amber-500/5'
                        : isError
                          ? 'border-rose-500/30 bg-rose-500/10'
                          : isListening
                            ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent)]/10'
                            : 'border-[var(--cx-border)] bg-[var(--cx-card)]/40'
                  }`}
                  style={{
                    transform: 'scale(calc(1 + var(--cx-orb-level, 0) * 0.28)) translateZ(0)',
                    opacity: isListening || isSpeaking ? 'calc(0.45 + var(--cx-orb-level, 0) * 0.5)' : 0.6,
                    willChange: 'transform, opacity',
                  }}
                />

                {/* Вращающийся орбитальный контур (внешний блок масштабируется от голоса, внутренний плавно вращается) */}
                <div
                  aria-hidden="true"
                  className="absolute inset-4"
                  style={{
                    transform: 'scale(calc(1 + var(--cx-orb-level, 0) * 0.14)) translateZ(0)',
                    willChange: 'transform',
                  }}
                >
                  <div
                    className={`codex-orb-orbit h-full w-full rounded-full border border-dashed transition-colors duration-500 ${
                      isSpeaking
                        ? 'border-emerald-400/45'
                        : isThinking
                          ? 'border-amber-400/50'
                          : isListening
                            ? 'border-[var(--cx-accent-text)]/45'
                            : 'border-[var(--cx-border-strong)]/40'
                    }`}
                  />
                </div>

                {/* Внутреннее мягкое свечение */}
                <div
                  aria-hidden="true"
                  className="absolute inset-7 rounded-full blur-xl transition-colors duration-500"
                  style={{
                    background: isSpeaking
                      ? 'rgba(16, 185, 129, 0.35)'
                      : isThinking
                        ? 'rgba(245, 158, 11, 0.28)'
                        : isError
                          ? 'rgba(244, 63, 94, 0.28)'
                          : isListening
                            ? 'var(--cx-accent-glow)'
                            : 'transparent',
                    transform: 'scale(calc(0.95 + var(--cx-orb-level, 0) * 0.25)) translateZ(0)',
                    willChange: 'transform',
                  }}
                />

                {/* Центральная акустическая сфера */}
                <div
                  className={`relative flex h-24 w-24 sm:h-28 sm:w-28 items-center justify-center rounded-full border shadow-2xl transition-colors duration-500 ${
                    isListening
                      ? 'border-[var(--cx-accent-border)] [background-image:linear-gradient(135deg,var(--cx-accent),var(--cx-accent-2))] text-[var(--cx-on-accent)]'
                      : isSpeaking
                        ? 'border-emerald-300/60 bg-gradient-to-br from-emerald-500 via-teal-500 to-emerald-600 text-white'
                        : isThinking
                          ? 'border-amber-400/45 bg-[var(--cx-surface)] text-amber-300'
                          : isError
                            ? 'border-rose-500/45 bg-rose-500/15 text-rose-400'
                            : 'border-[var(--cx-border-strong)] bg-[var(--cx-surface)] text-[var(--cx-text-muted)]'
                  }`}
                  style={{
                    transform: 'scale(calc(1 + var(--cx-orb-level, 0) * 0.11)) translateZ(0)',
                    willChange: 'transform',
                  }}
                >
                  {isListening || isSpeaking ? (
                    <div
                      className="flex h-10 items-center justify-center gap-1.5"
                      aria-hidden="true"
                    >
                      {[0.48, 0.85, 1.0, 0.82, 0.5].map((weight, idx) => (
                        <span
                          key={idx}
                          className="w-1.5 rounded-full bg-current transition-opacity duration-200"
                          style={{
                            height: '32px',
                            transform: `scaleY(calc(0.28 + var(--cx-orb-level, 0) * ${weight.toFixed(2)})) translateZ(0)`,
                            opacity: 0.92,
                            willChange: 'transform',
                          }}
                        />
                      ))}
                    </div>
                  ) : isThinking ? (
                    <Loader2 className="h-9 w-9 sm:h-10 sm:w-10 animate-spin" />
                  ) : isError ? (
                    <AlertCircle className="h-9 w-9 sm:h-10 sm:w-10" />
                  ) : (
                    <MicOff className="h-9 w-9 sm:h-10 sm:w-10" />
                  )}
                </div>
              </div>

              <div className="mt-2.5 text-center space-y-1">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.h2
                    key={phaseHeadline}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                    className="font-[family-name:var(--font-display)] text-base sm:text-lg font-semibold tracking-tight text-[var(--cx-text)]"
                  >
                    {phaseHeadline}
                  </motion.h2>
                </AnimatePresence>
                <p className="text-xs sm:text-sm text-[var(--cx-text-muted)] px-2 transition-opacity duration-200">
                  {errorText || statusDetail}
                </p>
              </div>
            </motion.div>

            {/* Живая лента диалога */}
            <motion.div
              ref={transcriptScrollRef}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.34, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="my-3 min-h-[120px] w-full flex-1 overflow-y-auto overscroll-y-contain rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-surface)]/85 p-3.5 sm:p-4 space-y-3"
            >
              {recentTranscript.length === 0 && !liveUserDraft && !liveAssistantDraft ? (
                <div className="flex h-full min-h-[90px] items-center justify-center text-center text-xs sm:text-sm text-[var(--cx-text-dim)] px-4">
                  Начните говорить — здесь появится живая расшифровка ваших слов и ответы Codex AI.
                </div>
              ) : (
                <>
                  {recentTranscript.map((m) => (
                    <motion.div
                      key={m.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                      className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                    >
                      <span className="mb-1 text-[11px] font-medium text-[var(--cx-text-dim)]">
                        {m.role === 'user' ? 'Вы' : 'Codex AI'}
                      </span>
                      <div
                        className={`max-w-[90%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words ${
                          m.role === 'user'
                            ? 'border border-[var(--cx-user-bubble-border)] bg-[var(--cx-user-bubble)] text-[var(--cx-text)]'
                            : m.error
                              ? 'border border-rose-500/35 bg-rose-500/10 text-rose-300'
                              : 'border border-[var(--cx-border)] bg-[var(--cx-card)] text-[var(--cx-text-body)]'
                        }`}
                      >
                        {m.role === 'assistant' ? cleanTextForSpeech(m.content) || m.content : m.content}
                      </div>
                    </motion.div>
                  ))}

                  {liveUserDraft &&
                    !recentTranscript.some((m) => m.role === 'user' && m.content === liveUserDraft) && (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="flex flex-col items-end"
                      >
                        <span className="mb-1 text-[11px] font-medium text-[var(--cx-accent-text)]">
                          Вы (распознано)
                        </span>
                        <div className="max-w-[90%] rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-user-bubble)] px-3.5 py-2 text-xs sm:text-sm leading-relaxed text-[var(--cx-text)]">
                          {liveUserDraft}
                        </div>
                      </motion.div>
                    )}

                  {liveAssistantDraft &&
                    !recentTranscript.some(
                      (m) => m.role === 'assistant' && m.content === liveAssistantDraft,
                    ) && (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="flex flex-col items-start"
                      >
                        <span className="mb-1 text-[11px] font-medium text-emerald-400">
                          Codex AI
                        </span>
                        <div className="max-w-[90%] rounded-2xl border border-emerald-500/30 bg-[var(--cx-card)] px-3.5 py-2 text-xs sm:text-sm leading-relaxed text-[var(--cx-text-body)]">
                          {cleanTextForSpeech(liveAssistantDraft) || liveAssistantDraft}
                        </div>
                      </motion.div>
                    )}
                </>
              )}
            </motion.div>

            {/* Нижняя панель управления (фиксированные зоны, чтобы кнопки не прыгали при смене фазы) */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
              className="flex w-full shrink-0 flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2 pt-1"
            >
              <div className="flex flex-wrap items-center justify-center gap-2">
              {phase === 'listening' && (
                <button
                  type="button"
                  onClick={() => {
                    void unlockVoiceAudioOutput(true);
                    commitCurrentListeningUtterance();
                  }}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-4 text-xs sm:text-sm font-medium text-[var(--cx-accent-text)] transition-colors hover:bg-[var(--cx-accent-soft-hover)] active:scale-[0.98] whitespace-nowrap shrink-0"
                  title="Не ждать паузы и отправить сказанную фразу сразу"
                >
                  <Send className="h-4 w-4 shrink-0" />
                  <span>Отправить фразу</span>
                </button>
              )}

              {(phase === 'speaking' || phase === 'thinking') && voiceInputEnabled && (
                <button
                  type="button"
                  onClick={handleInterruptAndListen}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/15 px-4 text-xs sm:text-sm font-medium text-[var(--cx-text)] transition-colors hover:bg-amber-500/25 active:scale-[0.98] whitespace-nowrap shrink-0"
                >
                  <Hand className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>Перебить и сказать</span>
                </button>
              )}

              {voiceInputEnabled && (
                <button
                  type="button"
                  onClick={cyclePauseMode}
                  className={`inline-flex min-h-[46px] items-center gap-2 rounded-2xl border px-3.5 text-xs sm:text-sm font-medium transition-colors active:scale-[0.98] whitespace-nowrap shrink-0 ${
                    pauseMode === 'manual'
                      ? 'border-emerald-500/45 bg-emerald-500/15 text-[var(--cx-text)] hover:bg-emerald-500/25'
                      : pauseMode === 'long'
                        ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)] hover:bg-[var(--cx-accent-soft-hover)]'
                        : 'border-[var(--cx-border-strong)] bg-[var(--cx-card)] text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]'
                  }`}
                  title="Переключить ожидание паузы: Авто (0.5–1.1 с) → Долгая (3.5 с) → Без авто-паузы (вручную)"
                >
                  <Timer className="h-4 w-4 shrink-0" />
                  <span>
                    {pauseMode === 'manual'
                      ? 'Без авто-паузы'
                      : pauseMode === 'long'
                        ? 'Пауза: 3.5 с'
                        : 'Пауза: авто'}
                  </span>
                </button>
              )}

              {voiceInputEnabled && (
                <button
                  type="button"
                  onClick={handleToggleMicMute}
                  className={`inline-flex min-h-[46px] items-center gap-2 rounded-2xl border px-4 text-xs sm:text-sm font-medium transition-colors active:scale-[0.98] whitespace-nowrap shrink-0 ${
                    phase === 'error'
                      ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)] hover:bg-[var(--cx-accent-soft-hover)]'
                      : micMuted || phase === 'paused' || phase === 'idle'
                        ? 'border-amber-500/45 bg-amber-500/15 text-[var(--cx-text)] hover:bg-amber-500/25'
                        : 'border-[var(--cx-border-strong)] bg-[var(--cx-card)] text-[var(--cx-text)] hover:bg-[var(--cx-hover)]'
                  }`}
                  title={
                    phase === 'error'
                      ? 'Повторить запуск голосового режима'
                      : micMuted || phase === 'paused' || phase === 'idle'
                        ? 'Включить микрофон, чтобы Codex AI снова вас слышал'
                        : 'Выключить микрофон, чтобы Codex AI вас не слышал (не останавливая его ответ)'
                  }
                >
                  {phase === 'error' ? (
                    <>
                      <RotateCcw className="h-4 w-4 shrink-0" />
                      <span>Повторить</span>
                    </>
                  ) : micMuted || phase === 'paused' || phase === 'idle' ? (
                    <>
                      <Mic className="h-4 w-4 shrink-0 text-emerald-400" />
                      <span>Вкл. микрофон</span>
                    </>
                  ) : (
                    <>
                      <MicOff className="h-4 w-4 shrink-0 text-amber-400" />
                      <span>Выкл. микрофон</span>
                    </>
                  )}
                </button>
              )}

              </div>

              <button
                type="button"
                onClick={handleEndConversation}
                className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl bg-rose-600 px-5 text-xs sm:text-sm font-medium text-white shadow-lg shadow-rose-900/30 transition-colors hover:bg-rose-500 active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                <PhoneOff className="h-4 w-4 shrink-0" />
                <span>Завершить разговор</span>
              </button>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
