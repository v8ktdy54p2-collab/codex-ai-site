import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Box,
  Check,
  Code2,
  Copy,
  FlaskConical,
  Layers,
  Loader2,
  Maximize2,
  Menu,
  MessageSquare,
  Minimize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  Sliders,
  Sparkles,
  Trash2,
  Wand2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  SandboxAssistantMessage,
  SandboxCategory,
  SandboxParam,
  SandboxSelectedObject,
  SandboxSimulation,
  SandboxTelemetry,
} from '../types/sandbox';
import {
  buildParamsMap,
  buildSandboxSrcDoc,
  getCachedThreeBundle,
  preloadThreeSandboxBundle,
  simulationUsesThree,
} from '../utils/sandboxRuntime';

interface AiSandboxViewProps {
  simulations: SandboxSimulation[];
  activeSimulationId: string | null;
  onSelectSimulation: (id: string | null) => void;
  onSaveSimulation: (sim: SandboxSimulation) => void;
  onDeleteSimulation: (id: string) => void;
  onBackToChat: () => void;
  onOpenSidebarMobile: () => void;
  activeModelId: string;
  activeModelName: string;
  geminiConfigured: boolean | null;
  ensureUserConsent: () => boolean | Promise<boolean>;
}

const CATEGORY_LABELS: Record<SandboxCategory, string> = {
  space: 'Космос',
  physics: 'Физика',
  mechanics: 'Механика',
  city: 'Город',
  lab: 'Лаборатория',
  nature: 'Природа',
  custom: 'Симуляция',
};

const EXAMPLE_PROMPTS = [
  'Покажи, как работает 4-цилиндровый двигатель',
  'Создай симуляцию землетрясения с сейсмографом',
  'Построй 3D-модель города с днём и ночью',
  'Смоделируй лабораторный маятник и волны',
  'Создай модель Солнечной системы',
  'Покажи строение атома с орбиталями',
];

const SPEED_OPTIONS = [0.5, 1, 2, 3];

