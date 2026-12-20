import type { SandboxParam, SandboxSimulation } from '../types/sandbox';

export function buildParamsMap(params: SandboxParam[]): Record<string, number | boolean | string> {
  const map: Record<string, number | boolean | string> = {};
  for (const p of params) {
    map[p.id] = p.value;
  }
  return map;
}

// In-memory cache of the pre-bundled Three.js + OrbitControls + RoomEnvironment IIFE script.
// Fetched ONCE by the authenticated parent window (works reliably behind preview auth proxies)
// and transferred into the sandboxed iframe over postMessage -> blob URL (keeping srcDoc tiny ~4 KB
// so iOS Safari WebKit never hits its srcdoc/IPC memory ceiling).
let cachedThreeBundle: string | null = null;
let inflightBundlePromise: Promise<string> | null = null;

export function getCachedThreeBundle(): string | null {
  return cachedThreeBundle;
}

export function preloadThreeSandboxBundle(): Promise<string> {
  if (cachedThreeBundle) {
    return Promise.resolve(cachedThreeBundle);
  }
  if (inflightBundlePromise) {
    return inflightBundlePromise;
  }
  inflightBundlePromise = fetch('/vendor/three-sandbox.bundle.js', {
    method: 'GET',
    credentials: 'include',
    cache: 'force-cache',
  })
    .then((res) => {
      if (!res.ok) {
        throw new Error(`Не удалось загрузить 3D-движок (${res.status}).`);
      }
      return res.text();
    })
    .then((code) => {
      if (!code || code.length < 1000) {
        throw new Error('Повреждён пакет 3D-движка.');
      }
      cachedThreeBundle = code;
      return code;
    })
    .catch((err) => {
      inflightBundlePromise = null;
      throw err;
    });

  return inflightBundlePromise;
}

export function simulationUsesThree(code: string): boolean {
  if (!code) return false;
  return (
    /from\s+['"]three(?:\/[^'"]*)?['"]/i.test(code) ||
    /\bTHREE\./.test(code) ||
    /\bOrbitControls\b/.test(code) ||
    /\bRoomEnvironment\b/.test(code)
  );
}

function escapeClosingScript(raw: string): string {
  return raw.replace(/<\/script/gi, '<\\/script');
}

