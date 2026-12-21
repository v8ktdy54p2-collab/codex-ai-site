import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowUp,
  AudioLines,
  FileText,
  Film,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Square,
  X,
} from 'lucide-react';
import {
  ACCEPTED_FILE_INPUT,
  MAX_ATTACHMENTS_PER_MESSAGE,
  formatFileSize,
} from '../constants/models';
import { unlockVoiceAudioOutput } from '../utils/voiceAudio';
import type { PendingAttachment } from '../types/chat';

interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  isStreaming: boolean;
  modelName: string;
  attachments: PendingAttachment[];
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveAttachment: (id: string) => void;
  attachmentError: string | null;
  onClearAttachmentError: () => void;
  voiceInputEnabled?: boolean;
  voiceOutputEnabled?: boolean;
  onOpenVoiceMode?: () => void;
  disabled?: boolean;
  isStandalone?: boolean;
  consentAccepted?: boolean;
  onRequireConsent?: () => boolean;
  onOpenConsentInfo?: () => void;
  focusSignal?: number;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionInstanceLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstanceLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstanceLike;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function pickSupportedAudioMimeType(): string | undefined {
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

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function stripTrailingSpeechPunctuation(text: string): string {
  return text.trim().replace(/[\s.,!?;:…—–\-·•。！？、]+$/u, '');
}

let sharedMicStream: MediaStream | null = null;

function isStreamLive(stream: MediaStream | null): stream is MediaStream {
  if (!stream || !stream.active) return false;
  const audioTracks = stream.getAudioTracks();
  return audioTracks.length > 0 && audioTracks.every((t) => t.readyState === 'live');
}

function setStreamTracksEnabled(stream: MediaStream | null, enabled: boolean): void {
  if (!stream) return;
  for (const track of stream.getAudioTracks()) {
    try {
      track.enabled = enabled;
    } catch {
      // ignore
    }
  }
}

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // ignore
    }
  }
}