export function AiSandboxView({
  simulations,
  activeSimulationId,
  onSelectSimulation,
  onSaveSimulation,
  onDeleteSimulation,
  onBackToChat,
  onOpenSidebarMobile,
  activeModelId,
  activeModelName,
  geminiConfigured,
  ensureUserConsent,
}: AiSandboxViewProps) {
  const activeSim = useMemo(() => {
    if (!activeSimulationId) return null;
    return simulations.find((s) => s.id === activeSimulationId) || null;
  }, [simulations, activeSimulationId]);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Preload bundled Three.js ONCE in the background as soon as user enters AI Sandbox
  const [threeBundleCode, setThreeBundleCode] = useState<string | null>(() =>
    getCachedThreeBundle(),
  );
  const [bundleError, setBundleError] = useState<string | null>(null);

  useEffect(() => {
    if (threeBundleCode) return;
    let active = true;
    preloadThreeSandboxBundle()
      .then((code) => {
        if (active) {
          setThreeBundleCode(code);
          setBundleError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setBundleError(err instanceof Error ? err.message : 'Не удалось загрузить 3D-движок.');
        }
      });
    return () => {
      active = false;
    };
  }, [threeBundleCode]);

  const [isPaused, setIsPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [paramValues, setParamValues] = useState<Record<string, number | boolean | string>>({});
  const [telemetry, setTelemetry] = useState<SandboxTelemetry>({});
  const [selectedObject, setSelectedObject] = useState<SandboxSelectedObject | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [isSceneReady, setIsSceneReady] = useState(false);

  const [desktopTab, setDesktopTab] = useState<'chat' | 'controls' | 'library'>('chat');
  const [mobileView, setMobileView] = useState<'scene' | 'chat' | 'controls'>('scene');
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [composerText, setComposerText] = useState('');
  const [chatMode, setChatMode] = useState<'edit' | 'ask'>('edit');
  const [isBusy, setIsBusy] = useState(false);
  const [isRepairing, setIsRepairing] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [messagesBySim, setMessagesBySim] = useState<Record<string, SandboxAssistantMessage[]>>({});

  const activeMessages = useMemo(
    () => (activeSim ? messagesBySim[activeSim.id] || [] : []),
    [messagesBySim, activeSim],
  );

  const needsThreeBundle = useMemo(
    () => Boolean(activeSim && simulationUsesThree(activeSim.code)),
    [activeSim],
  );
  const isWaitingForBundle = Boolean(activeSim && needsThreeBundle && !threeBundleCode && !bundleError);

  // Sync params and reset runtime state when active simulation or version changes
  const activeSignature = activeSim
    ? `${activeSim.id}::${activeSim.version}::${reloadNonce}`
    : 'empty';

  useEffect(() => {
    if (!activeSim) {
      setParamValues({});
      setTelemetry({});
      setSelectedObject(null);
      setRuntimeError(null);
      setIsSceneReady(false);
      return;
    }
    setParamValues(buildParamsMap(activeSim.params));
    setIsPaused(false);
    setTelemetry({});
    setSelectedObject(null);
    setRuntimeError(null);
    setIsSceneReady(false);
  }, [activeSignature, activeSim]);

  // Safety timeout: never leave the spinner stuck forever on slow mobile WebGL
  useEffect(() => {
    if (!activeSim || isSceneReady || runtimeError || isWaitingForBundle) return;
    const timer = window.setTimeout(() => {
      setIsSceneReady(true);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [activeSim, activeSignature, isSceneReady, runtimeError, isWaitingForBundle]);

  const srcDoc = useMemo(() => {
    if (!activeSim) return '';
    return buildSandboxSrcDoc(
      activeSim,
      '',
      false,
      speed,
      buildParamsMap(activeSim.params),
    );
    // Intentionally exclude speed/paramValues/threeBundleCode so srcDoc stays tiny (~4 KB)
    // and live edits travel over postMessage without reloading WebGL or crashing iOS Safari!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSim?.id, activeSim?.version, activeSim?.code, reloadNonce]);

  const sendToIframe = useCallback((message: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ source: 'codex-sandbox-host', ...message }, '*');
    } catch {
      // Ignore postMessage failure while iframe initializes
    }
  }, []);

  useEffect(() => {
    const handleMessage = (ev: MessageEvent) => {
      if (ev.source !== iframeRef.current?.contentWindow) return;
      const data = ev.data as { source?: unknown; type?: unknown; payload?: unknown } | null;
      if (!data || data.source !== 'codex-sandbox') return;

      if (data.type === 'needThreeBundle') {
        const cached = getCachedThreeBundle() || threeBundleCode;
        if (cached) {
          sendToIframe({ type: 'loadThreeBundle', code: cached });
        } else {
          preloadThreeSandboxBundle()
            .then((code) => {
              setThreeBundleCode(code);
              sendToIframe({ type: 'loadThreeBundle', code });
            })
            .catch((err) => {
              setBundleError(err instanceof Error ? err.message : 'Не удалось загрузить 3D-движок.');
            });
        }
        return;
      }

      if (data.type === 'ready') {
        setIsSceneReady(true);
        setRuntimeError(null);
        sendToIframe({ type: isPaused ? 'pause' : 'resume' });
        sendToIframe({ type: 'setSpeed', value: speed });
      } else if (data.type === 'telemetry' && data.payload && typeof data.payload === 'object') {
        setTelemetry(data.payload as SandboxTelemetry);
      } else if (data.type === 'select') {
        if (data.payload && typeof data.payload === 'object') {
          setSelectedObject(data.payload as SandboxSelectedObject);
        } else {
          setSelectedObject(null);
        }
      } else if (data.type === 'error' && data.payload && typeof data.payload === 'object') {
        const msg = String((data.payload as { message?: unknown }).message || 'Ошибка выполнения');
        setRuntimeError(msg.slice(0, 800));
        setIsSceneReady(true);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [isPaused, speed, sendToIframe, threeBundleCode]);

  // Pause rendering when hidden on mobile Chat/Controls tabs to conserve iPhone battery & GPU VRAM
  useEffect(() => {
    if (!activeSim || !isSceneReady) return;
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      sendToIframe({ type: mobileView === 'scene' && !isPaused ? 'resume' : 'pause' });
    }
  }, [mobileView, activeSim, isSceneReady, isPaused, sendToIframe]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length, isBusy]);

  const appendSimMessage = useCallback((simId: string, msg: SandboxAssistantMessage) => {
    setMessagesBySim((prev) => ({
      ...prev,
      [simId]: [...(prev[simId] || []).slice(-39), msg],
    }));
  }, []);

  const handleNewSandbox = () => {
    onSelectSimulation(null);
    setComposerText('');
    setStatusError(null);
    setRuntimeError(null);
    setSelectedObject(null);
    setMobileView('scene');
    setDesktopTab('chat');
    setTimeout(() => inputRef.current?.focus(), 60);
  };

  const handleTogglePause = () => {
    const next = !isPaused;
    setIsPaused(next);
    sendToIframe({ type: next ? 'pause' : 'resume' });
  };

  const handleRestart = () => {
    if (!activeSim) return;
    const defaults = buildParamsMap(activeSim.params);
    setParamValues(defaults);
    setIsPaused(false);
    setSelectedObject(null);
    setRuntimeError(null);
    setReloadNonce((n) => n + 1);
  };

  const handleResetParamsOnly = () => {
    if (!activeSim) return;
    const defaults = buildParamsMap(activeSim.params);
    setParamValues(defaults);
    setIsPaused(false);
    sendToIframe({ type: 'reset', params: defaults });
  };

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed);
    sendToIframe({ type: 'setSpeed', value: nextSpeed });
  };

  const handleParamChange = (param: SandboxParam, rawValue: number | boolean | string) => {
    setParamValues((prev) => ({ ...prev, [param.id]: rawValue }));
    sendToIframe({ type: 'setParam', id: param.id, value: rawValue });
  };

  const handleTriggerAction = () => {
    sendToIframe({ type: 'triggerAction', action: 'default' });
  };

  const handleToggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial inside restricted iframes
    }
  };

  const handleCopyCode = async () => {
    if (!activeSim) return;
    try {
      await navigator.clipboard.writeText(activeSim.code);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSubmitCreate = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? composerText).trim();
    if (!text || isBusy) return;
    const allowed = await ensureUserConsent();
    if (!allowed) return;

    setStatusError(null);
    setIsBusy(true);
    // Start preloading Three.js in parallel if not yet cached
    if (!threeBundleCode) {
      void preloadThreeSandboxBundle()
        .then((code) => setThreeBundleCode(code))
        .catch(() => {});
    }

    try {
      const res = await fetch('/api/sandbox/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: text,
          mode: 'create',
          model: activeModelId,
        }),
      });
      const data = (await res.json()) as {
        simulation?: {
          title: string;
          description: string;
          category: SandboxCategory;
          engine: 'threejs' | 'canvas2d';
          code: string;
          params: SandboxParam[];
          actionLabel?: string;
          tips: string[];
        };
        summary?: string;
        error?: string;
      };

      if (!res.ok || !data.simulation) {
        throw new Error(data.error || 'Не удалось создать симуляцию.');
      }

      const now = Date.now();
      const created: SandboxSimulation = {
        id: `sbx_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        title: data.simulation.title,
        description: data.simulation.description,
        category: data.simulation.category,
        engine: data.simulation.engine,
        code: data.simulation.code,
        params: data.simulation.params,
        actionLabel: data.simulation.actionLabel,
        tips: data.simulation.tips,
        version: 1,
        isPreset: false,
        createdAt: now,
        updatedAt: now,
      };

      onSaveSimulation(created);
      onSelectSimulation(created.id);
      if (!overridePrompt) setComposerText('');
      setMobileView('scene');
      setDesktopTab('chat');
      setChatMode('edit');

      appendSimMessage(created.id, {
        id: `msg_u_${now}`,
        role: 'user',
        mode: 'create',
        content: text,
        createdAt: now,
      });
      appendSimMessage(created.id, {
        id: `msg_a_${now + 1}`,
        role: 'assistant',
        mode: 'create',
        content: data.summary || `Создана интерактивная симуляция «${created.title}».`,
        createdAt: now + 1,
      });
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Ошибка генерации симуляции.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSubmitFollowUp = async (overrideText?: string, overrideMode?: 'edit' | 'ask') => {
    if (!activeSim) {
      await handleSubmitCreate(overrideText);
      return;
    }
    const text = (overrideText ?? composerText).trim();
    const mode = overrideMode ?? chatMode;
    if (!text || isBusy) return;
    const allowed = await ensureUserConsent();
    if (!allowed) return;

    const simId = activeSim.id;
    const now = Date.now();
    appendSimMessage(simId, {
      id: `msg_u_${now}`,
      role: 'user',
      mode,
      content: text,
      createdAt: now,
    });
    if (!overrideText) setComposerText('');
    setIsBusy(true);
    setStatusError(null);

    try {
      if (mode === 'ask') {
        const history = activeMessages.slice(-8).map((m) => ({
          role: m.role,
          content: m.content,
        }));
        const res = await fetch('/api/sandbox/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: text,
            simulation: {
              title: activeSim.title,
              description: activeSim.description,
              category: activeSim.category,
              engine: activeSim.engine,
              code: activeSim.code,
              params: activeSim.params,
              actionLabel: activeSim.actionLabel,
              tips: activeSim.tips,
            },
            currentParams: paramValues,
            telemetry: { ...telemetry, selectedObject },
            history,
            model: activeModelId,
          }),
        });
        const data = (await res.json()) as { answer?: string; error?: string };
        if (!res.ok || !data.answer) {
          throw new Error(data.error || 'Не удалось получить ответ от ИИ.');
        }
        appendSimMessage(simId, {
          id: `msg_a_${Date.now()}`,
          role: 'assistant',
          mode: 'ask',
          content: data.answer,
          createdAt: Date.now(),
        });
      } else {
        const res = await fetch('/api/sandbox/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: text,
            mode: 'edit',
            currentSimulation: {
              title: activeSim.title,
              description: activeSim.description,
              category: activeSim.category,
              engine: activeSim.engine,
              code: activeSim.code,
              params: activeSim.params,
              actionLabel: activeSim.actionLabel,
              tips: activeSim.tips,
            },
            model: activeModelId,
          }),
        });
        const data = (await res.json()) as {
          simulation?: {
            title: string;
            description: string;
            category: SandboxCategory;
            engine: 'threejs' | 'canvas2d';
            code: string;
            params: SandboxParam[];
            actionLabel?: string;
            tips: string[];
          };
          summary?: string;
          error?: string;
        };
        if (!res.ok || !data.simulation) {
          throw new Error(data.error || 'Не удалось изменить симуляцию.');
        }

        const updated: SandboxSimulation = {
          id: activeSim.id,
          title: data.simulation.title,
          description: data.simulation.description,
          category: data.simulation.category,
          engine: data.simulation.engine,
          code: data.simulation.code,
          params: data.simulation.params,
          actionLabel: data.simulation.actionLabel,
          tips: data.simulation.tips,
          version: activeSim.version + 1,
          isPreset: false,
          createdAt: activeSim.createdAt,
          updatedAt: Date.now(),
        };

        onSaveSimulation(updated);
        setMobileView('scene');
        appendSimMessage(updated.id, {
          id: `msg_a_${Date.now()}`,
          role: 'assistant',
          mode: 'edit',
          content: data.summary || `Симуляция «${updated.title}» обновлена (v${updated.version}).`,
          createdAt: Date.now(),
        });
      }
    } catch (err) {
      appendSimMessage(simId, {
        id: `msg_e_${Date.now()}`,
        role: 'assistant',
        mode,
        content: err instanceof Error ? err.message : 'Произошла ошибка при обращении к ИИ.',
        createdAt: Date.now(),
        error: true,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleRepairError = async () => {
    if (!activeSim || !runtimeError || isRepairing) return;
    const allowed = await ensureUserConsent();
    if (!allowed) return;

    setIsRepairing(true);
    try {
      const res = await fetch('/api/sandbox/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulation: {
            title: activeSim.title,
            description: activeSim.description,
            category: activeSim.category,
            engine: activeSim.engine,
            code: activeSim.code,
            params: activeSim.params,
            actionLabel: activeSim.actionLabel,
            tips: activeSim.tips,
          },
          errorMessage: runtimeError,
          model: activeModelId,
        }),
      });
      const data = (await res.json()) as {
        simulation?: {
          title: string;
          description: string;
          category: SandboxCategory;
          engine: 'threejs' | 'canvas2d';
          code: string;
          params: SandboxParam[];
          actionLabel?: string;
          tips: string[];
        };
        summary?: string;
        error?: string;
      };
      if (!res.ok || !data.simulation) {
        throw new Error(data.error || 'Не удалось исправить ошибку.');
      }

      const repaired: SandboxSimulation = {
        id: activeSim.id,
        title: data.simulation.title,
        description: data.simulation.description,
        category: data.simulation.category,
        engine: data.simulation.engine,
        code: data.simulation.code,
        params: data.simulation.params,
        actionLabel: data.simulation.actionLabel,
        tips: data.simulation.tips,
        version: activeSim.version + 1,
        isPreset: false,
        createdAt: activeSim.createdAt,
        updatedAt: Date.now(),
      };
      onSaveSimulation(repaired);
      setRuntimeError(null);
      appendSimMessage(repaired.id, {
        id: `msg_r_${Date.now()}`,
        role: 'assistant',
        mode: 'repair',
        content: data.summary || 'Ошибка исправлена, симуляция перезапущена.',
        createdAt: Date.now(),
      });
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Ошибка автоисправления.');
    } finally {
      setIsRepairing(false);
    }
  };

  const handleAskAboutSelected = () => {
    if (!selectedObject) return;
    setDesktopTab('chat');
    setMobileView('chat');
    setChatMode('ask');
    void handleSubmitFollowUp(
      `Расскажи подробнее об объекте «${selectedObject.name}» и его роли в этой симуляции.`,
      'ask',
    );
  };

  const telemetryEntries = useMemo(() => {
    const entries: Array<[string, string]> = [];
    if (typeof telemetry.fps === 'number' && telemetry.fps > 0) {
      entries.push(['FPS', String(Math.round(telemetry.fps))]);
    }
    if (telemetry.metrics) {
      for (const [k, v] of Object.entries(telemetry.metrics)) {
        entries.push([k, String(v)]);
        if (entries.length >= 4) break;
      }
    }
    return entries;
  }, [telemetry]);

  const chatComposerBlock = (compact = false) => (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void (activeSim ? handleSubmitFollowUp() : handleSubmitCreate());
      }}
      className={compact ? 'space-y-2' : 'w-full max-w-2xl mx-auto space-y-2'}
    >
      {statusError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <span className="truncate">{statusError}</span>
          <button
            type="button"
            onClick={() => setStatusError(null)}
            className="shrink-0 text-rose-300 hover:text-white"
            aria-label="Скрыть ошибку"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {geminiConfigured === false && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Серверный ключ ИИ не настроен — создание новых симуляций временно недоступно.
        </div>
      )}

      {activeSim && (
        <div className="flex items-center gap-1.5 px-1">
          <button
            type="button"
            onClick={() => setChatMode('edit')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
              chatMode === 'edit'
                ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-text)] border border-[var(--cx-accent-border)]'
                : 'text-[var(--cx-text-dim)] hover:text-[var(--cx-text)] border border-transparent'
            }`}
          >
            <Wand2 className="h-3 w-3" />
            <span>Изменить</span>
          </button>
          <button
            type="button"
            onClick={() => setChatMode('ask')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
              chatMode === 'ask'
                ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-text)] border border-[var(--cx-accent-border)]'
                : 'text-[var(--cx-text-dim)] hover:text-[var(--cx-text)] border border-transparent'
            }`}
          >
            <MessageSquare className="h-3 w-3" />
            <span>Спросить</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              void handleSubmitFollowUp(
                'Кардинально усиль 3D-детализацию: обязательно добавь FX.makeSkyDome и FogExp2, замени MeshBasicMaterial на MeshStandardMaterial + HemisphereLight + 2 DirectionalLight, используй многочастные конструкторы window.SANDBOX_FX (createSkyscraper, createCarGroup, createTreeInstanced, createStreetLightInstanced, createFountain, createPlanetWithGlow, createStarfield, createGearMesh) и текстуры 512px, добавь плотное окружение, живую анимацию и смену освещения.',
                'edit',
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-surface)] px-2 py-1 text-[11px] font-medium text-[var(--cx-accent-text)] hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)] transition-colors disabled:opacity-45"
            title="Добавить максимум деталей, текстур и окружения"
          >
            <Sparkles className="h-3 w-3" />
            <span>Макс. детали</span>
          </button>
          <span className="ml-auto hidden sm:inline text-[11px] text-[var(--cx-text-dim)] truncate">
            {activeModelName}
          </span>
        </div>
      )}

      <div className="flex items-end gap-2 rounded-2xl border border-[var(--cx-border-strong)] bg-[var(--cx-input)] p-2 shadow-lg focus-within:border-[var(--cx-accent-border)] transition-colors">
        <textarea
          ref={inputRef}
          rows={compact ? 1 : 2}
          value={composerText}
          onChange={(e) => setComposerText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void (activeSim ? handleSubmitFollowUp() : handleSubmitCreate());
            }
          }}
          placeholder={
            activeSim
              ? chatMode === 'edit'
                ? compact
                  ? 'Что изменить в сцене?..'
                  : 'Что изменить в симуляции?..'
                : compact
                  ? 'Спросите о сцене...'
                  : 'Спросите о происходящем в симуляции...'
              : 'Опишите симуляцию или 3D-модель...'
          }
          disabled={isBusy}
          className={`flex-1 resize-none bg-transparent px-2 text-sm text-[var(--cx-text)] placeholder:text-[var(--cx-text-dim)] focus:outline-none disabled:opacity-60 max-h-32 ${
            compact ? 'min-h-[38px] leading-[22px] py-2' : 'py-1.5'
          }`}
        />
        <button
          type="submit"
          disabled={!composerText.trim() || isBusy}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--cx-accent-raw)] px-3.5 text-xs font-semibold text-[#060913] transition-opacity hover:opacity-90 disabled:opacity-40"
          aria-label={activeSim ? 'Отправить' : 'Создать симуляцию'}
        >
          {isBusy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          {!compact && <span className="hidden sm:inline">{activeSim ? 'Отправить' : 'Создать'}</span>}
        </button>
      </div>
    </form>
  );

  // ── Пустой экран как обычный чат (никакой предустановленной Солнечной системы!) ──
  if (!activeSim) {
    return (
      <div className="flex h-full w-full flex-col bg-[var(--cx-bg)] text-[var(--cx-text)] overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--cx-border)] bg-[var(--cx-sidebar)] px-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onOpenSidebarMobile}
              className="md:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
              aria-label="Открыть меню"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={onBackToChat}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-2.5 text-xs font-medium text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] transition-colors shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Чат</span>
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <FlaskConical className="h-4.5 w-4.5 shrink-0 text-[var(--cx-accent-text)]" />
              <span className="truncate text-sm font-semibold text-[var(--cx-text)]">AI Sandbox</span>
            </div>
          </div>
          <span className="hidden sm:inline text-xs text-[var(--cx-text-dim)]">{activeModelName}</span>
        </header>

        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-8">
          <div className="w-full max-w-2xl space-y-6">
            <div className="text-center space-y-2.5">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)]">
                <FlaskConical className="h-6 w-6 text-[var(--cx-accent-text)]" />
              </div>
              <h1 className="font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--cx-text)]">
                AI Sandbox
              </h1>
              <p className="mx-auto max-w-md text-sm text-[var(--cx-text-muted)] leading-relaxed">
                Опишите словами, что хотите создать — 3D-модель, физический опыт, механизм или виртуальную лабораторию. Codex соберёт интерактивную симуляцию прямо здесь.
              </p>
            </div>

            {isBusy && (
              <div className="flex items-center justify-center gap-3 rounded-2xl border border-[var(--cx-accent-border)] bg-[var(--cx-surface)] px-4 py-3.5 text-sm text-[var(--cx-text-body)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--cx-accent-text)]" />
                <span>Создаю и запускаю интерактивную симуляцию...</span>
              </div>
            )}

            {/* Примеры идей — только подсказки, ничего не загружается автоматически */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {EXAMPLE_PROMPTS.map((example) => (
                <button
                  key={example}
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleSubmitCreate(example)}
                  className="flex items-center gap-2.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-3.5 py-3 text-left text-xs text-[var(--cx-text-body)] transition-colors hover:border-[var(--cx-accent-border)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)] disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--cx-accent-text)]" />
                  <span className="line-clamp-2">{example}</span>
                </button>
              ))}
            </div>

            {/* Сохранённые симуляции пользователя, если они уже есть */}
            {simulations.length > 0 && (
              <div className="space-y-2.5 pt-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--cx-text-dim)]">
                  Ваши симуляции ({simulations.length})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {simulations.map((sim) => (
                    <div
                      key={sim.id}
                      className="flex items-start justify-between gap-2 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-3 hover:border-[var(--cx-accent-border)] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSimulation(sim.id);
                          setMobileView('scene');
                        }}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="text-xs font-semibold text-[var(--cx-text)] truncate">
                          {sim.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--cx-text-dim)] truncate">
                          {CATEGORY_LABELS[sim.category]} · {sim.engine === 'threejs' ? '3D' : '2D'} · v{sim.version}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSimulation(sim.id)}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--cx-text-dim)] hover:bg-rose-500/15 hover:text-rose-300 transition-colors"
                        aria-label={`Удалить «${sim.title}»`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 border-t border-[var(--cx-border)] bg-[var(--cx-sidebar)] px-3 py-3 pb-safe">
          {chatComposerBlock(false)}
        </div>
      </div>
    );
  }

  // ── Блок чата внутри активной симуляции ──
  const chatPanelContent = (
    <div className="flex flex-1 flex-col min-h-0">
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {activeMessages.length === 0 ? (
          <div className="py-6 text-center space-y-2">
            <Sparkles className="mx-auto h-5 w-5 text-[var(--cx-accent-text)] opacity-80" />
            <p className="text-xs text-[var(--cx-text-muted)] leading-relaxed">
              Напишите, как изменить эту симуляцию, или переключитесь на «Спросить», чтобы задать вопрос о происходящем.
            </p>
          </div>
        ) : (
          activeMessages.map((msg) => (
            <div
              key={msg.id}
              className={`rounded-xl px-3 py-2.5 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                msg.role === 'user'
                  ? 'ml-6 bg-[var(--cx-accent-soft)] border border-[var(--cx-accent-border)] text-[var(--cx-text)]'
                  : msg.error
                    ? 'mr-2 bg-rose-500/10 border border-rose-500/30 text-rose-200'
                    : 'mr-2 bg-[var(--cx-surface)] border border-[var(--cx-border)] text-[var(--cx-text-body)]'
              }`}
            >
              {msg.role === 'assistant' && !msg.error && (
                <div className="mb-1 text-[11px] font-medium text-[var(--cx-accent-text)]">
                  {msg.mode === 'edit'
                    ? 'Обновление симуляции'
                    : msg.mode === 'repair'
                      ? 'Автоисправление'
                      : msg.mode === 'create'
                        ? 'Создание сцены'
                        : 'Объяснение ИИ'}
                </div>
              )}
              {msg.content}
            </div>
          ))
        )}
        {isBusy && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-3 py-2.5 text-xs text-[var(--cx-text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--cx-accent-text)]" />
            <span>
              {chatMode === 'edit'
                ? 'Обновляю симуляцию...'
                : 'Отвечаю по состоянию сцены...'}
            </span>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {activeSim.tips.length > 0 && activeMessages.length <= 2 && (
        <div className="flex gap-1.5 overflow-x-auto px-3 pb-2 no-scrollbar">
          {activeSim.tips.slice(0, 3).map((tip) => (
            <button
              key={tip}
              type="button"
              disabled={isBusy}
              onClick={() => {
                const isQ = tip.trim().endsWith('?') || /^(как|почему|что|зачем|объясни)/i.test(tip.trim());
                void handleSubmitFollowUp(tip, isQ ? 'ask' : 'edit');
              }}
              className="shrink-0 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-surface)] px-2.5 py-1.5 text-[11px] text-[var(--cx-text-muted)] hover:border-[var(--cx-accent-border)] hover:text-[var(--cx-text)] transition-colors whitespace-nowrap"
            >
              {tip}
            </button>
          ))}
        </div>
      )}

      <div className="border-t border-[var(--cx-border)] p-3 pb-safe">
        {chatComposerBlock(true)}
      </div>
    </div>
  );

  // ── Блок параметров ──
  const controlsPanelContent = (
    <div className="flex-1 overflow-y-auto p-3.5 space-y-4 pb-safe">
      <div className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--cx-accent-text)]">
            {CATEGORY_LABELS[activeSim.category]}
          </span>
          <span className="text-[11px] font-mono text-[var(--cx-text-dim)]">
            {activeSim.engine === 'threejs' ? '3D' : '2D'} · v{activeSim.version}
          </span>
        </div>
        <h2 className="text-sm font-semibold text-[var(--cx-text)] leading-snug">
          {activeSim.title}
        </h2>
        <p className="text-xs text-[var(--cx-text-muted)] leading-relaxed">
          {activeSim.description}
        </p>
      </div>

      {/* Скорость для мобильных и десктопа */}
      <div className="flex items-center justify-between rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-3 py-2">
        <span className="text-xs font-medium text-[var(--cx-text-body)]">Скорость</span>
        <div className="flex items-center gap-1">
          {SPEED_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => handleSpeedChange(opt)}
              className={`rounded-lg px-2 py-1 text-[11px] font-mono transition-colors ${
                speed === opt
                  ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-text)] border border-[var(--cx-accent-border)]'
                  : 'text-[var(--cx-text-dim)] hover:text-[var(--cx-text)]'
              }`}
            >
              {opt}×
            </button>
          ))}
        </div>
      </div>

      {activeSim.actionLabel && (
        <button
          type="button"
          onClick={handleTriggerAction}
          className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--cx-accent-raw)] px-4 text-sm font-semibold text-[#060913] transition-opacity hover:opacity-95"
        >
          <Zap className="h-4 w-4" />
          <span>{activeSim.actionLabel}</span>
        </button>
      )}

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--cx-text-dim)]">
            Параметры
          </span>
          <button
            type="button"
            onClick={handleResetParamsOnly}
            className="text-xs text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
          >
            Сбросить
          </button>
        </div>

        {activeSim.params.length === 0 ? (
          <p className="text-xs text-[var(--cx-text-dim)]">
            Параметры не заданы. Попросите в чате добавить нужные регуляторы.
          </p>
        ) : (
          activeSim.params.map((param) => {
            const currentVal = Object.prototype.hasOwnProperty.call(paramValues, param.id)
              ? paramValues[param.id]
              : param.value;

            if (param.type === 'boolean') {
              const checked = Boolean(currentVal);
              return (
                <label
                  key={param.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-3 py-2.5 cursor-pointer"
                >
                  <span className="text-xs font-medium text-[var(--cx-text-body)]">
                    {param.label}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    onClick={(e) => {
                      e.preventDefault();
                      handleParamChange(param, !checked);
                    }}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      checked ? 'bg-[var(--cx-accent-raw)]' : 'bg-[var(--cx-border-strong)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                        checked ? 'translate-x-4.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </label>
              );
            }

            if (param.type === 'select' && param.options && param.options.length > 0) {
              return (
                <div
                  key={param.id}
                  className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-3 space-y-2"
                >
                  <label
                    htmlFor={`sbx-param-${param.id}`}
                    className="block text-xs font-medium text-[var(--cx-text-body)]"
                  >
                    {param.label}
                  </label>
                  <select
                    id={`sbx-param-${param.id}`}
                    value={String(currentVal)}
                    onChange={(e) => handleParamChange(param, e.target.value)}
                    className="min-h-[36px] w-full rounded-lg border border-[var(--cx-border)] bg-[var(--cx-input)] px-2.5 text-xs text-[var(--cx-text)] focus:border-[var(--cx-accent-border)] focus:outline-none"
                  >
                    {param.options.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              );
            }

            const numVal = Number(currentVal);
            const displayVal = Number.isFinite(numVal)
              ? param.step && param.step < 1
                ? numVal.toFixed(param.step < 0.1 ? 2 : 1)
                : String(Math.round(numVal * 100) / 100)
              : String(currentVal);

            return (
              <div
                key={param.id}
                className="rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label
                    htmlFor={`sbx-param-${param.id}`}
                    className="font-medium text-[var(--cx-text-body)]"
                  >
                    {param.label}
                  </label>
                  <span className="font-mono text-[var(--cx-accent-text)] shrink-0">
                    {displayVal}
                    {param.unit ? ` ${param.unit}` : ''}
                  </span>
                </div>
                <input
                  id={`sbx-param-${param.id}`}
                  type="range"
                  min={param.min ?? 0}
                  max={param.max ?? 100}
                  step={param.step ?? 1}
                  value={Number.isFinite(numVal) ? numVal : param.min ?? 0}
                  onChange={(e) => handleParamChange(param, Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--cx-border-strong)] accent-[var(--cx-accent-raw)]"
                />
              </div>
            );
          })
        )}
      </div>

      {/* Мои сохранённые симуляции */}
      {simulations.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-[var(--cx-border)]">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--cx-text-dim)]">
            Мои симуляции ({simulations.length})
          </div>
          <div className="space-y-1.5">
            {simulations.map((sim) => {
              const isActive = sim.id === activeSim.id;
              return (
                <div
                  key={sim.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 ${
                    isActive
                      ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)]'
                      : 'border-[var(--cx-border)] bg-[var(--cx-surface)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSimulation(sim.id);
                      setMobileView('scene');
                    }}
                    className="flex-1 min-w-0 text-left"
                  >
                    <div className="text-xs font-semibold text-[var(--cx-text)] truncate">
                      {sim.title}
                    </div>
                    <div className="text-[11px] text-[var(--cx-text-dim)] truncate">
                      {CATEGORY_LABELS[sim.category]} · v{sim.version}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSimulation(sim.id)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--cx-text-dim)] hover:bg-rose-500/15 hover:text-rose-300"
                    aria-label={`Удалить «${sim.title}»`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  // ── Блок интерактивной сцены ──
  const sceneStageContent = (
    <div className="relative flex flex-1 flex-col min-w-0 min-h-0 bg-[#070b14] overflow-hidden">
      {srcDoc ? (
        <iframe
          ref={iframeRef}
          key={activeSignature}
          title={activeSim.title}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          className="h-full w-full border-0 block"
        />
      ) : null}

      {/* Телеметрия (без backdrop-filter поверх WebGL) */}
      {telemetryEntries.length > 0 && (
        <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[68%]">
          {telemetryEntries.map(([label, val]) => (
            <div
              key={label}
              className="rounded-lg border border-white/12 bg-[#0b101d]/92 px-2.5 py-1 text-[11px] font-mono text-slate-200"
            >
              <span className="text-slate-400 mr-1.5">{label}:</span>
              <span className="text-white font-medium">{val}</span>
            </div>
          ))}
        </div>
      )}

      {/* Индикатор загрузки движка или запуска сцены */}
      {(isWaitingForBundle || (!isSceneReady && !runtimeError && !bundleError)) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#070b14]/70">
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-sidebar)] px-4 py-2.5 text-xs text-[var(--cx-text-body)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--cx-accent-text)]" />
            <span>
              {isWaitingForBundle ? 'Подготовка 3D-движка...' : 'Запуск симуляции...'}
            </span>
          </div>
        </div>
      )}

      {/* Ошибка загрузки пакета 3D */}
      {bundleError && !threeBundleCode && needsThreeBundle && (
        <div className="absolute inset-0 flex items-center justify-center p-4 bg-[#070b14]/90">
          <div className="max-w-sm rounded-2xl border border-rose-500/40 bg-[#1a0d12] p-4 text-center space-y-3">
            <AlertTriangle className="mx-auto h-6 w-6 text-rose-400" />
            <div className="text-xs text-rose-200">{bundleError}</div>
            <button
              type="button"
              onClick={() => {
                setBundleError(null);
                void preloadThreeSandboxBundle()
                  .then((code) => setThreeBundleCode(code))
                  .catch((e) => setBundleError(e instanceof Error ? e.message : 'Ошибка загрузки'));
              }}
              className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-400"
            >
              Повторить загрузку
            </button>
          </div>
        </div>
      )}

      {/* Карточка выбранного объекта */}
      {selectedObject && (
        <div className="absolute top-3 right-3 z-10 w-64 max-w-[calc(100%-24px)] rounded-xl border border-[var(--cx-accent-border)] bg-[#0b101d]/95 p-3 text-xs text-slate-200 shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold text-white leading-snug">{selectedObject.name}</div>
            <button
              type="button"
              onClick={() => setSelectedObject(null)}
              className="text-slate-400 hover:text-white"
              aria-label="Закрыть карточку объекта"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {selectedObject.details && (
            <p className="mt-1 text-[11px] text-slate-300 leading-relaxed">
              {selectedObject.details}
            </p>
          )}
          {selectedObject.metrics && Object.keys(selectedObject.metrics).length > 0 && (
            <div className="mt-2 space-y-1 border-t border-white/10 pt-2">
              {Object.entries(selectedObject.metrics)
                .slice(0, 6)
                .map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-400">{k}</span>
                    <span className="font-mono text-white">{String(v)}</span>
                  </div>
                ))}
            </div>
          )}
          <button
            type="button"
            onClick={handleAskAboutSelected}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] py-1.5 text-[11px] font-medium text-[var(--cx-text)] hover:bg-[var(--cx-accent-soft-hover)] transition-colors"
          >
            <MessageSquare className="h-3 w-3" />
            <span>Спросить ИИ об объекте</span>
          </button>
        </div>
      )}

      {/* Баннер ошибки с автоисправлением */}
      {runtimeError && (
        <div className="absolute top-3 left-3 right-3 z-20 mx-auto max-w-xl rounded-xl border border-rose-500/40 bg-[#1a0d12]/95 p-3 shadow-lg">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold text-rose-200">
                Ошибка при запуске симуляции
              </div>
              <p className="mt-0.5 text-[11px] font-mono text-rose-300/90 break-words">
                {runtimeError}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleRepairError()}
                  disabled={isRepairing}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-400 disabled:opacity-50"
                >
                  {isRepairing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wrench className="h-3.5 w-3.5" />
                  )}
                  <span>{isRepairing ? 'Исправляю...' : 'Исправить с помощью ИИ'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleRestart}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Повторить</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Компактная строка команд на мобильной вкладке «Сцена» */}
      <div className="lg:hidden border-t border-[var(--cx-border)] bg-[var(--cx-sidebar)] p-2.5 pb-safe">
        {chatComposerBlock(true)}
      </div>

      {/* Оверлей обновления кода */}
      {isBusy && chatMode === 'edit' && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#070b14]/55">
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-sidebar)] px-4 py-2.5 text-xs text-[var(--cx-text)] shadow-xl">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--cx-accent-text)]" />
            <span>Обновляю симуляцию...</span>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div ref={stageRef} className="relative flex h-full w-full flex-col bg-[var(--cx-bg)] text-[var(--cx-text)] overflow-hidden">
      {/* Верхняя панель */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--cx-border)] bg-[var(--cx-sidebar)] px-2.5 sm:px-3">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <button
            type="button"
            onClick={onOpenSidebarMobile}
            className="md:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
            aria-label="Открыть меню"
          >
            <Menu className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={handleNewSandbox}
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] px-2.5 text-xs font-medium text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)] shrink-0"
            title="Новая симуляция"
          >
            <Plus className="h-3.5 w-3.5 text-[var(--cx-accent-text)]" />
            <span className="hidden sm:inline">Новая</span>
          </button>

          <div className="flex items-center gap-1.5 min-w-0">
            <span className="truncate text-sm font-semibold text-[var(--cx-text)]">
              {activeSim.title}
            </span>
            <span className="hidden xl:inline-flex items-center gap-1 rounded-md border border-[var(--cx-border)] bg-[var(--cx-surface)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--cx-text-dim)] shrink-0">
              <Box className="h-2.5 w-2.5" />
              {activeSim.engine === 'threejs' ? '3D' : '2D'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleTogglePause}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] px-2.5 sm:px-3 text-xs font-medium text-[var(--cx-text)] hover:bg-[var(--cx-accent-soft-hover)]"
            title={isPaused ? 'Запуск' : 'Пауза'}
          >
            {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{isPaused ? 'Запуск' : 'Пауза'}</span>
          </button>

          <button
            type="button"
            onClick={handleRestart}
            className="inline-flex h-9 w-9 sm:w-auto sm:px-2.5 items-center justify-center gap-1.5 rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] text-xs font-medium text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)]"
            title="Перезапустить"
            aria-label="Перезапустить"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Сброс</span>
          </button>

          <button
            type="button"
            onClick={() => setCodeModalOpen(true)}
            className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
            title="Код симуляции"
            aria-label="Код симуляции"
          >
            <Code2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            className="hidden md:inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--cx-border)] bg-[var(--cx-surface)] text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] hover:text-[var(--cx-text)]"
            title="Полный экран"
            aria-label="Полный экран"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Мобильный переключатель Сцена / Чат / Параметры */}
      <div className="lg:hidden flex shrink-0 items-center gap-1 border-b border-[var(--cx-border)] bg-[var(--cx-sidebar)] px-2.5 py-1.5">
        <button
          type="button"
          onClick={() => setMobileView('scene')}
          className={`flex flex-1 min-h-[34px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
            mobileView === 'scene'
              ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-text)] border border-[var(--cx-accent-border)]'
              : 'text-[var(--cx-text-muted)] border border-transparent'
          }`}
        >
          <Box className="h-3.5 w-3.5" />
          <span>Сцена</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileView('chat')}
          className={`flex flex-1 min-h-[34px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
            mobileView === 'chat'
              ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-text)] border border-[var(--cx-accent-border)]'
              : 'text-[var(--cx-text-muted)] border border-transparent'
          }`}
        >
          <Bot className="h-3.5 w-3.5" />
          <span>Чат</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileView('controls')}
          className={`flex flex-1 min-h-[34px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
            mobileView === 'controls'
              ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-text)] border border-[var(--cx-accent-border)]'
              : 'text-[var(--cx-text-muted)] border border-transparent'
          }`}
        >
          <Sliders className="h-3.5 w-3.5" />
          <span>Параметры</span>
        </button>
      </div>

      {/* Unified single-iframe workspace: NEVER mount two WebGL iframes simultaneously! */}
      <div className="flex flex-1 flex-col lg:flex-row min-h-0 overflow-hidden">
        <div
          className={`${
            mobileView === 'scene' ? 'flex' : 'hidden lg:flex'
          } flex-1 min-w-0 min-h-0 flex-col overflow-hidden`}
        >
          {sceneStageContent}
        </div>

        <aside
          className={`${
            mobileView !== 'scene' ? 'flex' : 'hidden lg:flex'
          } flex-1 lg:flex-none lg:w-[360px] shrink-0 flex-col min-h-0 lg:border-l border-[var(--cx-border)] bg-[var(--cx-sidebar)] overflow-hidden`}
        >
          {/* Desktop tab bar */}
          <div className="hidden lg:flex items-center gap-1 border-b border-[var(--cx-border)] px-2 py-2">
            <button
              type="button"
              onClick={() => setDesktopTab('chat')}
              className={`flex flex-1 min-h-[34px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                desktopTab === 'chat'
                  ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-text)] border border-[var(--cx-accent-border)]'
                  : 'text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] border border-transparent'
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              <span>Чат</span>
            </button>
            <button
              type="button"
              onClick={() => setDesktopTab('controls')}
              className={`flex flex-1 min-h-[34px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                desktopTab === 'controls'
                  ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-text)] border border-[var(--cx-accent-border)]'
                  : 'text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] border border-transparent'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>Параметры</span>
            </button>
            <button
              type="button"
              onClick={() => setDesktopTab('library')}
              className={`flex flex-1 min-h-[34px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                desktopTab === 'library'
                  ? 'bg-[var(--cx-accent-soft)] text-[var(--cx-text)] border border-[var(--cx-accent-border)]'
                  : 'text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)] border border-transparent'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Сцены</span>
            </button>
          </div>

          {/* Mobile Chat / Controls */}
          <div className={`${mobileView === 'chat' ? 'flex' : 'hidden'} lg:hidden flex-1 flex-col min-h-0`}>
            {chatPanelContent}
          </div>
          <div className={`${mobileView === 'controls' ? 'flex' : 'hidden'} lg:hidden flex-1 flex-col min-h-0`}>
            {controlsPanelContent}
          </div>

          {/* Desktop Tabs */}
          <div className={`${desktopTab === 'chat' ? 'lg:flex' : 'lg:hidden'} hidden flex-1 flex-col min-h-0`}>
            {chatPanelContent}
          </div>
          <div className={`${desktopTab === 'controls' ? 'lg:flex' : 'lg:hidden'} hidden flex-1 flex-col min-h-0`}>
            {controlsPanelContent}
          </div>
          <div className={`${desktopTab === 'library' ? 'lg:flex' : 'lg:hidden'} hidden flex-1 flex-col min-h-0 overflow-y-auto p-3.5 space-y-2.5`}>
            <button
              type="button"
              onClick={handleNewSandbox}
              className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)] text-xs font-semibold text-[var(--cx-text)] hover:bg-[var(--cx-accent-soft-hover)]"
            >
              <Plus className="h-4 w-4" />
              <span>Создать новую симуляцию</span>
            </button>
            {simulations.length === 0 ? (
              <p className="py-6 text-center text-xs text-[var(--cx-text-dim)]">
                Здесь будут храниться все созданные вами симуляции.
              </p>
            ) : (
              simulations.map((sim) => {
                const isActive = sim.id === activeSim.id;
                return (
                  <div
                    key={sim.id}
                    className={`flex items-start justify-between gap-2 rounded-xl border p-3 ${
                      isActive
                        ? 'border-[var(--cx-accent-border)] bg-[var(--cx-accent-soft)]'
                        : 'border-[var(--cx-border)] bg-[var(--cx-surface)] hover:bg-[var(--cx-hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSimulation(sim.id);
                        setDesktopTab('chat');
                      }}
                      className="flex-1 min-w-0 text-left"
                    >
                      <div className="text-xs font-semibold text-[var(--cx-text)] truncate">
                        {sim.title}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--cx-text-dim)] truncate">
                        {CATEGORY_LABELS[sim.category]} · {sim.engine === 'threejs' ? '3D' : '2D'} · v{sim.version}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSimulation(sim.id)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--cx-text-dim)] hover:bg-rose-500/15 hover:text-rose-300"
                      aria-label={`Удалить «${sim.title}»`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>

      {/* Модальное окно просмотра кода */}
      {codeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/75" onClick={() => setCodeModalOpen(false)} />
          <div className="relative z-10 flex max-h-[85vh] w-full max-w-4xl flex-col rounded-2xl border border-[var(--cx-border-strong)] bg-[var(--cx-sidebar)] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--cx-border)] px-4 py-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[var(--cx-text)] truncate">
                  Код: {activeSim.title}
                </h3>
                <p className="text-[11px] text-[var(--cx-text-dim)]">
                  Выполняется изолированно без доступа к сети, cookie и токенам.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-surface)] px-3 text-xs text-[var(--cx-text-body)] hover:bg-[var(--cx-hover)]"
                >
                  {codeCopied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{codeCopied ? 'Скопировано' : 'Копировать'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCodeModalOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--cx-text-muted)] hover:bg-[var(--cx-hover)]"
                  aria-label="Закрыть"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto bg-[#070b14] p-4 text-[11px] leading-relaxed font-mono text-slate-200">
              <code>{activeSim.code}</code>
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