function rewriteThreeImportsForInlineBundle(scriptContent: string): string {
  const needsThree =
    /from\s+['"]three(?:\/[^'"]*)?['"]/i.test(scriptContent) ||
    /\bOrbitControls\b/.test(scriptContent) ||
    /\bRoomEnvironment\b/.test(scriptContent);

  // Do NOT anchor to ^...$ because LLM output can be single-line minified JS
  let rewritten = scriptContent
    .replace(
      /import\s+\*\s+as\s+THREE\s+from\s+['"]three['"]\s*;?/g,
      'const THREE = window.__CODEX_THREE__.THREE;',
    )
    .replace(
      /import\s+THREE\s+from\s+['"]three['"]\s*;?/g,
      'const THREE = window.__CODEX_THREE__.THREE;',
    )
    .replace(
      /import\s*\{\s*OrbitControls\s*\}\s*from\s+['"]three\/(?:addons|examples\/jsm)\/controls\/OrbitControls\.js['"]\s*;?/g,
      'const OrbitControls = window.__CODEX_THREE__.OrbitControls;',
    )
    .replace(
      /import\s*\{\s*RoomEnvironment\s*\}\s*from\s+['"]three\/(?:addons|examples\/jsm)\/environments\/RoomEnvironment\.js['"]\s*;?/g,
      'const RoomEnvironment = window.__CODEX_THREE__.RoomEnvironment;',
    )
    .replace(
      /import\s*\{([^}]+)\}\s*from\s+['"]three['"]\s*;?/g,
      (_m, names: string) => `const {${names}} = window.__CODEX_THREE__.THREE;`,
    )
    .replace(
      /import\s*\{([^}]+)\}\s*from\s+['"]three\/(?:addons|examples\/jsm)\/[^'"]+['"]\s*;?/g,
      (_m, names: string) => `const {${names}} = window.__CODEX_THREE__;`,
    );

  // Strip any remaining unsupported static imports so classic script never fails to parse
  rewritten = rewritten.replace(/import\s+[^;]+from\s+['"][^'"]+['"]\s*;?/g, '');

  const hasTopLevelAwait = /\bawait\b/.test(rewritten);
  const prelude = needsThree
    ? 'if (!window.__CODEX_THREE__) { throw new Error("3D-движок Three.js не инициализирован."); }\n'
    : '';

  if (hasTopLevelAwait) {
    return `(async function() {\ntry {\n${prelude}${rewritten}\n} catch (err) {\n  window.SANDBOX.reportError(err && err.message ? err.message : String(err));\n}\n})();`;
  }
  return `(function() {\ntry {\n${prelude}${rewritten}\n} catch (err) {\n  window.SANDBOX.reportError(err && err.message ? err.message : String(err));\n}\n})();`;
}

// Lightweight WebGL safety shim + window.SANDBOX_FX high-res procedural texture toolkit:
// - Sharp Retina edges on iPhone (antialias: true, DPR capped to 1.75 instead of 1x blurry or 3x OOM)
// - Disables heavy shadow maps and HDR PMREM cubemaps on mobile to prevent WebKit Jetsam tab kills
// - Caps dynamic PointLights so mobile fragment shaders never crash/black-screen
// - Provides crisp 256-512px procedural CanvasTextures (windows, asphalt, grass, concrete, metal, water, planets, sky dome)
//   so every generated simulation looks richly detailed at 60 FPS with zero external URLs.
const THREE_SAFETY_SHIM_BODY = `
(function() {
  var pkg = window.__CODEX_THREE__;
  if (!pkg || !pkg.THREE) return;
  var T = pkg.THREE;
  var OriginalWebGLRenderer = T.WebGLRenderer;
  var OriginalPointLight = T.PointLight;
  var pointLightCount = 0;
  var isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '') ||
    Math.min(window.innerWidth || 800, window.innerHeight || 800) < 768;

  var SafeTHREE = {};
  try {
    var keys = Object.keys(T);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      SafeTHREE[k] = T[k];
    }
  } catch (_) {}

  function SafePointLight(color, intensity, distance, decay) {
    pointLightCount += 1;
    var limit = isMobile ? 5 : 8;
    var safeIntensity = pointLightCount > limit ? 0 : (intensity === undefined ? 1 : intensity);
    return new OriginalPointLight(color, safeIntensity, distance, decay);
  }
  if (typeof OriginalPointLight === 'function') {
    SafePointLight.prototype = OriginalPointLight.prototype;
    try { Object.setPrototypeOf(SafePointLight, OriginalPointLight); } catch (_) {}
    SafeTHREE.PointLight = SafePointLight;
  }

  // On mobile Safari, HDR PMREMGenerator cubemaps frequently trigger WebKit tab kills.
  var OriginalPMREM = T.PMREMGenerator;
  if (isMobile && typeof OriginalPMREM === 'function') {
    function SafePMREMGenerator() { this._stub = true; }
    SafePMREMGenerator.prototype.fromScene = function() { return { texture: null, dispose: function() {} }; };
    SafePMREMGenerator.prototype.fromEquirectangular = function() { return { texture: null, dispose: function() {} }; };
    SafePMREMGenerator.prototype.compileEquirectangularShader = function() {};
    SafePMREMGenerator.prototype.compileCubemapShader = function() {};
    SafePMREMGenerator.prototype.dispose = function() {};
    SafeTHREE.PMREMGenerator = SafePMREMGenerator;
  }

  function SafeWebGLRenderer(opts) {
    // Sweet spot for crisp iPhone Retina quality without hitting 3x VRAM OOM limits
    var maxPr = isMobile ? 1.75 : 2;
    var safeOpts = Object.assign({}, opts || {}, {
      antialias: true,
      preserveDrawingBuffer: false,
      powerPreference: isMobile ? 'default' : 'high-performance',
      stencil: false
    });
    var renderer;
    try {
      renderer = new OriginalWebGLRenderer(safeOpts);
    } catch (e) {
      renderer = new OriginalWebGLRenderer({ antialias: false, preserveDrawingBuffer: false, stencil: false });
    }

    if (isMobile && renderer.shadowMap) {
      renderer.shadowMap.enabled = false;
    }

    if (T.ACESFilmicToneMapping) {
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
    }

    var origSetPixelRatio = renderer.setPixelRatio.bind(renderer);
    origSetPixelRatio(Math.min(window.devicePixelRatio || 1, maxPr));
    renderer.setPixelRatio = function(pr) {
      return origSetPixelRatio(Math.min(Number(pr) || 1, maxPr));
    };

    var origSetSize = renderer.setSize.bind(renderer);
    renderer.setSize = function(w, h, updateStyle) {
      var safeW = Math.max(2, Math.min(2048, Number(w) || window.innerWidth || document.documentElement.clientWidth || 360));
      var safeH = Math.max(2, Math.min(2048, Number(h) || window.innerHeight || document.documentElement.clientHeight || 480));
      return origSetSize(safeW, safeH, updateStyle);
    };

    try {
      renderer.domElement.addEventListener('webglcontextlost', function(ev) {
        ev.preventDefault();
        window.SANDBOX.reportError('WebGL контекст временно освобождён. Нажмите «Сброс».');
      });
    } catch (_) {}

    var autoLitScenes = new WeakSet();
    var origRender = renderer.render.bind(renderer);
    var firstResizeDone = false;
    renderer.render = function(scene, camera) {
      try {
        if (!firstResizeDone) {
          firstResizeDone = true;
          var cw = window.innerWidth || document.documentElement.clientWidth || 0;
          var ch = window.innerHeight || document.documentElement.clientHeight || 0;
          if (cw > 2 && ch > 2 && renderer.domElement) {
            origSetPixelRatio(Math.min(window.devicePixelRatio || 1, maxPr));
            origSetSize(cw, ch, false);
            if (camera && camera.isPerspectiveCamera && Math.abs(camera.aspect - cw / ch) > 0.05) {
              camera.aspect = cw / ch;
              camera.updateProjectionMatrix();
            }
          }
        }
        if (scene && scene.isScene && !autoLitScenes.has(scene)) {
          autoLitScenes.add(scene);
          if (!scene.background) {
            scene.background = new T.Color(0x16243d);
          }
          var hasHemi = false;
          var hasDir = false;
          scene.traverse(function(obj) {
            if (obj.isLight) {
              if (obj.isHemisphereLight) hasHemi = true;
              if (obj.isDirectionalLight) hasDir = true;
            }
          });
          if (!hasHemi) {
            scene.add(new T.HemisphereLight(0xdcebff, 0x3b485c, isMobile ? 1.45 : 0.95));
          }
          if (!hasDir) {
            var dl = new T.DirectionalLight(0xfff4e0, 1.9);
            dl.position.set(18, 32, 22);
            scene.add(dl);
          }
          if (!isMobile && !scene.environment && pkg.RoomEnvironment && OriginalPMREM) {
            try {
              var pmrem = new OriginalPMREM(renderer);
              scene.environment = pmrem.fromScene(new pkg.RoomEnvironment(), 0.04).texture;
              pmrem.dispose();
            } catch (_) {}
          }
        }
      } catch (_) {}
      return origRender(scene, camera);
    };

    window.addEventListener('resize', function() {
      var cw = window.innerWidth || document.documentElement.clientWidth || 0;
      var ch = window.innerHeight || document.documentElement.clientHeight || 0;
      if (cw > 2 && ch > 2) {
        origSetSize(cw, ch, false);
      }
    });

    return renderer;
  }
  SafeWebGLRenderer.prototype = OriginalWebGLRenderer.prototype;
  try { Object.setPrototypeOf(SafeWebGLRenderer, OriginalWebGLRenderer); } catch (_) {}
  SafeTHREE.WebGLRenderer = SafeWebGLRenderer;

  // Deterministic pseudo-random helper for crisp procedural textures
  function makeRng(seed) {
    var s = (seed || 12345) >>> 0;
    return function() {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function finishTex(canvas, repeatX, repeatY, isSRGB) {
    var tex = new T.CanvasTexture(canvas);
    tex.wrapS = T.RepeatWrapping;
    tex.wrapT = T.RepeatWrapping;
    tex.repeat.set(repeatX || 1, repeatY || 1);
    tex.anisotropy = 4;
    if (isSRGB && T.SRGBColorSpace) tex.colorSpace = T.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  window.SANDBOX_FX = {
    makeSkyDome: function(topHex, midHex, horizonHex, radius) {
      var c = document.createElement('canvas');
      c.width = 4; c.height = 256;
      var ctx = c.getContext('2d');
      var g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, topHex || '#10213d');
      g.addColorStop(0.45, midHex || '#3f6ea6');
      g.addColorStop(0.76, horizonHex || '#c7daf0');
      g.addColorStop(1, horizonHex || '#9fb6d1');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 4, 256);
      var tex = new T.CanvasTexture(c);
      if (T.SRGBColorSpace) tex.colorSpace = T.SRGBColorSpace;
      var dome = new T.Mesh(
        new T.SphereGeometry(radius || 420, 24, 16),
        new T.MeshBasicMaterial({ map: tex, side: T.BackSide, depthWrite: false, fog: false })
      );
      dome.userData.__isSkyDome = true;
      return dome;
    },
    makeWindowTextures: function(opts) {
      opts = opts || {};
      var w = 512, h = 512;
      var cols = Math.max(4, Math.min(24, opts.cols || 10));
      var floors = Math.max(6, Math.min(36, opts.floors || 18));
      var wallColor = opts.wallColor || '#334155';
      var glassColor = opts.glassColor || '#0f1f36';
      var litRatio = opts.litRatio === undefined ? 0.42 : opts.litRatio;
      var rng = makeRng(opts.seed || 77);

      var mapC = document.createElement('canvas'); mapC.width = w; mapC.height = h;
      var emC = document.createElement('canvas'); emC.width = w; emC.height = h;
      var mCtx = mapC.getContext('2d'); var eCtx = emC.getContext('2d');

      mCtx.fillStyle = wallColor; mCtx.fillRect(0, 0, w, h);
      eCtx.fillStyle = '#000000'; eCtx.fillRect(0, 0, w, h);

      var cellW = w / cols, cellH = h / floors;
      for (var r = 0; r < floors; r++) {
        // Horizontal architectural spandrel band every 5 floors
        if (r % 5 === 0) {
          mCtx.fillStyle = 'rgba(255,255,255,0.08)';
          mCtx.fillRect(0, r * cellH, w, 3);
        }
        var floorLitBoost = rng() < 0.25 ? 0.3 : 0;
        for (var c = 0; c < cols; c++) {
          var padX = cellW * 0.14, padY = cellH * 0.19;
          var x = c * cellW + padX, y = r * cellH + padY;
          var ww = cellW - padX * 2, wh = cellH - padY * 2;
          // Recessed dark glass with vertical sky reflection gradient
          var gGrad = mCtx.createLinearGradient(x, y, x, y + wh);
          gGrad.addColorStop(0, '#1e3a5f');
          gGrad.addColorStop(0.55, glassColor);
          gGrad.addColorStop(1, '#091322');
          mCtx.fillStyle = gGrad;
          mCtx.fillRect(x, y, ww, wh);

          // Window frame & inner mullion
          mCtx.strokeStyle = 'rgba(220,235,255,0.16)';
          mCtx.lineWidth = 1;
          mCtx.strokeRect(x, y, ww, wh);

          // Lit office interior variation (warm tungsten / crisp daylight / cool cyan)
          if (rng() < litRatio + floorLitBoost) {
            var toneRoll = rng();
            var litCol = toneRoll < 0.55 ? '#ffdea0' : (toneRoll < 0.82 ? '#fff4d6' : '#a8dcff');
            var alpha = 0.45 + rng() * 0.5;
            eCtx.globalAlpha = alpha;
            eCtx.fillStyle = litCol;
            eCtx.fillRect(x + 1, y + 1, ww - 2, wh - 2);
            // Blinds or desk silhouette inside window for extra realism
            if (rng() < 0.4) {
              eCtx.fillStyle = '#111827';
              eCtx.globalAlpha = 0.35;
              eCtx.fillRect(x + 1, y + 1, ww - 2, (wh - 2) * (0.25 + rng() * 0.3));
            }
            mCtx.globalAlpha = alpha * 0.42;
            mCtx.fillStyle = litCol;
            mCtx.fillRect(x + 1, y + 1, ww - 2, wh - 2);
            mCtx.globalAlpha = 1;
            eCtx.globalAlpha = 1;
          }
        }
      }
      // Subtle vertical concrete/glass streak grain
      for (var s = 0; s < 60; s++) {
        mCtx.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.05)';
        mCtx.fillRect(rng() * w, 0, 2 + rng() * 4, h);
      }

      return {
        map: finishTex(mapC, opts.repeatX || 1, opts.repeatY || 1, true),
        emissiveMap: finishTex(emC, opts.repeatX || 1, opts.repeatY || 1, true)
      };
    },
    makeAsphaltTexture: function(repeatX, repeatY, withLines) {
      var c = document.createElement('canvas'); c.width = 512; c.height = 512;
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#252932'; ctx.fillRect(0, 0, 512, 512);
      var rng = makeRng(42);
      for (var i = 0; i < 6500; i++) {
        var v = 30 + Math.floor(rng() * 30);
        ctx.fillStyle = 'rgb(' + v + ',' + (v + 2) + ',' + (v + 6) + ')';
        ctx.fillRect(rng() * 512, rng() * 512, 2, 2);
      }
      if (withLines !== false) {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(10, 0, 8, 512);
        ctx.fillRect(494, 0, 8, 512);
        ctx.fillStyle = '#eab308';
        for (var y = 0; y < 512; y += 64) {
          ctx.fillRect(252, y + 8, 8, 34);
        }
      }
      return finishTex(c, repeatX || 1, repeatY || 1, true);
    },
    makeGrassTexture: function(repeatX, repeatY) {
      var c = document.createElement('canvas'); c.width = 512; c.height = 512;
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#2f5932'; ctx.fillRect(0, 0, 512, 512);
      var rng = makeRng(99);
      for (var i = 0; i < 4200; i++) {
        var g = 75 + Math.floor(rng() * 48);
        var r = 38 + Math.floor(rng() * 26);
        var b = 34 + Math.floor(rng() * 22);
        ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
        ctx.fillRect(rng() * 512, rng() * 512, 2 + rng() * 4, 2 + rng() * 6);
      }
      return finishTex(c, repeatX || 8, repeatY || 8, true);
    },
    makeConcreteTexture: function(repeatX, repeatY, baseHex) {
      var c = document.createElement('canvas'); c.width = 256; c.height = 256;
      var ctx = c.getContext('2d');
      ctx.fillStyle = baseHex || '#64748b'; ctx.fillRect(0, 0, 256, 256);
      var rng = makeRng(17);
      for (var i = 0; i < 2200; i++) {
        ctx.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
        ctx.fillRect(rng() * 256, rng() * 256, 2, 2);
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.16)';
      ctx.lineWidth = 2;
      for (var p = 0; p <= 256; p += 64) {
        ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, 256); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(256, p); ctx.stroke();
      }
      return finishTex(c, repeatX || 1, repeatY || 1, true);
    },
    makeMetalTexture: function(repeatX, repeatY, baseHex) {
      var c = document.createElement('canvas'); c.width = 256; c.height = 256;
      var ctx = c.getContext('2d');
      ctx.fillStyle = baseHex || '#94a3b8'; ctx.fillRect(0, 0, 256, 256);
      var rng = makeRng(31);
      for (var y = 0; y < 256; y += 2) {
        ctx.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)';
        ctx.fillRect(0, y, 256, 1);
      }
      ctx.strokeStyle = 'rgba(15,23,42,0.28)';
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, 252, 252);
      ctx.beginPath(); ctx.moveTo(0, 128); ctx.lineTo(256, 128); ctx.stroke();
      return finishTex(c, repeatX || 1, repeatY || 1, true);
    },
    makeWaterTexture: function(repeatX, repeatY) {
      var c = document.createElement('canvas'); c.width = 256; c.height = 256;
      var ctx = c.getContext('2d');
      var g = ctx.createLinearGradient(0, 0, 256, 256);
      g.addColorStop(0, '#0c4a6e'); g.addColorStop(0.5, '#0369a1'); g.addColorStop(1, '#0c4a6e');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
      var rng = makeRng(55);
      for (var i = 0; i < 180; i++) {
        ctx.strokeStyle = 'rgba(186,230,253,' + (0.08 + rng() * 0.16) + ')';
        ctx.lineWidth = 1.5;
        var x = rng() * 256, y = rng() * 256, len = 14 + rng() * 34;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + len * 0.5, y - 3, x + len, y); ctx.stroke();
      }
      return finishTex(c, repeatX || 3, repeatY || 3, true);
    },
    makePlanetTexture: function(kind) {
      var c = document.createElement('canvas'); c.width = 512; c.height = 256;
      var ctx = c.getContext('2d');
      var rng = makeRng(kind === 'mars' ? 21 : kind === 'jupiter' ? 33 : kind === 'sun' ? 7 : 11);
      if (kind === 'sun') {
        ctx.fillStyle = '#ff9818'; ctx.fillRect(0, 0, 512, 256);
        for (var i = 0; i < 500; i++) {
          ctx.fillStyle = rng() < 0.5 ? 'rgba(255,230,110,0.28)' : 'rgba(220,70,10,0.25)';
          ctx.beginPath(); ctx.arc(rng() * 512, rng() * 256, 6 + rng() * 24, 0, 6.283); ctx.fill();
        }
      } else if (kind === 'jupiter') {
        var bands = ['#c8a882', '#9e6b4a', '#dfd0b8', '#b97e56', '#8d5d3f', '#e7dbc6'];
        for (var y = 0; y < 256; y += 8) {
          ctx.fillStyle = bands[(y / 8) % bands.length | 0];
          ctx.fillRect(0, y, 512, 9);
        }
        ctx.fillStyle = '#b44f3a';
        ctx.beginPath(); ctx.ellipse(320, 158, 34, 18, 0, 0, 6.283); ctx.fill();
      } else if (kind === 'mars') {
        ctx.fillStyle = '#b85a3a'; ctx.fillRect(0, 0, 512, 256);
        for (var m = 0; m < 220; m++) {
          ctx.fillStyle = rng() < 0.5 ? 'rgba(130,50,30,0.28)' : 'rgba(220,130,90,0.2)';
          ctx.beginPath(); ctx.arc(rng() * 512, rng() * 256, 5 + rng() * 28, 0, 6.283); ctx.fill();
        }
      } else if (kind === 'moon') {
        ctx.fillStyle = '#9ca3af'; ctx.fillRect(0, 0, 512, 256);
        for (var cr = 0; cr < 140; cr++) {
          ctx.fillStyle = rng() < 0.5 ? 'rgba(75,85,99,0.35)' : 'rgba(209,213,219,0.25)';
          ctx.beginPath(); ctx.arc(rng() * 512, rng() * 256, 3 + rng() * 18, 0, 6.283); ctx.fill();
        }
      } else {
        ctx.fillStyle = '#144b8f'; ctx.fillRect(0, 0, 512, 256);
        for (var e = 0; e < 70; e++) {
          ctx.fillStyle = rng() < 0.72 ? '#2e7d47' : '#c2b280';
          ctx.beginPath(); ctx.ellipse(rng() * 512, 36 + rng() * 184, 14 + rng() * 44, 10 + rng() * 28, rng() * 3, 0, 6.283); ctx.fill();
        }
        ctx.fillStyle = 'rgba(255,255,255,0.42)';
        for (var cl = 0; cl < 90; cl++) {
          ctx.beginPath(); ctx.ellipse(rng() * 512, rng() * 256, 18 + rng() * 40, 4 + rng() * 10, 0, 0, 6.283); ctx.fill();
        }
      }
      return finishTex(c, 1, 1, true);
    },
    _winTexCache: {},
    _sharedTex: {},
    _getWinMat: function(opts) {
      var o = opts || {};
      var seedBucket = Math.floor(Math.abs(o.seed || 1)) % 2;
      var floorBucket = (o.floors || 18) > 18 ? 24 : 12;
      var colBucket = (o.cols || 8) <= 6 ? 6 : 10;
      var key = [colBucket, floorBucket, o.wallColor || '#334155', o.glassColor || '#15253a', seedBucket].join('|');
      if (this._winTexCache[key]) return this._winTexCache[key];
      var tex = this.makeWindowTextures({
        cols: colBucket,
        floors: floorBucket,
        wallColor: o.wallColor || '#334155',
        glassColor: o.glassColor || '#15253a',
        litRatio: typeof o.litRatio === 'number' ? o.litRatio : 0.45,
        seed: seedBucket + 1,
        repeatX: 1,
        repeatY: 1
      });
      var mat = new T.MeshStandardMaterial({
        map: tex.map,
        emissiveMap: tex.emissiveMap,
        emissive: new T.Color(o.emissiveColor || 0xffe4b5),
        emissiveIntensity: typeof o.emissiveIntensity === 'number' ? o.emissiveIntensity : 0.85,
        roughness: 0.28,
        metalness: 0.55
      });
      this._winTexCache[key] = mat;
      return mat;
    },
    _getConcreteMat: function(hex) {
      var k = 'c_' + (hex || '#64748b');
      if (this._sharedTex[k]) return this._sharedTex[k];
      var m = new T.MeshStandardMaterial({ map: this.makeConcreteTexture(2, 2, hex || '#64748b'), roughness: 0.82, metalness: 0.08 });
      this._sharedTex[k] = m;
      return m;
    },
    _getMetalMat: function(hex) {
      var k = 'm_' + (hex || '#475569');
      if (this._sharedTex[k]) return this._sharedTex[k];
      var m = new T.MeshStandardMaterial({ map: this.makeMetalTexture(2, 2, hex || '#475569'), roughness: 0.35, metalness: 0.78 });
      this._sharedTex[k] = m;
      return m;
    },
    createSkyscraper: function(opts) {
      var o = opts || {};
      var w = o.width || 10;
      var d = o.depth || w;
      var h = o.height || 40;
      var style = o.style || 'glass';
      var seed = o.seed || 1;
      var rng = makeRng(seed * 97 + 13);
      var group = new T.Group();
      var podiumH = Math.min(h * 0.14, 5.5);
      var trimMat = this._getConcreteMat(style === 'residential' ? '#8c8378' : '#4b5563');
      var darkMetal = this._getMetalMat('#334155');
      var lobbyMat = new T.MeshStandardMaterial({ color: 0x1e293b, emissive: 0xffd79a, emissiveIntensity: 0.65, roughness: 0.2, metalness: 0.6 });
      var beaconMat = new T.MeshBasicMaterial({ color: 0xff3b30 });

      var palettes = [
        { wall: '#2a394c', glass: '#102136', em: 0xffe0a3 },
        { wall: '#3b4958', glass: '#162f48', em: 0x99e0ff },
        { wall: '#4b4642', glass: '#1d2b3b', em: 0xffd599 },
        { wall: '#243442', glass: '#0e2230', em: 0x7ef2e6 }
      ];
      var pal = palettes[Math.floor(Math.abs(seed)) % palettes.length];
      var facadeMat = this._getWinMat({
        cols: style === 'residential' ? 6 : 10,
        floors: Math.max(8, Math.min(30, Math.round(h / 2.6))),
        wallColor: o.wallColor || pal.wall,
        glassColor: o.glassColor || pal.glass,
        emissiveColor: o.emissiveColor || pal.em,
        emissiveIntensity: 0.85,
        litRatio: 0.35 + rng() * 0.3,
        seed: seed
      });

      // Podium / stylobate + illuminated lobby
      var podium = new T.Mesh(new T.BoxGeometry(w * 1.14, podiumH, d * 1.14), trimMat);
      podium.position.y = podiumH / 2;
      group.add(podium);
      var lobby = new T.Mesh(new T.BoxGeometry(w * 1.02, podiumH * 0.68, d * 1.06), lobbyMat);
      lobby.position.y = podiumH * 0.36;
      group.add(lobby);
      var podiumCap = new T.Mesh(new T.BoxGeometry(w * 1.18, 0.45, d * 1.18), darkMetal);
      podiumCap.position.y = podiumH + 0.15;
      group.add(podiumCap);

      var bodyH = h - podiumH;
      var topY = podiumH;

      if (style === 'cylinder') {
        var r = Math.min(w, d) * 0.48;
        var shaft = new T.Mesh(new T.CylinderGeometry(r * 0.94, r, bodyH * 0.88, 16), facadeMat);
        shaft.position.y = podiumH + bodyH * 0.44;
        group.add(shaft);
        for (var ringI = 1; ringI <= 3; ringI++) {
          var ring = new T.Mesh(new T.CylinderGeometry(r * 1.01, r * 1.01, 0.55, 16), darkMetal);
          ring.position.y = podiumH + bodyH * (0.22 * ringI);
          group.add(ring);
        }
        var crown = new T.Mesh(new T.CylinderGeometry(r * 0.82, r * 0.96, bodyH * 0.12, 16), darkMetal);
        crown.position.y = podiumH + bodyH * 0.94;
        group.add(crown);
        topY = podiumH + bodyH;
      } else if (style === 'artdeco') {
        var t1H = bodyH * 0.58;
        var t2H = bodyH * 0.27;
        var t3H = bodyH * 0.15;
        var t1 = new T.Mesh(new T.BoxGeometry(w, t1H, d), facadeMat);
        t1.position.y = podiumH + t1H / 2; group.add(t1);
        var b1 = new T.Mesh(new T.BoxGeometry(w * 1.06, 0.6, d * 1.06), trimMat);
        b1.position.y = podiumH + t1H; group.add(b1);
        var t2 = new T.Mesh(new T.BoxGeometry(w * 0.74, t2H, d * 0.74), facadeMat);
        t2.position.y = podiumH + t1H + t2H / 2; group.add(t2);
        var b2 = new T.Mesh(new T.BoxGeometry(w * 0.8, 0.55, d * 0.8), trimMat);
        b2.position.y = podiumH + t1H + t2H; group.add(b2);
        var t3 = new T.Mesh(new T.BoxGeometry(w * 0.46, t3H, d * 0.46), facadeMat);
        t3.position.y = podiumH + t1H + t2H + t3H / 2; group.add(t3);
        var crownCap = new T.Mesh(new T.BoxGeometry(w * 0.52, 0.7, d * 0.52), darkMetal);
        crownCap.position.y = podiumH + bodyH + 0.2; group.add(crownCap);
        topY = podiumH + bodyH + 0.55;
      } else if (style === 'residential') {
        var mainRes = new T.Mesh(new T.BoxGeometry(w, bodyH, d), facadeMat);
        mainRes.position.y = podiumH + bodyH / 2; group.add(mainRes);
        var floors = Math.max(3, Math.min(8, Math.floor(bodyH / 5)));
        for (var fl = 1; fl < floors; fl++) {
          var ledge = new T.Mesh(new T.BoxGeometry(w * 1.07, 0.35, d * 1.07), trimMat);
          ledge.position.y = podiumH + (bodyH / floors) * fl;
          group.add(ledge);
        }
        var parapet = new T.Mesh(new T.BoxGeometry(w * 1.06, 1.1, d * 1.06), trimMat);
        parapet.position.y = podiumH + bodyH + 0.4; group.add(parapet);
        topY = podiumH + bodyH + 0.9;
      } else {
        var lower = new T.Mesh(new T.BoxGeometry(w, bodyH * 0.72, d), facadeMat);
        lower.position.y = podiumH + bodyH * 0.36; group.add(lower);
        var midBand = new T.Mesh(new T.BoxGeometry(w * 1.04, 0.7, d * 1.04), darkMetal);
        midBand.position.y = podiumH + bodyH * 0.72; group.add(midBand);
        var upper = new T.Mesh(new T.BoxGeometry(w * 0.84, bodyH * 0.28, d * 0.84), facadeMat);
        upper.position.y = podiumH + bodyH * 0.86; group.add(upper);
        var rim = new T.Mesh(new T.BoxGeometry(w * 0.9, 0.75, d * 0.9), darkMetal);
        rim.position.y = podiumH + bodyH + 0.25; group.add(rim);
        topY = podiumH + bodyH + 0.6;
      }

      // Rooftop mechanical penthouse + spire/antenna or helipad
      var hvac = new T.Mesh(new T.BoxGeometry(w * 0.34, 1.8, d * 0.28), trimMat);
      hvac.position.set(w * 0.14, topY + 0.9, -d * 0.1);
      group.add(hvac);
      if (o.helipad || (h > 48 && Math.floor(Math.abs(seed)) % 3 === 0)) {
        var padR = Math.min(w, d) * 0.28;
        var pad = new T.Mesh(new T.CylinderGeometry(padR, padR, 0.35, 16), darkMetal);
        pad.position.set(-w * 0.08, topY + 0.22, d * 0.06);
        group.add(pad);
        var hRing = new T.Mesh(new T.RingGeometry(padR * 0.62, padR * 0.78, 16), new T.MeshBasicMaterial({ color: 0xfacc15, side: T.DoubleSide }));
        hRing.rotation.x = -Math.PI / 2;
        hRing.position.set(-w * 0.08, topY + 0.42, d * 0.06);
        group.add(hRing);
      } else if (h > 30) {
        var spireH = Math.min(18, h * 0.24);
        var spire = new T.Mesh(new T.CylinderGeometry(0.08, 0.35, spireH, 6), darkMetal);
        spire.position.set(0, topY + spireH / 2, 0);
        group.add(spire);
        var beacon = new T.Mesh(new T.SphereGeometry(0.45, 8, 8), beaconMat);
        beacon.position.set(0, topY + spireH + 0.2, 0);
        beacon.userData.isBeacon = true;
        group.add(beacon);
      }
      group.userData.emissiveMaterial = facadeMat;
      return group;
    },
    createCarGroup: function(bodyHex) {
      var g = new T.Group();
      var bodyMat = new T.MeshStandardMaterial({ color: bodyHex || 0x3b82f6, roughness: 0.32, metalness: 0.65 });
      var glassMat = new T.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.9 });
      var wheelMat = new T.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 });
      var headMat = new T.MeshBasicMaterial({ color: 0xfff7d6 });
      var tailMat = new T.MeshBasicMaterial({ color: 0xff2e2e });

      var chassis = new T.Mesh(new T.BoxGeometry(2.0, 0.75, 4.4), bodyMat);
      chassis.position.y = 0.62; g.add(chassis);
      var cabin = new T.Mesh(new T.BoxGeometry(1.75, 0.68, 2.3), glassMat);
      cabin.position.set(0, 1.28, -0.15); g.add(cabin);
      var roof = new T.Mesh(new T.BoxGeometry(1.62, 0.14, 1.9), bodyMat);
      roof.position.set(0, 1.65, -0.18); g.add(roof);

      var wGeo = new T.CylinderGeometry(0.36, 0.36, 0.28, 10);
      wGeo.rotateZ(Math.PI / 2);
      var wPos = [[-1.02, 0.36, 1.35], [1.02, 0.36, 1.35], [-1.02, 0.36, -1.35], [1.02, 0.36, -1.35]];
      for (var i = 0; i < 4; i++) {
        var wh = new T.Mesh(wGeo, wheelMat);
        wh.position.set(wPos[i][0], wPos[i][1], wPos[i][2]);
        g.add(wh);
      }
      var lHead = new T.Mesh(new T.BoxGeometry(0.42, 0.22, 0.12), headMat);
      lHead.position.set(-0.62, 0.68, 2.22); g.add(lHead);
      var rHead = lHead.clone(); rHead.position.x = 0.62; g.add(rHead);
      var lTail = new T.Mesh(new T.BoxGeometry(0.46, 0.2, 0.12), tailMat);
      lTail.position.set(-0.6, 0.68, -2.22); g.add(lTail);
      var rTail = lTail.clone(); rTail.position.x = 0.6; g.add(rTail);
      return g;
    },
    createTreeInstanced: function(positions, scaleFactor) {
      var list = positions || [];
      var s = scaleFactor || 1;
      var group = new T.Group();
      if (!list.length) return group;
      var trunkGeo = new T.CylinderGeometry(0.22 * s, 0.34 * s, 2.8 * s, 6);
      var c1Geo = new T.DodecahedronGeometry(1.75 * s, 0);
      var c2Geo = new T.DodecahedronGeometry(1.25 * s, 0);
      var trunkMat = new T.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.95 });
      var c1Mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
      var c2Mat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
      var trunks = new T.InstancedMesh(trunkGeo, trunkMat, list.length);
      var crowns1 = new T.InstancedMesh(c1Geo, c1Mat, list.length);
      var crowns2 = new T.InstancedMesh(c2Geo, c2Mat, list.length);
      var dummy = new T.Object3D();
      var col = new T.Color();
      var greens = [0x2d6a3e, 0x3b7a42, 0x265c3a, 0x458b4e, 0x337345];
      var rng = makeRng(421);
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        var px = Array.isArray(p) ? p[0] : p.x;
        var py = Array.isArray(p) ? (p[1] || 0) : (p.y || 0);
        var pz = Array.isArray(p) ? p[2] : p.z;
        var k = 0.78 + rng() * 0.55;
        dummy.position.set(px, py + 1.4 * s * k, pz);
        dummy.rotation.set(0, rng() * 6.28, 0);
        dummy.scale.set(k, k, k);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px, py + 3.4 * s * k, pz);
        dummy.scale.set(k, k * 0.88, k);
        dummy.updateMatrix();
        crowns1.setMatrixAt(i, dummy.matrix);
        col.setHex(greens[(rng() * greens.length) | 0]);
        crowns1.setColorAt(i, col);
        dummy.position.set(px + 0.35 * s, py + 4.7 * s * k, pz - 0.25 * s);
        dummy.scale.set(k * 0.85, k * 0.82, k * 0.85);
        dummy.updateMatrix();
        crowns2.setMatrixAt(i, dummy.matrix);
        col.setHex(greens[(rng() * greens.length) | 0]).offsetHSL(0.01, 0.04, 0.06);
        crowns2.setColorAt(i, col);
      }
      trunks.instanceMatrix.needsUpdate = true;
      crowns1.instanceMatrix.needsUpdate = true;
      crowns2.instanceMatrix.needsUpdate = true;
      if (crowns1.instanceColor) crowns1.instanceColor.needsUpdate = true;
      if (crowns2.instanceColor) crowns2.instanceColor.needsUpdate = true;
      group.add(trunks, crowns1, crowns2);
      return group;
    },
    createStreetLightInstanced: function(positions, scaleFactor) {
      var list = positions || [];
      var s = scaleFactor || 1;
      var group = new T.Group();
      if (!list.length) return group;
      var poleGeo = new T.CylinderGeometry(0.11 * s, 0.16 * s, 6.2 * s, 6);
      var armGeo = new T.BoxGeometry(1.5 * s, 0.16 * s, 0.22 * s);
      var lampGeo = new T.SphereGeometry(0.28 * s, 8, 8);
      var poleMat = this._getMetalMat('#2b3440');
      var lampMat = new T.MeshBasicMaterial({ color: 0xffebb0 });
      var poles = new T.InstancedMesh(poleGeo, poleMat, list.length);
      var arms = new T.InstancedMesh(armGeo, poleMat, list.length);
      var lamps = new T.InstancedMesh(lampGeo, lampMat, list.length);
      var dummy = new T.Object3D();
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        var px = Array.isArray(p) ? p[0] : p.x;
        var py = Array.isArray(p) ? (p[1] || 0) : (p.y || 0);
        var pz = Array.isArray(p) ? p[2] : p.z;
        var rot = (p && p.rot) || 0;
        dummy.position.set(px, py + 3.1 * s, pz);
        dummy.rotation.set(0, rot, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px + Math.cos(rot) * 0.68 * s, py + 6.15 * s, pz - Math.sin(rot) * 0.68 * s);
        dummy.updateMatrix();
        arms.setMatrixAt(i, dummy.matrix);
        dummy.position.set(px + Math.cos(rot) * 1.32 * s, py + 5.95 * s, pz - Math.sin(rot) * 1.32 * s);
        dummy.updateMatrix();
        lamps.setMatrixAt(i, dummy.matrix);
      }
      poles.instanceMatrix.needsUpdate = true;
      arms.instanceMatrix.needsUpdate = true;
      lamps.instanceMatrix.needsUpdate = true;
      group.add(poles, arms, lamps);
      return group;
    },
    createFountain: function(radius) {
      var r = radius || 6;
      var group = new T.Group();
      var stoneMat = this._getConcreteMat('#cbd5e1');
      var waterTex = this.makeWaterTexture(3, 3);
      var waterMat = new T.MeshStandardMaterial({ map: waterTex, color: 0x38bdf8, roughness: 0.12, metalness: 0.35, transparent: true, opacity: 0.88 });
      var outer = new T.Mesh(new T.CylinderGeometry(r, r * 1.05, 1.0, 24), stoneMat);
      outer.position.y = 0.5; group.add(outer);
      var water = new T.Mesh(new T.CylinderGeometry(r * 0.88, r * 0.88, 0.25, 24), waterMat);
      water.position.y = 0.88; group.add(water);
      var col = new T.Mesh(new T.CylinderGeometry(r * 0.12, r * 0.18, r * 0.55, 12), stoneMat);
      col.position.y = r * 0.28 + 0.4; group.add(col);
      var bowl = new T.Mesh(new T.CylinderGeometry(r * 0.4, r * 0.2, 0.55, 16), stoneMat);
      bowl.position.y = r * 0.55 + 0.35; group.add(bowl);
      var count = 72;
      var arr = new Float32Array(count * 3);
      var meta = [];
      for (var i = 0; i < count; i++) {
        var ang = (i / count) * 6.28318;
        meta.push({ ang: ang, phase: (i % 12) / 12, spd: 0.7 + (i % 5) * 0.08 });
      }
      var pGeo = new T.BufferGeometry();
      pGeo.setAttribute('position', new T.BufferAttribute(arr, 3));
      var pts = new T.Points(pGeo, new T.PointsMaterial({ color: 0xe0f2fe, size: 0.45, transparent: true, opacity: 0.85 }));
      group.add(pts);
      group.userData.update = function(t) {
        waterTex.offset.x = (t * 0.08) % 1;
        waterTex.offset.y = (t * 0.05) % 1;
        var pos = pGeo.attributes.position.array;
        for (var j = 0; j < count; j++) {
          var m = meta[j];
          var u = (t * m.spd + m.phase) % 1;
          var rad = u * r * 0.65;
          pos[j * 3] = Math.cos(m.ang) * rad;
          pos[j * 3 + 1] = r * 0.58 + 0.5 + (4 * u * (1 - u)) * r * 0.45 - u * 0.8;
          pos[j * 3 + 2] = Math.sin(m.ang) * rad;
        }
        pGeo.attributes.position.needsUpdate = true;
      };
      return group;
    },
    createStarfield: function(count, radius) {
      var n = count || 1800;
      var r = radius || 900;
      var pos = new Float32Array(n * 3);
      var cols = new Float32Array(n * 3);
      var rng = makeRng(909);
      var tints = [[1,1,1], [0.8,0.88,1], [1,0.92,0.78], [0.75,0.95,1], [1,0.8,0.75]];
      for (var i = 0; i < n; i++) {
        var u = rng() * 2 - 1;
        var th = rng() * 6.28318;
        var rr = r * (0.65 + rng() * 0.35);
        var sq = Math.sqrt(Math.max(0, 1 - u * u));
        pos[i * 3] = rr * sq * Math.cos(th);
        pos[i * 3 + 1] = rr * u;
        pos[i * 3 + 2] = rr * sq * Math.sin(th);
        var c = tints[(rng() * tints.length) | 0];
        var br = 0.55 + rng() * 0.45;
        cols[i * 3] = c[0] * br; cols[i * 3 + 1] = c[1] * br; cols[i * 3 + 2] = c[2] * br;
      }
      var geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(pos, 3));
      geo.setAttribute('color', new T.BufferAttribute(cols, 3));
      return new T.Points(geo, new T.PointsMaterial({ size: 2.2, vertexColors: true, sizeAttenuation: true, transparent: true, opacity: 0.92 }));
    },
    createPlanetWithGlow: function(kind, radius, glowHex) {
      var r = radius || 8;
      var group = new T.Group();
      var tex = this.makePlanetTexture(kind || 'earth');
      var mat = kind === 'sun'
        ? new T.MeshBasicMaterial({ map: tex })
        : new T.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.08 });
      var sphere = new T.Mesh(new T.SphereGeometry(r, 40, 28), mat);
      group.add(sphere);
      var glow = new T.Mesh(
        new T.SphereGeometry(r * 1.14, 28, 20),
        new T.MeshBasicMaterial({ color: glowHex || (kind === 'sun' ? 0xffae34 : kind === 'mars' ? 0xff784f : 0x56b4ff), side: T.BackSide, transparent: true, opacity: kind === 'sun' ? 0.35 : 0.22, depthWrite: false })
      );
      group.add(glow);
      group.userData.planet = sphere;
      return group;
    },
    createGearMesh: function(opts) {
      var o = opts || {};
      var teeth = o.teeth || 14;
      var innerR = o.radius || 3;
      var outerR = innerR + (o.toothHeight || 0.55);
      var shape = new T.Shape();
      for (var i = 0; i < teeth; i++) {
        var a0 = (i / teeth) * 6.28318;
        var a1 = ((i + 0.25) / teeth) * 6.28318;
        var a2 = ((i + 0.55) / teeth) * 6.28318;
        var a3 = ((i + 0.8) / teeth) * 6.28318;
        if (i === 0) shape.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
        else shape.lineTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
        shape.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
        shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
        shape.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
      }
      shape.closePath();
      var hole = new T.Path();
      hole.absarc(0, 0, innerR * 0.28, 0, 6.28318, true);
      shape.holes.push(hole);
      var geo = new T.ExtrudeGeometry(shape, { depth: o.thickness || 0.7, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 1 });
      geo.center();
      return new T.Mesh(geo, this._getMetalMat(o.color || '#94a3b8'));
    }
  };

  window.__CODEX_THREE__ = {
    THREE: SafeTHREE,
    OrbitControls: pkg.OrbitControls,
    RoomEnvironment: pkg.RoomEnvironment
  };
})();
`;

export function buildSandboxSrcDoc(
  simulation: SandboxSimulation,
  _appOrigin: string,
  initialPaused: boolean,
  initialSpeed: number,
  currentParams?: Record<string, number | boolean | string>,
  inlineThreeBundleFallback?: string | null,
): string {
  const paramsJson = JSON.stringify(currentParams ?? buildParamsMap(simulation.params))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');

  // Strict CSP: zero network access inside the iframe; everything runs self-contained locally.
  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' blob:",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'worker-src blob:',
    "connect-src 'none'",
    'font-src data:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

  const needsThree = simulationUsesThree(simulation.code || '');

  const baseStyleTag = `<style>
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100% !important;
    height: 100% !important;
    overflow: hidden !important;
    background: #0f1a2e;
    color: #eef2ff;
    font-family: system-ui, -apple-system, sans-serif;
    touch-action: none;
  }
  canvas {
    display: block !important;
    width: 100% !important;
    height: 100% !important;
  }
</style>`;

  const cleanedRawCode = (simulation.code || '')
    .replace(/^```(?:html|js|javascript|ts|typescript)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/(?:^|\r?\n)\s*===(?:META|CODE|END)===\s*(?=\r?\n|$)/gi, '\n')
    .replace(/===(?:META|CODE|END)===/gi, '')
    .trim();
  let rawCode = cleanedRawCode;
  const docIdx = rawCode.search(/<!doctype\s+html/i);
  const htmlIdx = rawCode.search(/<html[\s>]/i);
  const htmlStart = docIdx !== -1 ? docIdx : htmlIdx;
  if (htmlStart > 0) {
    rawCode = rawCode.slice(htmlStart).trim();
  }
  const htmlEndIdx = rawCode.toLowerCase().lastIndexOf('</html>');
  if (htmlEndIdx !== -1) {
    rawCode = rawCode.slice(0, htmlEndIdx + '</html>'.length).trim();
  }
  const isFullHtml = /<!doctype\s+html/i.test(rawCode) || /<html[\s>]/i.test(rawCode);

  let userScriptsToRun = '';
  let htmlShell = '';

  if (isFullHtml) {
    let html = rawCode
      .replace(/<meta[^>]*http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '')
      .replace(/<script[^>]*type=["']?importmap["']?[^>]*>[\s\S]*?<\/script>/gi, '');

    if (needsThree) {
      // Collect & defer module/Three scripts until the host transfers the Three.js bundle over postMessage
      const deferredParts: string[] = [];
      html = html.replace(
        /<script([^>]*)>([\s\S]*?)<\/script>/gi,
        (fullMatch, attrs: string, body: string) => {
          if (/src\s*=/i.test(attrs)) return fullMatch;
          if (/type\s*=\s*["']application\/json["']/i.test(attrs)) return fullMatch;
          const isModule = /type\s*=\s*["']module["']/i.test(attrs);
          const touchesThree =
            /from\s+['"]three(?:\/[^'"]*)?['"]/i.test(body) || /\bTHREE\./.test(body);
          if (isModule || touchesThree) {
            deferredParts.push(rewriteThreeImportsForInlineBundle(body));
            return '';
          }
          return fullMatch;
        },
      );
      userScriptsToRun = deferredParts.join('\n;\n');
      htmlShell = html;
    } else {
      htmlShell = html;
    }
  } else {
    const rewritten = rewriteThreeImportsForInlineBundle(rawCode);
    if (needsThree) {
      userScriptsToRun = rewritten;
      htmlShell = `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body></body></html>`;
    } else {
      htmlShell = `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><script>${escapeClosingScript(rewritten)}</script></body></html>`;
    }
  }

  // Optional inline mode (used only by unit tests); browser runtime leaves inlineThreeBundleFallback undefined
  // so srcDoc stays ~4 KB and receives Three.js cleanly over postMessage!
  const inlineThreeBlock =
    needsThree && inlineThreeBundleFallback
      ? `<script>${escapeClosingScript(inlineThreeBundleFallback)}</script>\n<script>${escapeClosingScript(THREE_SAFETY_SHIM_BODY)}</script>\n<script>${escapeClosingScript(userScriptsToRun)}</script>`
      : '';

  const bridgeScript = `<script>
(function() {
  var listeners = [];
  var lastTelemetryAt = 0;
  var readyReported = false;
  var userStarted = ${needsThree && inlineThreeBundleFallback ? 'true' : 'false'};
  var state = {
    params: ${paramsJson},
    isPaused: ${initialPaused ? 'true' : 'false'},
    speed: ${Number.isFinite(initialSpeed) ? Math.max(0.1, Math.min(5, initialSpeed)) : 1}
  };
  var USER_CODE = ${needsThree && !inlineThreeBundleFallback ? JSON.stringify(userScriptsToRun).replace(/</g, '\\u003c').replace(/>/g, '\\u003e') : '""'};
  var SHIM_CODE = ${needsThree && !inlineThreeBundleFallback ? JSON.stringify(THREE_SAFETY_SHIM_BODY).replace(/</g, '\\u003c').replace(/>/g, '\\u003e') : '""'};

  function postToParent(type, payload) {
    try {
      window.parent.postMessage({ source: 'codex-sandbox', type: type, payload: payload }, '*');
    } catch (_) {}
  }

  window.SANDBOX = {
    get params() { return state.params; },
    get isPaused() { return state.isPaused; },
    get speed() { return state.speed; },
    onCommand: function(fn) {
      if (typeof fn === 'function') listeners.push(fn);
    },
    getParam: function(id, fallback) {
      return Object.prototype.hasOwnProperty.call(state.params, id) ? state.params[id] : fallback;
    },
    reportTelemetry: function(data) {
      var now = performance.now();
      if (now - lastTelemetryAt < 250) return;
      lastTelemetryAt = now;
      if (!readyReported) {
        readyReported = true;
        postToParent('ready', {});
      }
      var safeData = data && typeof data === 'object' ? Object.assign({}, data) : {};
      if (typeof safeData.fps === 'number' && !Number.isFinite(safeData.fps)) {
        safeData.fps = 60;
      }
      postToParent('telemetry', safeData);
    },
    reportObjectSelect: function(info) {
      postToParent('select', info || null);
    },
    reportReady: function() {
      if (readyReported) return;
      readyReported = true;
      postToParent('ready', {});
    },
    reportError: function(message) {
      postToParent('error', { message: String(message || 'Ошибка выполнения симуляции').slice(0, 1200) });
    }
  };

  function notify(cmd) {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](cmd); } catch (err) { window.SANDBOX.reportError(err && err.message ? err.message : String(err)); }
    }
  }

  function runScriptCode(code, done) {
    try {
      var blob = new Blob([code], { type: 'application/javascript' });
      var url = URL.createObjectURL(blob);
      var s = document.createElement('script');
      s.src = url;
      s.onload = function() {
        try { URL.revokeObjectURL(url); } catch (_) {}
        if (done) done();
      };
      s.onerror = function() {
        try { URL.revokeObjectURL(url); } catch (_) {}
        try {
          (0, eval)(code);
          if (done) done();
        } catch (err) {
          window.SANDBOX.reportError(err && err.message ? err.message : String(err));
        }
      };
      (document.body || document.head || document.documentElement).appendChild(s);
    } catch (err) {
      try {
        (0, eval)(code);
        if (done) done();
      } catch (e2) {
        window.SANDBOX.reportError(e2 && e2.message ? e2.message : String(e2));
      }
    }
  }

  function bootWithThreeBundle(threeCode) {
    if (userStarted) return;
    userStarted = true;
    runScriptCode(threeCode, function() {
      runScriptCode(SHIM_CODE, function() {
        runScriptCode(USER_CODE, function() {
          setTimeout(function() {
            try { window.dispatchEvent(new Event('resize')); } catch (_) {}
            if (!readyReported && document.querySelector('canvas')) {
              window.SANDBOX.reportReady();
            }
          }, 150);
          setTimeout(function() {
            if (!document.querySelector('canvas') && !readyReported) {
              window.SANDBOX.reportError('Сцена не создала WebGL-канвас. Нажмите «Исправить автоматически» или «Макс. детали».');
            }
          }, 1400);
        });
      });
    });
  }

  window.addEventListener('message', function(ev) {
    var d = ev && ev.data;
    if (!d || d.source !== 'codex-sandbox-host') return;
    if (d.type === 'loadThreeBundle' && typeof d.code === 'string') {
      bootWithThreeBundle(d.code);
      return;
    }
    if (d.type === 'pause') {
      state.isPaused = true;
      notify({ type: 'pause' });
    } else if (d.type === 'resume') {
      state.isPaused = false;
      notify({ type: 'resume' });
    } else if (d.type === 'setSpeed' && typeof d.value === 'number') {
      state.speed = Math.max(0.1, Math.min(5, d.value));
      notify({ type: 'setSpeed', value: state.speed });
    } else if (d.type === 'setParam' && typeof d.id === 'string') {
      state.params[d.id] = d.value;
      notify({ type: 'setParam', id: d.id, value: d.value });
    } else if (d.type === 'triggerAction') {
      notify({ type: 'triggerAction', action: d.action || 'default' });
    } else if (d.type === 'reset') {
      if (d.params && typeof d.params === 'object') {
        state.params = Object.assign({}, d.params);
      }
      state.isPaused = false;
      notify({ type: 'reset', params: state.params });
    }
  });

  window.addEventListener('error', function(e) {
    var msg = e && (e.message || (e.error && e.error.message)) || 'Ошибка в коде симуляции';
    if (String(msg).indexOf('ResizeObserver') !== -1) return;
    window.SANDBOX.reportError(msg);
  });

  window.addEventListener('unhandledrejection', function(e) {
    var reason = e && e.reason;
    var msg = reason && reason.message ? reason.message : String(reason || 'Необработанная ошибка');
    window.SANDBOX.reportError(msg);
  });

  window.addEventListener('load', function() {
    if (${needsThree && !inlineThreeBundleFallback ? 'true' : 'false'}) {
      postToParent('needThreeBundle', {});
    } else {
      setTimeout(function() {
        try { window.dispatchEvent(new Event('resize')); } catch (_) {}
        if (!readyReported && document.querySelector('canvas')) {
          window.SANDBOX.reportReady();
        }
      }, 150);
    }
  });
})();
</script>`;

  const injection = `<meta http-equiv="Content-Security-Policy" content="${csp}">\n${baseStyleTag}\n${bridgeScript}\n${inlineThreeBlock}`;
  if (/<head[^>]*>/i.test(htmlShell)) {
    return htmlShell.replace(/<head[^>]*>/i, (m) => `${m}\n${injection}`);
  }
  return `<!DOCTYPE html><html><head>${injection}</head>${htmlShell}</html>`;
}
