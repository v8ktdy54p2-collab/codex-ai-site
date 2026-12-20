import type { GoogleGenAI } from '@google/genai';

export type SandboxCategory =
  | 'space'
  | 'physics'
  | 'mechanics'
  | 'city'
  | 'lab'
  | 'nature'
  | 'custom';

export type SandboxEngine = 'threejs' | 'canvas2d';

export interface SandboxParamOption {
  value: string;
  label: string;
}

export interface SandboxParam {
  id: string;
  label: string;
  type: 'range' | 'boolean' | 'select';
  min?: number;
  max?: number;
  step?: number;
  value: number | boolean | string;
  unit?: string;
  options?: SandboxParamOption[];
}

export interface SandboxSimulationPayload {
  id?: string;
  title: string;
  description: string;
  category: SandboxCategory;
  engine: SandboxEngine;
  code: string;
  params: SandboxParam[];
  actionLabel?: string;
  tips: string[];
  version?: number;
}

export interface SandboxGenerationResult {
  simulation: SandboxSimulationPayload;
  summary: string;
  modelUsed: string;
}

export interface SandboxAskHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface SandboxAskResult {
  answer: string;
  modelUsed: string;
}

const VALID_CATEGORIES = new Set<SandboxCategory>([
  'space',
  'physics',
  'mechanics',
  'city',
  'lab',
  'nature',
  'custom',
]);

const VALID_ENGINES = new Set<SandboxEngine>(['threejs', 'canvas2d']);