export function ChatComposer({
  value,
  onChange,
  onSend,
  onStop,
  isStreaming,
  modelName: _modelName,
  attachments,
  onAddFiles,
  onRemoveAttachment,
  attachmentError,
  onClearAttachmentError,
  voiceInputEnabled = true,
  voiceOutputEnabled: _voiceOutputEnabled = true,
  onOpenVoiceMode,
  disabled = false,
  isStandalone = false,
  consentAccepted = true,
  onRequireConsent,
  onOpenConsentInfo,
  focusSignal = 0,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const activeRecordingStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const discardRecordingRef = useRef(false);
  const recordingTimerRef = useRef<number | null>(null);
  const stopDelayTimerRef = useRef<number | null>(null);
  const stopSafetyTimerRef = useRef<number | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const baseValueBeforeSpeechRef = useRef('');

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      if (!value) {
        el.style.height = '38px';
        return;
      }
      el.style.height = 'auto';
      const nextHeight = Math.min(el.scrollHeight, 160);
      el.style.height = `${Math.max(38, nextHeight)}px`;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [value]);

  useEffect(() => {
    if (focusSignal > 0 && consentAccepted) {
      const id = window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [focusSignal, consentAccepted]);

  const ensureConsent = useCallback((): boolean => {
    if (consentAccepted) return true;
    textareaRef.current?.blur();
    if (onRequireConsent) {
      return onRequireConsent();
    }
    return false;
  }, [consentAccepted, onRequireConsent]);

  const stopTimer = useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  }, []);

  const clearStopTimers = useCallback(() => {
    if (stopDelayTimerRef.current !== null) {
      window.clearTimeout(stopDelayTimerRef.current);
      stopDelayTimerRef.current = null;
    }
    if (stopSafetyTimerRef.current !== null) {
      window.clearTimeout(stopSafetyTimerRef.current);
      stopSafetyTimerRef.current = null;
    }
  }, []);

  const releaseRecordingStream = useCallback(() => {
    const recStream = activeRecordingStreamRef.current;
    if (recStream) {
      stopStreamTracks(recStream);
      activeRecordingStreamRef.current = null;
    }
    if (sharedMicStream) {
      stopStreamTracks(sharedMicStream);
      sharedMicStream = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopTimer();
      clearStopTimers();
      discardRecordingRef.current = true;
      try {
        transcribeAbortRef.current?.abort();
      } catch {
        // ignore
      }
      transcribeAbortRef.current = null;
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      try {
        speechRecRef.current?.abort();
      } catch {
        // ignore
      }
      releaseRecordingStream();
    };
  }, [stopTimer, clearStopTimers, releaseRecordingStream]);

  const appendRecognizedText = useCallback(
    (rawText: string) => {
      const cleaned = stripTrailingSpeechPunctuation(rawText);
      if (!cleaned) return;
      const current = latestValueRef.current;
      const separator = current.length === 0 || /\s$/.test(current) ? '' : ' ';
      onChange(`${current}${separator}${cleaned}`);
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    },
    [onChange],
  );

  const transcribeBlob = useCallback(
    async (blob: Blob) => {
      if (blob.size < 16) {
        setMicError('Не удалось записать звук — проверьте микрофон и попробуйте снова.');
        return;
      }
      transcribeAbortRef.current?.abort();
      const abortController = new AbortController();
      transcribeAbortRef.current = abortController;

      setIsTranscribing(true);
      setMicError(null);
      const baseText = latestValueRef.current;
      const sep = baseText.length === 0 || /\s$/.test(baseText) ? '' : ' ';

      try {
        const formData = new FormData();
        const ext = blob.type.includes('mp4')
          ? 'm4a'
          : blob.type.includes('ogg')
            ? 'ogg'
            : 'webm';
        formData.append('audio', blob, `voice.${ext}`);

        const res = await fetch('/api/transcribe?stream=1', {
          method: 'POST',
          signal: abortController.signal,
          body: formData,
        });

        if (!mountedRef.current || abortController.signal.aborted) return;

        const ctype = res.headers.get('content-type') || '';
        if (!res.ok) {
          let errMsg = 'Не удалось распознать голосовое сообщение.';
          try {
            const errData = (await res.json()) as { error?: string };
            if (errData.error) errMsg = errData.error;
          } catch {
            // ignore
          }
          if (mountedRef.current && !abortController.signal.aborted) {
            setMicError(errMsg);
          }
          return;
        }

        if (!ctype.includes('text/event-stream') || !res.body) {
          const data = (await res.json()) as { text?: string };
          if (!mountedRef.current || abortController.signal.aborted) return;
          const text = (data.text || '').trim();
          if (!text) {
            setMicError('Речь не распознана — попробуйте говорить чуть ближе к микрофону.');
            return;
          }
          appendRecognizedText(text);
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let streamedRaw = '';
        let finalText: string | null = null;
        let receivedError: string | null = null;

        const handleSseLine = (rawLine: string) => {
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
              receivedError = parsed.error;
              return;
            }
            if (parsed.delta) {
              streamedRaw += parsed.delta;
              const liveClean = stripTrailingSpeechPunctuation(streamedRaw);
              const upper = liveClean.toUpperCase();
              if (
                mountedRef.current &&
                !abortController.signal.aborted &&
                liveClean &&
                !'[NO_SPEECH]'.startsWith(upper) &&
                !upper.includes('[NO_SPEECH')
              ) {
                onChange(`${baseText}${sep}${liveClean}`);
              }
            }
            if (typeof parsed.text === 'string') {
              finalText = stripTrailingSpeechPunctuation(parsed.text);
            }
          } catch {
            // ignore incomplete JSON line
          }
        };

        while (true) {
          if (!mountedRef.current || abortController.signal.aborted) {
            void reader.cancel().catch(() => {});
            return;
          }
          const { done, value } = await reader.read();
          if (done) {
            buffer += decoder.decode();
            if (buffer.trim()) handleSseLine(buffer);
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            handleSseLine(line);
          }
        }

        if (!mountedRef.current || abortController.signal.aborted) return;

        if (receivedError) {
          onChange(baseText);
          setMicError(receivedError);
          return;
        }

        const resolved = stripTrailingSpeechPunctuation(finalText ?? streamedRaw);
        if (!resolved || resolved.includes('[NO_SPEECH]')) {
          onChange(baseText);
          setMicError('Речь не распознана — попробуйте говорить чуть ближе к микрофону.');
          return;
        }
        onChange(`${baseText}${sep}${resolved}`);
        window.requestAnimationFrame(() => {
          textareaRef.current?.focus();
        });
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          abortController.signal.aborted ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        onChange(baseText);
        setMicError('Не удалось отправить аудиозапись на распознавание.');
      } finally {
        if (transcribeAbortRef.current === abortController) {
          transcribeAbortRef.current = null;
        }
        if (mountedRef.current) {
          setIsTranscribing(false);
        }
      }
    },
    [appendRecognizedText, onChange],
  );

  const stopRecording = useCallback(
    (discard = false) => {
      discardRecordingRef.current = discard;
      stopTimer();
      clearStopTimers();
      setIsRecording(false);

      if (discard) {
        try {
          transcribeAbortRef.current?.abort();
        } catch {
          // ignore
        }
        transcribeAbortRef.current = null;
      }

      if (speechRecRef.current) {
        try {
          if (discard) {
            speechRecRef.current.abort();
            onChange(baseValueBeforeSpeechRef.current);
          } else {
            speechRecRef.current.stop();
          }
        } catch {
          // ignore
        }
        speechRecRef.current = null;
      }

      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      const isSafariOrIos =
        /iPad|iPhone|iPod/i.test(ua) ||
        (/Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Android/i.test(ua));

      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        if (discard) {
          try {
            recorder.stop();
          } catch {
            mediaRecorderRef.current = null;
            setIsTranscribing(false);
            releaseRecordingStream();
          }
        } else {
          // Небольшая задержка 160 мс перед остановкой, чтобы не обрезать конец короткого слова
          setIsTranscribing(true);
          stopDelayTimerRef.current = window.setTimeout(() => {
            stopDelayTimerRef.current = null;
            if (discardRecordingRef.current || !mountedRef.current || mediaRecorderRef.current !== recorder) {
              return;
            }
            try {
              if (recorder.state !== 'inactive') {
                if (!isSafariOrIos && typeof recorder.requestData === 'function') {
                  try {
                    recorder.requestData();
                  } catch {
                    // ignore
                  }
                }
                recorder.stop();
                // Защита от зависания, если браузер не вызвал onstop после остановки рекордера
                stopSafetyTimerRef.current = window.setTimeout(() => {
                  stopSafetyTimerRef.current = null;
                  if (mediaRecorderRef.current === recorder) {
                    mediaRecorderRef.current = null;
                    setIsRecording(false);
                    setIsTranscribing(false);
                    releaseRecordingStream();
                  }
                }, 900);
              } else {
                setIsTranscribing(false);
                releaseRecordingStream();
              }
            } catch {
              setIsTranscribing(false);
              releaseRecordingStream();
            }
          }, 160);
        }
      } else {
        releaseRecordingStream();
      }
    },
    [stopTimer, clearStopTimers, releaseRecordingStream, onChange],
  );

  const startMediaRecorderCapture = useCallback(async () => {
    try {
      clearStopTimers();
      let recordingStream: MediaStream;
      if (isStreamLive(sharedMicStream)) {
        recordingStream = sharedMicStream;
      } else {
        if (sharedMicStream) {
          stopStreamTracks(sharedMicStream);
          sharedMicStream = null;
        }
        recordingStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        sharedMicStream = recordingStream;
      }
      setStreamTracksEnabled(recordingStream, true);
      activeRecordingStreamRef.current = recordingStream;
      audioChunksRef.current = [];

      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      const isSafariOrIos =
        /iPad|iPhone|iPod/i.test(ua) ||
        (/Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Android/i.test(ua));

      const mimeType = pickSupportedAudioMimeType();
      const options: MediaRecorderOptions = isSafariOrIos
        ? mimeType
          ? { mimeType }
          : {}
        : mimeType
          ? { mimeType, audioBitsPerSecond: 48000 }
          : { audioBitsPerSecond: 48000 };
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(recordingStream, options);
      } catch {
        recorder = mimeType
          ? new MediaRecorder(recordingStream, { mimeType })
          : new MediaRecorder(recordingStream);
      }

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stopTimer();
        clearStopTimers();
        setIsRecording(false);
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        const recorderMime = recorder.mimeType || mimeType || 'audio/webm';
        if (mediaRecorderRef.current === recorder) {
          mediaRecorderRef.current = null;
        }
        releaseRecordingStream();

        if (discardRecordingRef.current || !mountedRef.current) {
          discardRecordingRef.current = false;
          setIsTranscribing(false);
          return;
        }
        const audioBlob = new Blob(chunks, { type: recorderMime });
        void transcribeBlob(audioBlob);
      };

      recorder.onerror = () => {
        stopTimer();
        clearStopTimers();
        setIsRecording(false);
        setIsTranscribing(false);
        mediaRecorderRef.current = null;
        releaseRecordingStream();
        if (!isStreamLive(sharedMicStream)) {
          stopStreamTracks(sharedMicStream);
          sharedMicStream = null;
        }
        setMicError('Ошибка записи с микрофона. Проверьте доступ и попробуйте снова.');
      };

      setRecordingSeconds(0);
      setIsRecording(true);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);

      // На iOS/Safari не передаём timeslice, чтобы не ломать целостность MP4-контейнера
      recorder.start(isSafariOrIos ? undefined : 100);
    } catch (err: unknown) {
      if (!isStreamLive(sharedMicStream)) {
        stopStreamTracks(sharedMicStream);
        sharedMicStream = null;
      }
      releaseRecordingStream();
      const errName =
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setMicError(
          'Доступ к микрофону запрещён. Разрешите использование микрофона в настройках сайта и браузера.',
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setMicError('Микрофон не найден. Подключите микрофон и попробуйте снова.');
      } else {
        setMicError('Не удалось включить микрофон. Проверьте разрешения браузера.');
      }
    }
  }, [stopTimer, clearStopTimers, releaseRecordingStream, transcribeBlob]);

  const startLiveSpeechRecognition = useCallback(
    (allowMediaFallback: boolean): boolean => {
      const SpeechCtor = getSpeechRecognitionCtor();
      if (!SpeechCtor) return false;

      try {
        const rec = new SpeechCtor();
        rec.lang = 'ru-RU';
        rec.continuous = true;
        rec.interimResults = true;

        baseValueBeforeSpeechRef.current = latestValueRef.current;
        let gotAnyResult = false;

        rec.onresult = (event) => {
          gotAnyResult = true;
          let finals = '';
          let interim = '';
          for (let i = 0; i < event.results.length; i++) {
            const result = event.results[i];
            const text = (result[0]?.transcript ?? '').trim();
            if (!text) continue;
            if (result.isFinal) {
              finals += (finals ? ' ' : '') + text;
            } else {
              interim += (interim ? ' ' : '') + text;
            }
          }
          const combined = stripTrailingSpeechPunctuation(
            [finals, interim].filter(Boolean).join(' '),
          );
          const base = baseValueBeforeSpeechRef.current;
          const sep = base.length === 0 || /\s$/.test(base) ? '' : ' ';
          onChange(combined ? `${base}${sep}${combined}` : base);
        };

        rec.onerror = (ev) => {
          stopTimer();
          setIsRecording(false);
          speechRecRef.current = null;
          const code = ev.error || '';
          const shouldSwitchToRecorder =
            allowMediaFallback &&
            !gotAnyResult &&
            !discardRecordingRef.current &&
            (code === 'service-not-allowed' ||
              code === 'network' ||
              code === 'audio-capture' ||
              code === 'aborted');

          if (shouldSwitchToRecorder) {
            try {
              localStorage.setItem('codex_webspeech_failed', '1');
            } catch {
              // ignore
            }
            void startMediaRecorderCapture();
            return;
          }

          if (code === 'not-allowed' || code === 'service-not-allowed') {
            setMicError('Доступ к микрофону запрещён. Разрешите микрофон в настройках браузера.');
          } else if (code && code !== 'aborted' && code !== 'no-speech') {
            setMicError('Не удалось распознать голос. Попробуйте ещё раз.');
          }
        };

        rec.onend = () => {
          stopTimer();
          setIsRecording(false);
          speechRecRef.current = null;
          if (gotAnyResult) {
            window.requestAnimationFrame(() => {
              textareaRef.current?.focus();
            });
          }
        };

        speechRecRef.current = rec;
        setMicError(null);
        setRecordingSeconds(0);
        setIsRecording(true);
        recordingTimerRef.current = window.setInterval(() => {
          setRecordingSeconds((s) => s + 1);
        }, 1000);
        rec.start();
        return true;
      } catch {
        return false;
      }
    },
    [onChange, stopTimer, startMediaRecorderCapture],
  );

  const startRecording = useCallback(async () => {
    if (isStreaming || isTranscribing || disabled) return;
    setMicError(null);
    discardRecordingRef.current = false;

    const hasMediaRecorder =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';

    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isSafariOrIos =
      /iPad|iPhone|iPod/i.test(ua) ||
      (/Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Android/i.test(ua));
    let webSpeechPreviouslyFailed = false;
    try {
      webSpeechPreviouslyFailed = localStorage.getItem('codex_webspeech_failed') === '1';
    } catch {
      // ignore
    }

    // Если поток MediaStream уже открыт и активен, используем его напрямую без повторного запроса разрешения.
    if (isStreamLive(sharedMicStream) && hasMediaRecorder) {
      await startMediaRecorderCapture();
      return;
    }

    // На Chrome/Edge/Android живой Web Speech API распознаёт слова мгновенно прямо во время речи (0 мс ожидания)
    if (!isSafariOrIos && !webSpeechPreviouslyFailed && startLiveSpeechRecognition(hasMediaRecorder)) {
      return;
    }

    if (!hasMediaRecorder) {
      if (!startLiveSpeechRecognition(false)) {
        setMicError('Голосовой ввод не поддерживается в этом браузере.');
      }
      return;
    }

    await startMediaRecorderCapture();
  }, [
    isStreaming,
    isTranscribing,
    disabled,
    startLiveSpeechRecognition,
    startMediaRecorderCapture,
  ]);

  useEffect(() => {
    if (!voiceInputEnabled && isRecording) {
      stopRecording(true);
    }
  }, [voiceInputEnabled, isRecording, stopRecording]);

  const handleMicToggle = () => {
    if (!ensureConsent()) return;
    if (!voiceInputEnabled) {
      setMicError('Голосовой ввод отключён в настройках. Включите его в разделе «Основные».');
      return;
    }
    if (isRecording) {
      stopRecording(false);
    } else {
      void startRecording();
    }
  };

  const handleEnterVoiceMode = () => {
    if (!ensureConsent()) return;
    if (!voiceInputEnabled) {
      setMicError(
        'Голосовой ввод отключён в настройках. Включите его в разделе «Основные → Голос и аудио».',
      );
      return;
    }
    if (isRecording || isTranscribing) {
      stopRecording(true);
    }
    try {
      transcribeAbortRef.current?.abort();
    } catch {
      // ignore
    }
    transcribeAbortRef.current = null;
    if (sharedMicStream) {
      stopStreamTracks(sharedMicStream);
      sharedMicStream = null;
    }
    setMicError(null);
    void unlockVoiceAudioOutput(true);
    onOpenVoiceMode?.();
  };

  const canSend =
    (value.trim().length > 0 || attachments.length > 0) &&
    !disabled &&
    !isStreaming &&
    !isRecording &&
    !isTranscribing;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!consentAccepted) {
      e.preventDefault();
      ensureConsent();
      return;
    }
    const isTouchDevice =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

    if (e.key === 'Enter' && !e.shiftKey && !isTouchDevice) {
      e.preventDefault();
      if (canSend) {
        onSend();
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!ensureConsent()) {
      e.target.value = '';
      return;
    }
    if (e.target.files && e.target.files.length > 0) {
      onAddFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!consentAccepted) {
      e.preventDefault();
      ensureConsent();
      return;
    }
    const items = e.clipboardData?.files;
    if (items && items.length > 0) {
      onAddFiles(items);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!ensureConsent()) return;
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  const activeError = micError || attachmentError;

  return (
    <div
      className={
        isStandalone
          ? 'sticky bottom-0 z-20 shrink-0 w-full border-t border-[var(--cx-border)] bg-[var(--cx-input)] px-0 pt-0 pb-[max(0.35rem,calc(env(safe-area-inset-bottom)*0.5))] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] sm:border-t-0 sm:bg-gradient-to-t sm:from-[var(--cx-bg)] sm:via-[var(--cx-bg)] sm:to-transparent sm:px-5 lg:px-6 sm:pt-2 sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]'
          : 'shrink-0 bg-gradient-to-t from-[var(--cx-bg)] via-[var(--cx-bg)] to-transparent px-3 pt-2 pb-safe sm:px-6'
      }
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <div className={isStandalone ? 'w-full' : 'mx-auto w-full max-w-3xl'}>
        <AnimatePresence>
          {activeError && (
            <motion.div
              key="composer-error"
              initial={{ opacity: 0, y: 6, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.985 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              role="alert"
              className={`mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs text-[var(--cx-text)] ${
                isStandalone ? 'mx-2 mt-2 sm:mx-0 sm:mt-0' : ''
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
                <span className="leading-snug">{activeError}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMicError(null);
                  onClearAttachmentError();
                }}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-rose-500 transition-colors hover:bg-rose-500/20 active:scale-95"
                aria-label="Скрыть предупреждение"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <div
          className={
            isStandalone
              ? 'relative rounded-none bg-transparent px-2 py-1.5 sm:rounded-2xl sm:border sm:border-[var(--cx-border)] sm:bg-[var(--cx-input)] sm:p-1.5 sm:shadow-lg sm:shadow-black/20 transition-[border-color,box-shadow,background-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] sm:focus-within:border-[var(--cx-accent-border)]'
              : 'relative rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-input)] p-1.5 shadow-lg shadow-black/20 transition-[border-color,box-shadow,background-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] focus-within:border-[var(--cx-accent-border)]'
          }
        >
          <AnimatePresence>
            {(isRecording || isTranscribing) && (
              <motion.div
                key="composer-recording-bar"
                initial={{ opacity: 0, y: 6, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.985 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs"
                role="status"
                aria-live="polite"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {isRecording ? (
                    <>
                      <span
                        className="h-2 w-2 shrink-0 rounded-full bg-rose-500 animate-pulse"
                        aria-hidden="true"
                      />
                      <span className="font-medium text-[var(--cx-text)]">
                        Идёт запись голоса
                      </span>
                      <span className="text-[var(--cx-text-dim)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-rose-500 tabular-nums">
                        {formatDuration(recordingSeconds)}
                      </span>
                    </>
                  ) : (
                    <>
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--cx-accent-text)]" />
                      <span className="font-medium text-[var(--cx-text-body)]">
                        Распознаю речь...
                      </span>
                    </>
                  )}
                </div>

                {isRecording && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => stopRecording(true)}
                      className="inline-flex min-h-[28px] items-center rounded-lg px-2.5 text-xs text-[var(--cx-text-body)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] active:scale-95 whitespace-nowrap"
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      onClick={() => stopRecording(false)}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 text-xs font-medium text-[var(--cx-text)] transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-rose-500/35 active:scale-95 whitespace-nowrap"
                    >
                      <Square className="h-2.5 w-2.5 fill-current text-rose-500" />
                      <span>Готово</span>
                    </button>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {attachments.length > 0 && (
              <motion.div
                key="composer-attachments"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="mb-2 flex flex-wrap gap-2 px-1.5 pt-1"
              >
                <AnimatePresence mode="popLayout">
                {attachments.map((att) => (
                  <motion.div
                    layout
                    key={att.id}
                    initial={{ opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.92 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="group relative flex items-center gap-2.5 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg)] p-1.5 pr-8 max-w-[240px]"
                  >
                  {att.kind === 'image' && att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="h-11 w-11 shrink-0 rounded-lg object-cover border border-[var(--cx-border)]"
                    />
                  ) : att.kind === 'video' && att.previewUrl ? (
                    <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-[var(--cx-border)] bg-[var(--cx-surface)]">
                      <video
                        src={att.previewUrl}
                        muted
                        playsInline
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                        <Film className="h-4 w-4 text-white" />
                      </div>
                    </div>
                  ) : (
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--cx-border)] bg-[var(--cx-surface)] text-[var(--cx-accent-text)]">
                      <FileText className="h-5 w-5" />
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-[var(--cx-text-body)]">
                      {att.name}
                    </div>
                    <div className="text-[11px] text-[var(--cx-text-muted)] tabular-nums">
                      {formatFileSize(att.size)}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(att.id)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--cx-hover)] text-[var(--cx-text-body)] transition-colors hover:bg-rose-500/80 hover:text-white"
                    aria-label={`Удалить файл ${att.name}`}
                    title="Убрать файл"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </motion.div>
              ))}
                </AnimatePresence>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex items-end gap-1 sm:gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_FILE_INPUT}
              onChange={handleFileChange}
              className="hidden"
              aria-hidden="true"
            />

            <button
              type="button"
              onClick={() => {
                if (!ensureConsent()) return;
                fileInputRef.current?.click();
              }}
              disabled={isStreaming || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
              className={`inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl transition-[background-color,color,opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] ${
                isStreaming || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE
                  ? 'text-[var(--cx-text-dim)] opacity-50 cursor-not-allowed'
                  : 'text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-accent-text)]'
              }`}
              aria-label="Прикрепить фото, видео или документ"
              title="Прикрепить фото, видео, PDF, TXT или DOCX"
            >
              <Paperclip className="h-[18px] w-[18px]" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={value}
              readOnly={!consentAccepted}
              onFocus={() => {
                if (!consentAccepted) {
                  ensureConsent();
                }
              }}
              onClick={() => {
                if (!consentAccepted) {
                  ensureConsent();
                }
              }}
              onChange={(e) => {
                if (!ensureConsent()) return;
                onChange(e.target.value);
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder="Спросить Codex AI"
              aria-label="Спросить Codex AI"
              className="max-h-[160px] min-h-[38px] flex-1 resize-none bg-transparent px-1 py-[8px] text-base md:text-[15px] leading-[22px] text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)] focus:outline-none"
            />

            {!isStreaming && (
              <button
                type="button"
                onClick={handleMicToggle}
                disabled={disabled || isTranscribing}
                className={`inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl transition-[background-color,border-color,color,opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] ${
                  !voiceInputEnabled
                    ? 'text-[var(--cx-text-dim)] opacity-55 hover:bg-[var(--cx-hover)]'
                    : isRecording
                      ? 'border border-rose-500/40 bg-rose-500/20 text-rose-500 hover:bg-rose-500/30'
                      : isTranscribing
                        ? 'text-[var(--cx-accent-text)] cursor-wait'
                        : 'text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-accent-text)]'
                }`}
                aria-label={
                  !voiceInputEnabled
                    ? 'Голосовой ввод отключён в настройках'
                    : isRecording
                      ? 'Остановить запись голоса'
                      : isTranscribing
                        ? 'Распознавание речи'
                        : 'Голосовой ввод'
                }
                aria-pressed={isRecording}
                title={
                  !voiceInputEnabled
                    ? 'Голосовой ввод отключён в настройках'
                    : isRecording
                      ? 'Остановить запись'
                      : isTranscribing
                        ? 'Распознавание речи...'
                        : 'Надиктовать сообщение'
                }
              >
                {isTranscribing ? (
                  <Loader2 className="h-[18px] w-[18px] animate-spin" />
                ) : isRecording ? (
                  <Square className="h-3.5 w-3.5 fill-current" />
                ) : !voiceInputEnabled ? (
                  <MicOff className="h-[18px] w-[18px]" />
                ) : (
                  <Mic className="h-[18px] w-[18px]" />
                )}
              </button>
            )}

            {!isStreaming && onOpenVoiceMode && (
              <button
                type="button"
                onClick={handleEnterVoiceMode}
                disabled={disabled || isTranscribing}
                className={`inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border transition-[background-color,border-color,color,opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] ${
                  voiceInputEnabled
                    ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-[var(--cx-accent-text)] hover:bg-[var(--cx-accent-soft-hover)]'
                    : 'border-transparent text-[var(--cx-text-dim)] opacity-55 hover:bg-[var(--cx-hover)]'
                }`}
                aria-label="Голосовой режим общения с Codex AI"
                title="Голосовой режим (непрерывный диалог)"
              >
                <AudioLines className="h-[18px] w-[18px]" />
              </button>
            )}

            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl bg-[var(--cx-active)] text-[var(--cx-text)] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[var(--cx-hover)] active:scale-95 focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)]"
                aria-label="Остановить генерацию"
                title="Остановить генерацию"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (!ensureConsent()) return;
                  onSend();
                }}
                disabled={!canSend}
                className={`inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl transition-[filter,background-color,color,transform,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-2 focus-visible:outline-[var(--cx-accent-raw)] ${
                  canSend
                    ? '[background-image:linear-gradient(to_right,var(--cx-accent),var(--cx-accent-2))] text-[var(--cx-on-accent)] shadow-md [box-shadow:0_4px_12px_var(--cx-accent-glow)] hover:brightness-110 active:scale-95'
                    : 'bg-[var(--cx-hover)] text-[var(--cx-text-dim)] cursor-not-allowed'
                }`}
                aria-label="Отправить сообщение"
                title="Отправить сообщение"
              >
                <ArrowUp className="h-[18px] w-[18px]" />
              </button>
            )}
          </div>
        </div>

        <div
          className={
            isStandalone
              ? 'mt-1.5 hidden sm:flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-xs text-[var(--cx-text-dim)]'
              : 'mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-xs text-[var(--cx-text-dim)]'
          }
        >
          <span>Поддерживаются фото, видео, PDF, TXT, DOCX и голосовой диалог</span>
          <span aria-hidden="true">·</span>
          <span>Codex AI может ошибаться, проверяйте важные данные</span>
          {onOpenConsentInfo && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={onOpenConsentInfo}
                className="underline decoration-[var(--cx-border-strong)] underline-offset-2 transition-colors hover:text-[var(--cx-text-muted)]"
              >
                Политика и Cookie
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