function parseJsonObjectLoose(raw: string): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  // Strip markdown code fences if present
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(cleaned);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Attempt extracting outermost JSON object
  }
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first !== -1 && last > first) {
    const slice = cleaned.slice(first, last + 1);
    try {
      const parsed = JSON.parse(slice) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function stripOuterCodeFence(code: string): string {
  const trimmed = code.trim();
  const match = /^```(?:html|js|javascript|ts|typescript)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

function sanitizeParamId(raw: unknown, index: number): string {
  const base = typeof raw === 'string' ? raw.trim().replace(/[^a-zA-Z0-9_]/g, '_') : '';
  if (base && /^[a-zA-Z_]/.test(base)) {
    return base.slice(0, 40);
  }
  return `param_${index + 1}`;
}

function sanitizeParams(raw: unknown): SandboxParam[] {
  if (!Array.isArray(raw)) return [];
  const usedIds = new Set<string>();
  const out: SandboxParam[] = [];

  for (let i = 0; i < raw.length && out.length < 10; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    let id = sanitizeParamId(obj.id, i);
    if (usedIds.has(id)) {
      id = `${id}_${i + 1}`;
    }
    usedIds.add(id);

    const label = (typeof obj.label === 'string' ? obj.label.trim() : '').slice(0, 64) || id;
    const typeRaw = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : 'range';

    if (typeRaw === 'boolean') {
      out.push({
        id,
        label,
        type: 'boolean',
        value: Boolean(obj.value),
      });
      continue;
    }

    if (typeRaw === 'select' && Array.isArray(obj.options)) {
      const options: SandboxParamOption[] = [];
      for (const opt of obj.options) {
        if (!opt || typeof opt !== 'object') continue;
        const o = opt as Record<string, unknown>;
        const val = typeof o.value === 'string' ? o.value.trim().slice(0, 40) : '';
        const optLabel = typeof o.label === 'string' ? o.label.trim().slice(0, 60) : val;
        if (val) options.push({ value: val, label: optLabel });
        if (options.length >= 8) break;
      }
      if (options.length >= 2) {
        const currentVal = typeof obj.value === 'string' && options.some((o) => o.value === obj.value)
          ? obj.value
          : options[0].value;
        out.push({
          id,
          label,
          type: 'select',
          value: currentVal,
          options,
        });
        continue;
      }
    }

    // Default to range
    const rawMin = Number(obj.min);
    const rawMax = Number(obj.max);
    const min = Number.isFinite(rawMin) ? rawMin : 0;
    const max = Number.isFinite(rawMax) && rawMax > min ? rawMax : min + 100;
    const rawStep = Number(obj.step);
    const span = max - min;
    const step =
      Number.isFinite(rawStep) && rawStep > 0 && rawStep <= span
        ? rawStep
        : span <= 2
          ? 0.05
          : span <= 20
            ? 0.5
            : 1;
    const rawValue = Number(obj.value);
    const value = Number.isFinite(rawValue)
      ? Math.max(min, Math.min(max, rawValue))
      : min + span * 0.5;
    const unit =
      typeof obj.unit === 'string' && obj.unit.trim() ? obj.unit.trim().slice(0, 16) : undefined;

    out.push({
      id,
      label,
      type: 'range',
      min,
      max,
      step,
      value,
      ...(unit ? { unit } : {}),
    });
  }

  return out;
}

function cleanGeneratedSimulationCode(raw: string): string {
  let code = stripOuterCodeFence(raw || '');
  // Strip any stray ===META===, ===CODE===, ===END=== markers anywhere (leading, trailing, duplicate, or standalone)
  code = code
    .replace(/^\s*===(?:META|CODE|END)===\s*/gi, '')
    .replace(/\s*===(?:META|CODE|END)===\s*$/gi, '')
    .replace(/(?:^|\r?\n)\s*===(?:META|CODE|END)===\s*(?=\r?\n|$)/gi, '\n')
    .replace(/===(?:META|CODE|END)===/gi, '')
    .trim();
  // Re-strip markdown fences if a marker hid them
  code = stripOuterCodeFence(code);
  // If HTML document exists with stray prefix text before <!DOCTYPE or <html>, trim the prefix
  const docMatch = /<!doctype\s+html/i.exec(code);
  const htmlStartMatch = /<html[\s>]/i.exec(code);
  const startIdx = docMatch
    ? docMatch.index
    : htmlStartMatch
      ? htmlStartMatch.index
      : -1;
  if (startIdx > 0) {
    code = code.slice(startIdx).trim();
  }
  // If trailing text/markers appear after </html>, cut them off cleanly
  const htmlEndIdx = code.toLowerCase().lastIndexOf('</html>');
  if (htmlEndIdx !== -1) {
    code = code.slice(0, htmlEndIdx + '</html>'.length).trim();
  }
  return code;
}

function sanitizeSimulationPayload(
  parsed: Record<string, unknown>,
  fallback?: SandboxSimulationPayload,
): SandboxSimulationPayload {
  const title =
    (typeof parsed.title === 'string' ? parsed.title.trim() : '')
      .slice(0, 120) ||
    fallback?.title ||
    'Интерактивная симуляция';

  const description =
    (typeof parsed.description === 'string' ? parsed.description.trim() : '')
      .slice(0, 600) ||
    fallback?.description ||
    'Интерактивная 3D-симуляция Codex AI.';

  const catRaw = typeof parsed.category === 'string' ? parsed.category.trim().toLowerCase() : '';
  const category: SandboxCategory = VALID_CATEGORIES.has(catRaw as SandboxCategory)
    ? (catRaw as SandboxCategory)
    : fallback?.category || 'custom';

  const engRaw = typeof parsed.engine === 'string' ? parsed.engine.trim().toLowerCase() : '';
  const engine: SandboxEngine = VALID_ENGINES.has(engRaw as SandboxEngine)
    ? (engRaw as SandboxEngine)
    : fallback?.engine || 'threejs';

  const rawCode = typeof parsed.code === 'string' ? cleanGeneratedSimulationCode(parsed.code) : '';
  const code = rawCode.slice(0, 118000);
  if (!code || code.length < 80) {
    throw new Error('EMPTY_SIMULATION_CODE');
  }

  const parsedParams = sanitizeParams(parsed.params);
  const params = parsedParams.length > 0 ? parsedParams : fallback?.params || [];

  const actionLabel =
    typeof parsed.actionLabel === 'string' && parsed.actionLabel.trim()
      ? parsed.actionLabel.trim().slice(0, 80)
      : undefined;

  const rawTips = Array.isArray(parsed.tips) ? parsed.tips : [];
  const tips = rawTips
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .map((t) => t.trim().slice(0, 140))
    .slice(0, 5);

  return {
    title,
    description,
    category,
    engine,
    code,
    params,
    ...(actionLabel ? { actionLabel } : {}),
    tips:
      tips.length > 0
        ? tips
        : [
            'Как работает эта модель?',
            'Измени освещение на ночное или более контрастное',
            'Добавь больше деталей и плавной анимации',
          ],
  };
}

function parseDelimitedSimulationResponse(raw: string): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'string') return null;
  const metaMarker = '===META===';
  const codeMarker = '===CODE===';
  const metaIdx = raw.indexOf(metaMarker);
  const codeIdx = raw.indexOf(codeMarker);
  if (metaIdx === -1 || codeIdx === -1 || codeIdx <= metaIdx) {
    const jsonParsed = parseJsonObjectLoose(raw);
    if (jsonParsed && typeof jsonParsed.code === 'string') {
      return { ...jsonParsed, code: cleanGeneratedSimulationCode(jsonParsed.code) };
    }
    return jsonParsed;
  }
  const metaSlice = raw.slice(metaIdx + metaMarker.length, codeIdx).trim();
  const codeSlice = cleanGeneratedSimulationCode(raw.slice(codeIdx + codeMarker.length));
  const meta = parseJsonObjectLoose(metaSlice);
  if (!meta) return null;
  if (!codeSlice || codeSlice.length < 120) return null;
  // Reject truncated HTML where a <script> tag was never closed
  const hasScriptOpen = /<script[\s>]/i.test(codeSlice);
  const hasScriptClose = /<\/script>/i.test(codeSlice);
  if (hasScriptOpen && !hasScriptClose) return null;
  return {
    ...meta,
    code: codeSlice,
  };
}

function buildGenerateSystemPrompt(): string {
  return `Ты — ведущий 3D-художник и старший инженер по интерактивной WebGL/Three.js-графике и физическим симуляциям в Codex AI.
Твоя задача — создавать ВПЕЧАТЛЯЮЩИЕ, ПЛОТНО ДЕТАЛИЗИРОВАННЫЕ, ПОЛНОЦЕННО РАБОТАЮЩИЕ интерактивные симуляции уровня витринного портфолио (КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО делать пустую плоскость с парой кубиков!).

ФОРМАТ ОТВЕТА — СТРОГО ДВА БЛОКА (без лишнего текста до или после):
===META===
{
  "title": "Короткое название на русском (до 60 символов)",
  "description": "Понятное описание происходящего и физики (до 240 символов)",
  "category": "space" | "physics" | "mechanics" | "city" | "lab" | "nature" | "custom",
  "engine": "threejs" | "canvas2d",
  "params": [
    { "id": "snake_case_id", "label": "Название на русском", "type": "range", "min": 0, "max": 100, "step": 1, "value": 50, "unit": "ед." },
    { "id": "flag_id", "label": "Переключатель", "type": "boolean", "value": true },
    { "id": "mode_id", "label": "Режим", "type": "select", "value": "opt1", "options": [{"value":"opt1","label":"Вариант 1"},{"value":"opt2","label":"Вариант 2"}] }
  ],
  "actionLabel": "Короткая подпись кнопки действия (напр. 'Запустить импульс')",
  "tips": ["Короткий вопрос или команда 1", "Короткий вопрос или команда 2", "Короткий вопрос или команда 3"],
  "summary": "1–2 коротких предложения на русском о том, что создано или изменено"
}
===CODE===
<!DOCTYPE html>
<html lang="ru">
<head>...</head>
<body>
<script type="module">
...ЧИСТЫЙ, ПОЛНЫЙ, МНОГОСТРОЧНЫЙ КОД (БЕЗ markdown-ограждений)...
</script>
</body>
</html>
(Маркер ===CODE=== пиши СТРОГО ОДИН РАЗ между JSON и <!DOCTYPE html>. После </html> НЕ пиши ===CODE===, ===END=== или любые комментарии!)

КРИТИЧЕСКИЕ ТЕХНИЧЕСКИЕ ТРЕБОВАНИЯ:
1. Для 3D-симуляций ("threejs") используй ТОЛЬКО локальные импорты:
   import * as THREE from 'three';
   import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
   ЗАПРЕЩЕНЫ любые внешние URL, CDN, https://, Google Fonts, fetch(), XMLHttpRequest, <meta Content-Security-Policy> и <script type="importmap">.
2. Мост управления window.SANDBOX:
   - window.SANDBOX.params — объект текущих значений параметров.
   - window.SANDBOX.isPaused — boolean (при true ставь dt = 0 для физики/движения, но продолжай OrbitControls и render).
   - window.SANDBOX.speed — число (множитель скорости).
   - window.SANDBOX.getParam(id, fallback) — безопасное чтение параметра.
   - window.SANDBOX.onCommand((cmd) => { ... }) — обрабатывай setParam (cmd.id, cmd.value), triggerAction, reset, pause, resume, setSpeed.
   - window.SANDBOX.reportTelemetry({ fps, simTime, metrics: { "Ключ": "Значение" } }) — передавай реальный FPS (считаемый через performance.now()).
   - window.SANDBOX.reportObjectSelect({ name, details, metrics }) — при клике Raycaster (сдвиг pointerdown->pointerup < 6px).
   - window.SANDBOX.reportReady() — ОДИН раз после успешного запуска сцены.
   - window.SANDBOX.reportError(msg) — в catch при ошибке.
3. ВСТРОЕННАЯ БИБЛИОТЕКА ДЕТАЛИЗАЦИИ window.SANDBOX_FX (0 мс, 512×512 текстуры + многочастные 3D-конструкторы):
   const FX = window.SANDBOX_FX;
   // Небо-градиент + согласованный туман горизонта (ОБЯЗАТЕЛЬНО!):
   const sky = FX.makeSkyDome(0x16335c, 0x4f7fb0, 0xcadbf0, 520); scene.add(sky);
   scene.fog = new THREE.FogExp2(0xcadbf0, 0.0042);
   // Чёткие текстуры:
   FX.makeWindowTextures({ cols, floors, wallColor, glassColor, litRatio, seed, repeatX, repeatY }) -> { map, emissiveMap }
   FX.makeAsphaltTexture(repeatX, repeatY, withLines)
   FX.makeGrassTexture(repeatX, repeatY)
   FX.makeConcreteTexture(repeatX, repeatY, baseHex)
   FX.makeMetalTexture(repeatX, repeatY, baseHex)
   FX.makeWaterTexture(repeatX, repeatY)
   FX.makePlanetTexture('earth' | 'sun' | 'mars' | 'jupiter' | 'moon')
   // Готовые многочастные 3D-конструкторы (свободно комбинируй, масштабируй, крась и дополняй СВОЕЙ геометрией!):
   FX.createSkyscraper({ width, depth, height, style: 'glass'|'artdeco'|'cylinder'|'residential', seed, helipad }) -> Group (10–14 деталей: стилобат, лобби, 512px окна, карнизы, setback, корона, HVAC, вертолётная площадка или шпиль с маячком; передавай ЦЕЛЫЙ seed 1..12; userData.emissiveMaterial для смены дня/ночи!)
   FX.createCarGroup(bodyHex) -> Group (кузов, кабина, тонированное стекло, 4 колеса, фары спереди +Z, стоп-сигналы сзади -Z; при движении по ±X поворачивай rotation.y = ±Math.PI/2!)
   FX.createTreeInstanced([[x,y,z], ...], scaleFactor) -> Group (InstancedMesh стволы + 2-ярусные кроны!)
   FX.createStreetLightInstanced([{x,y,z,rot}, ...], scaleFactor) -> Group (InstancedMesh столбы + плафоны!)
   FX.createFountain(radius) -> Group (бассейн, вода, чаша + струи; вызывай group.userData.update(t) в анимации!)
   FX.createStarfield(count, radius) -> Points (цветные звёзды для космоса!)
   FX.createPlanetWithGlow(kind, radius, glowHex) -> Group (планета + BackSide атмосфера!)
   FX.createGearMesh({ teeth, radius, toothHeight, thickness, color }) -> Mesh (шестерня с фасками!)

4. ОБЯЗАТЕЛЬНЫЕ СТАНДАРТЫ КАЧЕСТВА:
   - НИКОГДА не используй MeshBasicMaterial для стен, зданий, земли, машин или механизмов (кроме неба, лампочек, фар, маячков и голограмм)! ВСЕГДА используй MeshStandardMaterial + освещение:
     * const hemi = new THREE.HemisphereLight(0xdcebff, 0x3b485c, 1.35); scene.add(hemi);
     * const sun = new THREE.DirectionalLight(0xfff1d6, 2.0); sun.position.set(120, 180, 90); scene.add(sun);
     * const rim = new THREE.DirectionalLight(0x7dd3fc, 0.85); rim.position.set(-100, 80, -120); scene.add(rim);
     (Максимум 3–4 источника света, ЗАПРЕЩЕНЫ PointLight в циклах!)
   - Для ГОРОДА / МЕГАПОЛИСА:
     * Большая база земли (например 480×480) + сетка асфальтированных проспектов (FX.makeAsphaltTexture) + приподнятые тротуары (FX.makeConcreteTexture) + белые полосы переходов.
     * 36–56 зданий (сетка примерно -3..3) строго внутри площади земли через FX.createSkyscraper(...) (в центре выше, по краям ниже, чередуй 'glass'/'artdeco'/'cylinder'/'residential' и целый seed!). Собирай массив emissiveMaterials = b.userData.emissiveMaterial для живого переключения День/Закат/Ночь!
     * Центральный ПАРК: газон (FX.makeGrassTexture), дорожки, FX.createFountain(7) с обновлением в цикле, скамейки и 70–130 деревьев через FX.createTreeInstanced(...).
     * 40–80 фонарей вдоль улиц через FX.createStreetLightInstanced(...) + 30–50 едущих машин через FX.createCarGroup(...) по полосам в обе стороны!
     * Мерцающие красные маячки на шпилях (traverse -> obj.userData.isBeacon).
     * Параметры: «Время суток» (range 0..24 или select день/закат/ночь), «Скорость трафика», «Плотность тумана».
   - Для МЕХАНИЗМА / ДВИГАТЕЛЯ / ЛАБОРАТОРИИ:
     * Станина/стенд (makeMetalTexture), шестерни (FX.createGearMesh), валы, движущиеся поршни с кольцами, фланцы, десятки болтов (InstancedMesh), прозрачный стеклянный кожух, датчики, трубы, живые частицы/искры!
   - Для КОСМОСА / ПЛАНЕТ:
     * FX.createPlanetWithGlow(...), кольца с текстурой/прозрачностью, спутники, пояс астероидов (InstancedMesh), FX.createStarfield(2000, 900), орбитальные линии, плавная физика орбит!
   - Для ПРИРОДЫ / ФИЗИКИ / ВОДЫ:
     * Рельефный ландшафт с вершинной окраской, анимированная вода (makeWaterTexture), деревья/камни (InstancedMesh), частицы, реальные формулы физики и интерактивная кнопка действия!

5. ПРОИЗВОДИТЕЛЬНОСТЬ И ВЗАИМОДЕЙСТВИЕ (60 FPS даже на iPhone Safari!):
   - НЕ включай renderer.shadowMap.enabled = true и не используй PMREMGenerator.
   - НЕ добавляй backdrop-filter / blur CSS поверх канваса.
   - Реализуй Raycaster-выбор объектов (pointerdown -> pointerup < 6px) с подробным описанием в window.SANDBOX.reportObjectSelect().
   - Добавь OrbitControls (enableDamping = true, maxPolarAngle = Math.PI * 0.485 для земли). Если aspect < 1 (телефон), отодвинь камеру чуть дальше!
   - Добавь window.addEventListener('resize', ...) и считай реальный FPS через performance.now().
6. ПРИ РЕДАКТИРОВАНИИ («улучши», «добавь детализацию», «сделай реалистичнее»):
   - Реально перестрой и углуби сцену: замени примитивные коробки на FX.createSkyscraper / FX.createCarGroup / FX.createTreeInstanced / FX.createStreetLightInstanced / FX.createFountain / FX.createGearMesh / FX.createPlanetWithGlow, добавь skyDome, FogExp2, MeshStandardMaterial, нормальное освещение и живые анимации!
7. Для 2D-лабораторий ("canvas2d") создавай чёткий HiDPI HTML5 <canvas> с физическими формулами, перетаскиванием объектов, сеткой, векторами и графиками.
8. Все тексты в интерфейсе, метрики, названия объектов, советы и summary — строго на русском языке.`;
}

function isLowDetailThreeScene(code: string): boolean {
  if (!code || !/\bTHREE\./.test(code)) return false;
  const lineCount = code.split('\n').length;
  const hasLighting = /HemisphereLight|DirectionalLight/.test(code);
  const usesSandboxFx = /SANDBOX_FX/.test(code);
  const hasMeshBasicOnly = /MeshBasicMaterial/.test(code) && !/MeshStandardMaterial|createSkyscraper|createPlanetWithGlow|createGearMesh/.test(code);
  return lineCount < 65 || !hasLighting || !usesSandboxFx || hasMeshBasicOnly;
}

async function callGeminiStructured(
  ai: GoogleGenAI,
  modelsToTry: string[],
  system: string,
  prompt: string,
  signal: AbortSignal,
): Promise<{ parsed: Record<string, unknown>; modelUsed: string }> {
  let lastError: unknown = null;

  for (const model of modelsToTry) {
    if (signal.aborted) {
      throw new Error('ABORTED');
    }
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: system,
          temperature: 0.45,
          maxOutputTokens: 16384,
          ...(model === 'gemini-3.1-flash-lite'
            ? { thinkingConfig: { thinkingLevel: 'LOW' as never } }
            : {}),
          abortSignal: signal,
        },
      });
      const text = resp.text || '';
      const parsed = parseDelimitedSimulationResponse(text);
      if (parsed) {
        return { parsed, modelUsed: model };
      }
      lastError = new Error(`Модель ${model} вернула некорректный формат симуляции.`);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (!signal.aborted) {
        try {
          const interaction = await ai.interactions.create({
            model,
            input: prompt,
            system_instruction: system,
            generation_config: {
              temperature: 0.45,
              max_output_tokens: 16384,
            },
            store: false,
          });
          const text = interaction.output_text || '';
          const parsed = parseDelimitedSimulationResponse(text);
          if (parsed) {
            return { parsed, modelUsed: model };
          }
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }
      if (/401|403|API_KEY_INVALID|PERMISSION_DENIED/.test(msg)) {
        throw err;
      }
    }
  }

  throw lastError || new Error('Не удалось сгенерировать симуляцию.');
}

function buildModelsList(requestedModel: string, backupModel: string): string[] {
  const list: string[] = [];
  const add = (m: string) => {
    if (m && !list.includes(m)) list.push(m);
  };
  // Prefer fast structured output model first to avoid 50s timeout failover on mobile LTE
  add('gemini-3.1-flash-lite');
  add(requestedModel);
  add(backupModel);
  return list;
}

export async function generateOrEditSimulation(
  ai: GoogleGenAI,
  options: {
    prompt: string;
    mode: 'create' | 'edit';
    currentSimulation?: SandboxSimulationPayload | null;
    requestedModel: string;
    backupModel: string;
    signal: AbortSignal;
  },
): Promise<SandboxGenerationResult> {
  const system = buildGenerateSystemPrompt();
  const isEdit = options.mode === 'edit' && Boolean(options.currentSimulation?.code);

  const userPromptParts: string[] = [];
  if (isEdit && options.currentSimulation) {
    const cur = options.currentSimulation;
    userPromptParts.push(
      `РЕЖИМ: ИЗМЕНЕНИЕ СУЩЕСТВУЮЩЕЙ СИМУЛЯЦИИ.
Сохрани всё, что уже хорошо работает, и глубоко улучши сцену по просьбе пользователя. Верни обновлённый ответ строго в формате ===META=== ... ===CODE=== ... с полным рабочим кодом.

Текущая симуляция:
- Название: ${cur.title}
- Описание: ${cur.description}
- Категория: ${cur.category}
- Движок: ${cur.engine}
- Текущие параметры: ${JSON.stringify(cur.params)}
- actionLabel: ${cur.actionLabel || ''}

Текущий код симуляции:
${cur.code.slice(0, 65000)}

Команда пользователя на изменение:
${options.prompt}`,
    );
  } else {
    userPromptParts.push(
      `РЕЖИМ: СОЗДАНИЕ НОВОЙ СИМУЛЯЦИИ.
Создай полноценную, плотно детализированную, живую интерактивную симуляцию с плавной анимацией, кликабельными объектами, красивым освещением и удобными параметрами. Используй window.SANDBOX_FX (makeSkyDome, FogExp2, createSkyscraper/createCarGroup/createTreeInstanced/createStreetLightInstanced/createFountain/createPlanetWithGlow/createStarfield/createGearMesh и текстуры 512px) там, где они подходят.

Описание пользователя:
${options.prompt}`,
    );
  }

  const modelsToTry = buildModelsList(options.requestedModel, options.backupModel);
  let { parsed, modelUsed } = await callGeminiStructured(
    ai,
    modelsToTry,
    system,
    userPromptParts.join('\n\n'),
    options.signal,
  );

  let simulation = sanitizeSimulationPayload(
    parsed,
    isEdit ? options.currentSimulation || undefined : undefined,
  );

  if (!options.signal.aborted && simulation.engine === 'threejs' && isLowDetailThreeScene(simulation.code)) {
    try {
      const upgradePrompt = `РЕЖИМ: АВТОМАТИЧЕСКОЕ УСИЛЕНИЕ ДЕТАЛИЗАЦИИ.
В предыдущей версии сцены недостаточно света, текстур или многочастной детализации.
ПЕРЕСТРОЙ сцену так, чтобы она выглядела потрясающе:
1. Обязательно добавь FX.makeSkyDome(...) и scene.fog = new THREE.FogExp2(...).
2. Замени MeshBasicMaterial на MeshStandardMaterial + HemisphereLight + 2 DirectionalLight (тёплый ключевой и холодный контровой).
3. Замени простые коробки/шары на многочастные конструкторы window.SANDBOX_FX (createSkyscraper, createCarGroup, createTreeInstanced, createStreetLightInstanced, createFountain, createPlanetWithGlow, createStarfield, createGearMesh) + текстуры makeAsphaltTexture/makeGrassTexture/makeConcreteTexture/makeMetalTexture/makeWaterTexture.
4. Добавь Raycaster, реальный FPS и живые реакции на параметры.
Верни ответ строго в формате ===META=== ... ===CODE=== ...

Запрос пользователя: ${options.prompt}

Исходный код для улучшения:
${simulation.code.slice(0, 28000)}`;
      const upgraded = await callGeminiStructured(
        ai,
        modelsToTry,
        system,
        upgradePrompt,
        options.signal,
      );
      const upgradedSim = sanitizeSimulationPayload(upgraded.parsed, simulation);
      if (upgradedSim.code.length >= simulation.code.length * 0.8) {
        parsed = upgraded.parsed;
        simulation = upgradedSim;
        modelUsed = upgraded.modelUsed;
      }
    } catch {
      // Keep the working first-pass simulation if upgrade pass fails
    }
  }

  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, 400)
      : isEdit
        ? `Симуляция «${simulation.title}» обновлена.`
        : `Создана интерактивная симуляция «${simulation.title}».`;

  return { simulation, summary, modelUsed };
}

export async function repairSimulation(
  ai: GoogleGenAI,
  options: {
    simulation: SandboxSimulationPayload;
    errorMessage: string;
    requestedModel: string;
    backupModel: string;
    signal: AbortSignal;
  },
): Promise<SandboxGenerationResult> {
  const system = buildGenerateSystemPrompt();
  const prompt = `РЕЖИМ: ИСПРАВЛЕНИЕ ОШИБКИ В СИМУЛЯЦИИ.
При запуске следующей симуляции в изолированном iframe возникла ошибка выполнения:
"""
${options.errorMessage.slice(0, 1500)}
"""

Найди и полностью исправь причину ошибки, сохранив визуальное качество, интерактивность, параметры и совместимость с window.SANDBOX. Верни исправленный ответ строго в формате ===META=== ... ===CODE=== ...

Текущие метаданные:
- Название: ${options.simulation.title}
- Описание: ${options.simulation.description}
- Категория: ${options.simulation.category}
- Движок: ${options.simulation.engine}
- Параметры: ${JSON.stringify(options.simulation.params)}
- actionLabel: ${options.simulation.actionLabel || ''}

Исходный код с ошибкой:
${options.simulation.code.slice(0, 65000)}`;

  const { parsed, modelUsed } = await callGeminiStructured(
    ai,
    buildModelsList(options.requestedModel, options.backupModel),
    system,
    prompt,
    options.signal,
  );

  const simulation = sanitizeSimulationPayload(parsed, options.simulation);
  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, 400)
      : 'Ошибка устранена, симуляция перезапущена.';

  return { simulation, summary, modelUsed };
}

export async function askAboutSimulation(
  ai: GoogleGenAI,
  options: {
    question: string;
    simulation: SandboxSimulationPayload;
    currentParams?: Record<string, number | boolean | string>;
    telemetry?: {
      fps?: number;
      simTime?: number;
      metrics?: Record<string, string | number>;
      selectedObject?: {
        name: string;
        details?: string;
        metrics?: Record<string, string | number>;
      } | null;
    } | null;
    history?: SandboxAskHistoryItem[];
    requestedModel: string;
    backupModel: string;
    signal: AbortSignal;
  },
): Promise<SandboxAskResult> {
  const system = `Ты — научный и технический наставник внутри Codex AI Sandbox.
Отвечай ясно, по делу и дружелюбно на русском языке (обычно 2–6 предложений, либо короткий структурированный список, если уместно).
Опирайся на реальные параметры симуляции, текущую телеметрию и выбранный пользователем объект. Если вопрос о том, что произойдёт при изменении параметра — объясни реальную физику/механику и подскажи, какой ползунок передвинуть.`;

  const contextLines: string[] = [
    `Активная симуляция: «${options.simulation.title}» (${options.simulation.category}, ${options.simulation.engine})`,
    `Описание: ${options.simulation.description}`,
  ];

  if (options.simulation.params.length > 0) {
    const paramSummary = options.simulation.params
      .map((p) => {
        const current = options.currentParams && Object.prototype.hasOwnProperty.call(options.currentParams, p.id)
          ? options.currentParams[p.id]
          : p.value;
        return `- ${p.label}: ${String(current)}${p.unit ? ` ${p.unit}` : ''}`;
      })
      .join('\n');
    contextLines.push(`Текущие значения параметров:\n${paramSummary}`);
  }

  if (options.telemetry?.metrics && Object.keys(options.telemetry.metrics).length > 0) {
    const metricsText = Object.entries(options.telemetry.metrics)
      .slice(0, 12)
      .map(([k, v]) => `- ${k}: ${String(v)}`)
      .join('\n');
    contextLines.push(`Телеметрия прямо сейчас:\n${metricsText}`);
  }

  if (options.telemetry?.selectedObject) {
    const sel = options.telemetry.selectedObject;
    contextLines.push(
      `Выбранный объект: ${sel.name}${sel.details ? ` — ${sel.details}` : ''}`,
    );
    if (sel.metrics && Object.keys(sel.metrics).length > 0) {
      contextLines.push(
        `Характеристики объекта: ${Object.entries(sel.metrics)
          .slice(0, 10)
          .map(([k, v]) => `${k}: ${String(v)}`)
          .join(', ')}`,
      );
    }
  }

  if (options.simulation.code) {
    contextLines.push(
      `Фрагмент логики/кода симуляции (для точности фактов):\n${options.simulation.code.slice(0, 12000)}`,
    );
  }

  const historyLines = (options.history || [])
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Пользователь' : 'ИИ'}: ${m.content.slice(0, 800)}`)
    .join('\n');

  const prompt = `${contextLines.join('\n\n')}${historyLines ? `\n\nИстория диалога о симуляции:\n${historyLines}` : ''}\n\nВопрос пользователя: ${options.question}`;

  const modelsToTry = buildModelsList(options.requestedModel, options.backupModel);
  let lastError: unknown = null;

  for (const model of modelsToTry) {
    if (options.signal.aborted) {
      throw new Error('ABORTED');
    }
    try {
      const interaction = await ai.interactions.create({
        model,
        input: prompt,
        system_instruction: system,
        store: false,
      });
      const answer = (interaction.output_text || '').trim();
      if (answer) {
        return { answer, modelUsed: model };
      }
      lastError = new Error('Empty answer from model');
    } catch (err) {
      lastError = err;
      if (!options.signal.aborted) {
        try {
          const resp = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              systemInstruction: system,
              abortSignal: options.signal,
            },
          });
          const answer = (resp.text || '').trim();
          if (answer) {
            return { answer, modelUsed: model };
          }
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (/401|403|API_KEY_INVALID|PERMISSION_DENIED/.test(msg)) {
        throw err;
      }
    }
  }

  throw lastError || new Error('Не удалось получить ответ от ИИ.');
}
