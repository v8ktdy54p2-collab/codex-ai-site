import type { SandboxSimulation } from '../types/sandbox';

const SOLAR_SYSTEM_CODE = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #03050c; font-family: system-ui, -apple-system, sans-serif; color: #e2e8f0; }
  canvas { display: block; width: 100%; height: 100%; cursor: grab; }
  canvas:active { cursor: grabbing; }
  #labels { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
  .plabel { position: absolute; transform: translate(-50%, -135%); font-size: 11px; font-weight: 600; color: rgba(241,245,249,0.92); background: rgba(7,12,24,0.72); border: 1px solid rgba(148,163,184,0.28); padding: 2px 7px; border-radius: 999px; white-space: nowrap; }
</style>
</head>
<body>
<div id="labels"></div>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const isSoftwareGl = (() => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch { return true; }
})();

const renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x03050c);

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.2, 1200);
camera.position.set(0, 34, 62);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = !isSoftwareGl;
controls.dampingFactor = 0.06;
controls.minDistance = 7;
controls.maxDistance = 260;

// Procedural textures
function makePlanetTexture(type) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const ctx = c.getContext('2d');
  if (type === 'sun') {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#ff8c1a'); g.addColorStop(0.5, '#ffd24c'); g.addColorStop(1, '#ff7300');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(255,244,170,0.34)' : 'rgba(215,75,0,0.28)';
      ctx.beginPath();
      ctx.arc(Math.random() * 512, Math.random() * 256, 3 + Math.random() * 18, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (type === 'earth') {
    ctx.fillStyle = '#0f4c81'; ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#2e7d32';
    for (let i = 0; i < 26; i++) {
      ctx.beginPath();
      ctx.ellipse(Math.random() * 512, 35 + Math.random() * 185, 16 + Math.random() * 44, 10 + Math.random() * 22, Math.random() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#d4b483';
    for (let i = 0; i < 12; i++) {
      ctx.beginPath();
      ctx.ellipse(Math.random() * 512, 65 + Math.random() * 120, 8 + Math.random() * 18, 5 + Math.random() * 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillRect(0, 0, 512, 16); ctx.fillRect(0, 240, 512, 16);
    for (let i = 0; i < 45; i++) {
      ctx.beginPath();
      ctx.ellipse(Math.random() * 512, Math.random() * 256, 18 + Math.random() * 38, 3 + Math.random() * 6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (type === 'jupiter' || type === 'saturn') {
    const palette = type === 'jupiter'
      ? ['#c99e77', '#e6d3b3', '#b3754a', '#d7b896', '#915636', '#e2cdb0']
      : ['#e7d3a3', '#cbb27c', '#f0e2be', '#b89e68', '#dec894'];
    let y = 0;
    while (y < 256) {
      const h = 8 + Math.random() * 18;
      ctx.fillStyle = palette[Math.floor(Math.random() * palette.length)];
      ctx.fillRect(0, y, 512, h + 1);
      y += h;
    }
    if (type === 'jupiter') {
      ctx.fillStyle = '#b94e34';
      ctx.beginPath(); ctx.ellipse(320, 152, 34, 15, 0.08, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(245,214,185,0.6)'; ctx.lineWidth = 3; ctx.stroke();
    }
  } else {
    const colors = {
      mercury: ['#8c8982', '#64625e', '#a9a49c'],
      venus: ['#d8a962', '#e8c98e', '#b9823f'],
      mars: ['#b84f32', '#d2734d', '#843421'],
      uranus: ['#7fd4dc', '#a4e8ed', '#59b5c2'],
      neptune: ['#2e58c9', '#4576eb', '#1d3c94'],
    }[type] || ['#888', '#666', '#aaa'];
    ctx.fillStyle = colors[0]; ctx.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = i % 2 ? colors[1] : colors[2];
      ctx.globalAlpha = 0.28 + Math.random() * 0.25;
      ctx.beginPath();
      ctx.arc(Math.random() * 512, Math.random() * 256, 2 + Math.random() * 16, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

// Stars (Instanced feel via Points)
const starCount = 2600;
const starPos = new Float32Array(starCount * 3);
const starColors = new Float32Array(starCount * 3);
for (let i = 0; i < starCount; i++) {
  const r = 190 + Math.random() * 280;
  const theta = Math.random() * Math.PI * 2;
  const phi = Math.acos(2 * Math.random() - 1);
  starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
  starPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
  starPos[i * 3 + 2] = r * Math.cos(phi);
  const tint = Math.random();
  starColors[i * 3] = tint > 0.7 ? 0.8 : 1;
  starColors[i * 3 + 1] = tint > 0.35 ? 0.92 : 0.86;
  starColors[i * 3 + 2] = tint > 0.7 ? 1 : 0.95;
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ size: 0.75, vertexColors: true, transparent: true, opacity: 0.9 })));

// Lighting
const sunLight = new THREE.PointLight(0xfff0cc, 3.2, 320, 0.25);
scene.add(sunLight);
scene.add(new THREE.HemisphereLight(0x4b6b9e, 0x111827, 0.48));

// Sun
const sunGroup = new THREE.Group();
const sunMesh = new THREE.Mesh(
  new THREE.SphereGeometry(4.6, 48, 32),
  new THREE.MeshBasicMaterial({ map: makePlanetTexture('sun') })
);
sunMesh.userData = {
  info: {
    name: 'Солнце',
    details: 'Жёлтый карлик спектрального класса G2V. Содержит 99,86% массы Солнечной системы.',
    metrics: { 'Температура': '5 500 °C', 'Диаметр': '1 392 700 км', 'Возраст': '4,6 млрд лет' }
  }
};
sunGroup.add(sunMesh);

// Glow halo sprite
const glowCanvas = document.createElement('canvas');
glowCanvas.width = 256; glowCanvas.height = 256;
const gctx = glowCanvas.getContext('2d');
const grad = gctx.createRadialGradient(128, 128, 22, 128, 128, 128);
grad.addColorStop(0, 'rgba(255, 224, 130, 0.95)');
grad.addColorStop(0.28, 'rgba(255, 145, 30, 0.55)');
grad.addColorStop(0.65, 'rgba(255, 90, 0, 0.14)');
grad.addColorStop(1, 'rgba(255, 60, 0, 0)');
gctx.fillStyle = grad; gctx.fillRect(0, 0, 256, 256);
const glowSprite = new THREE.Sprite(new THREE.SpriteMaterial({
  map: new THREE.CanvasTexture(glowCanvas),
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  transparent: true
}));
glowSprite.scale.set(22, 22, 1);
sunGroup.add(glowSprite);
scene.add(sunGroup);

const PLANET_DEFS = [
  { key: 'mercury', name: 'Меркурий', r: 0.72, dist: 8.5, speed: 1.65, ecc: 0.08, tilt: 0.03, period: '88 дн.', temp: '−180..+430 °C', km: '57,9 млн км', v: '47,4 км/с', desc: 'Самая близкая к Солнцу планета с каменистой поверхностью и кратерами.' },
  { key: 'venus', name: 'Венера', r: 1.15, dist: 12.2, speed: 1.2, ecc: 0.02, tilt: 0.05, period: '225 дн.', temp: '+465 °C', km: '108,2 млн км', v: '35,0 км/с', desc: 'Самая горячая планета из-за плотной атмосферы и парникового эффекта.' },
  { key: 'earth', name: 'Земля', r: 1.28, dist: 16.8, speed: 1.0, ecc: 0.03, tilt: 0.41, period: '365 дн.', temp: '+15 °C', km: '149,6 млн км', v: '29,8 км/с', desc: 'Наш дом — единственная известная планета с жидкими океанами и жизнью.', moon: true },
  { key: 'mars', name: 'Марс', r: 0.94, dist: 21.8, speed: 0.78, ecc: 0.07, tilt: 0.44, period: '687 дн.', temp: '−65 °C', km: '227,9 млн км', v: '24,1 км/с', desc: 'Красная планета с высочайшим вулканом Олимп и полярными шапками.' },
  { key: 'jupiter', name: 'Юпитер', r: 3.1, dist: 31.0, speed: 0.42, ecc: 0.04, tilt: 0.05, period: '11,9 лет', temp: '−110 °C', km: '778,5 млн км', v: '13,1 км/с', desc: 'Крупнейший газовый гигант со штормом Большое Красное Пятно.' },
  { key: 'saturn', name: 'Сатурн', r: 2.55, dist: 41.5, speed: 0.31, ecc: 0.04, tilt: 0.47, period: '29,5 лет', temp: '−140 °C', km: '1,43 млрд км', v: '9,7 км/с', desc: 'Газовый гигант, знаменитый своей яркой многоуровневой системой колец.', rings: true },
  { key: 'uranus', name: 'Уран', r: 1.72, dist: 51.0, speed: 0.22, ecc: 0.04, tilt: 1.71, period: '84 года', temp: '−195 °C', km: '2,87 млрд км', v: '6,8 км/с', desc: 'Ледяной гигант, вращающийся практически «на боку».' },
  { key: 'neptune', name: 'Нептун', r: 1.65, dist: 59.5, speed: 0.17, ecc: 0.02, tilt: 0.49, period: '165 лет', temp: '−200 °C', km: '4,50 млрд км', v: '5,4 км/с', desc: 'Самая далёкая планета с сильнейшими ветрами в Солнечной системе.' },
];

const labelsContainer = document.getElementById('labels');
const pickables = [sunMesh];
const planets = [];
const orbitLines = [];

PLANET_DEFS.forEach((def, idx) => {
  // Orbit path
  const pts = [];
  for (let i = 0; i <= 128; i++) {
    const a = (i / 128) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * def.dist * (1 + def.ecc), 0, Math.sin(a) * def.dist));
  }
  const orbitLine = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.28 })
  );
  scene.add(orbitLine);
  orbitLines.push(orbitLine);

  const pivot = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(def.r, 36, 24),
    new THREE.MeshStandardMaterial({ map: makePlanetTexture(def.key), roughness: def.key === 'earth' ? 0.55 : 0.78, metalness: 0.05 })
  );
  mesh.rotation.z = def.tilt;
  mesh.userData = {
    info: {
      name: def.name,
      details: def.desc,
      metrics: { 'Расстояние': def.km, 'Орбитальная скорость': def.v, 'Год': def.period, 'Температура': def.temp }
    }
  };
  pivot.add(mesh);
  pickables.push(mesh);

  if (def.key === 'earth') {
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(def.r * 1.07, 32, 24),
      new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.22, side: THREE.BackSide, depthWrite: false })
    );
    pivot.add(atmo);
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.9 })
    );
    pivot.add(moon);
    pivot.userData.moon = moon;
  }
  if (def.rings) {
    const ringGeo = new THREE.RingGeometry(def.r * 1.38, def.r * 2.35, 64);
    const pos = ringGeo.attributes.position;
    const uv = ringGeo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const len = Math.hypot(pos.getX(i), pos.getY(i));
      uv.setXY(i, (len - def.r * 1.38) / (def.r * 0.97), 0.5);
    }
    const rc = document.createElement('canvas'); rc.width = 256; rc.height = 16;
    const rctx = rc.getContext('2d');
    const rg = rctx.createLinearGradient(0, 0, 256, 0);
    rg.addColorStop(0, 'rgba(200,180,140,0.0)');
    rg.addColorStop(0.18, 'rgba(226,204,158,0.85)');
    rg.addColorStop(0.45, 'rgba(182,158,118,0.35)');
    rg.addColorStop(0.68, 'rgba(235,216,178,0.9)');
    rg.addColorStop(1, 'rgba(190,170,130,0.0)');
    rctx.fillStyle = rg; rctx.fillRect(0, 0, 256, 16);
    const rtex = new THREE.CanvasTexture(rc); rtex.colorSpace = THREE.SRGBColorSpace;
    const ringMesh = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ map: rtex, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
    ringMesh.rotation.x = Math.PI / 2 - def.tilt * 0.85;
    pivot.add(ringMesh);
  }

  const labelEl = document.createElement('div');
  labelEl.className = 'plabel';
  labelEl.textContent = def.name;
  labelsContainer.appendChild(labelEl);

  scene.add(pivot);
  planets.push({ def, pivot, mesh, labelEl, angle: idx * 0.9 + 0.5 });
});

// Asteroid belt (InstancedMesh)
const astCount = 240;
const astGeo = new THREE.DodecahedronGeometry(0.18, 0);
const astMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.92 });
const asteroids = new THREE.InstancedMesh(astGeo, astMat, astCount);
const dummy = new THREE.Object3D();
const astMeta = [];
for (let i = 0; i < astCount; i++) {
  const angle = Math.random() * Math.PI * 2;
  const dist = 25.0 + Math.random() * 2.8;
  const y = (Math.random() - 0.5) * 1.6;
  const s = 0.45 + Math.random() * 1.15;
  astMeta.push({ angle, dist, y, s, spd: 0.08 + Math.random() * 0.08, rot: Math.random() * 3 });
  dummy.position.set(Math.cos(angle) * dist, y, Math.sin(angle) * dist);
  dummy.scale.setScalar(s);
  dummy.updateMatrix();
  asteroids.setMatrixAt(i, dummy.matrix);
}
asteroids.frustumCulled = false;
scene.add(asteroids);

// Selection raycasting
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let downPos = { x: 0, y: 0 };
let selectedPlanet = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downPos = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(pickables, false);
  if (hits.length > 0 && hits[0].object.userData?.info) {
    selectedPlanet = hits[0].object;
    window.SANDBOX.reportObjectSelect(hits[0].object.userData.info);
  }
});

let simTime = 0;
let lastFrame = performance.now();
let fpsAcc = 0, fpsCount = 0;
let frameId = 0;
const projVec = new THREE.Vector3();

function applyVisualParams() {
  const showOrbits = window.SANDBOX.getParam('showOrbits', true) !== false;
  orbitLines.forEach((l) => { l.visible = showOrbits; });
  const showAsteroids = window.SANDBOX.getParam('showAsteroids', true) !== false;
  asteroids.visible = showAsteroids;
  const glow = Number(window.SANDBOX.getParam('sunGlow', 1));
  glowSprite.scale.set(22 * glow, 22 * glow, 1);
  sunLight.intensity = 2.6 + glow * 0.9;
  const pScale = Number(window.SANDBOX.getParam('planetScale', 1));
  planets.forEach((p) => p.mesh.scale.setScalar(pScale));
}

window.SANDBOX.onCommand((cmd) => {
  if (cmd.type === 'reset') {
    simTime = 0;
    selectedPlanet = null;
    planets.forEach((p, idx) => { p.angle = idx * 0.9 + 0.5; });
    camera.position.set(0, 34, 62);
    controls.target.set(0, 0, 0);
    controls.update();
    window.SANDBOX.reportObjectSelect(null);
  } else if (cmd.type === 'triggerAction') {
    // Camera focus overview pulse
    camera.position.set(0, 58, 72);
    controls.target.set(0, 0, 0);
    controls.update();
  }
  applyVisualParams();
});

function afterDraw(cb) {
  const gl = renderer.getContext();
  const sync = gl.fenceSync && gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) { frameId = setTimeout(cb, 80); return; }
  gl.flush();
  const poll = () => {
    const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
    if (st === gl.UNSIGNALED) frameId = setTimeout(poll, 5);
    else { gl.deleteSync(sync); frameId = setTimeout(cb, 80); }
  };
  frameId = setTimeout(poll, 5);
}

function tick() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  const paused = window.SANDBOX.isPaused;
  const spd = window.SANDBOX.speed * Number(window.SANDBOX.getParam('orbitSpeed', 1));

  applyVisualParams();

  if (!paused) {
    simTime += dt * spd;
    sunMesh.rotation.y += dt * 0.14 * spd;
    planets.forEach((p) => {
      p.angle += dt * p.def.speed * 0.35 * spd;
      const x = Math.cos(p.angle) * p.def.dist * (1 + p.def.ecc);
      const z = Math.sin(p.angle) * p.def.dist;
      p.pivot.position.set(x, 0, z);
      p.mesh.rotation.y += dt * (p.def.key === 'jupiter' ? 1.4 : 0.7) * spd;
      if (p.pivot.userData.moon) {
        const ma = simTime * 2.8;
        p.pivot.userData.moon.position.set(Math.cos(ma) * 2.6, 0.2, Math.sin(ma) * 2.6);
      }
    });
    for (let i = 0; i < astCount; i++) {
      const a = astMeta[i];
      a.angle += dt * a.spd * spd * 0.4;
      dummy.position.set(Math.cos(a.angle) * a.dist, a.y, Math.sin(a.angle) * a.dist);
      dummy.rotation.set(a.rot + simTime * 0.4, a.rot + simTime * 0.3, 0);
      dummy.scale.setScalar(a.s);
      dummy.updateMatrix();
      asteroids.setMatrixAt(i, dummy.matrix);
    }
    asteroids.instanceMatrix.needsUpdate = true;
  }

  controls.update();
  renderer.render(scene, camera);

  // Update 2D labels
  const showLabels = window.SANDBOX.getParam('showLabels', true) !== false;
  planets.forEach((p) => {
    if (!showLabels) { p.labelEl.style.display = 'none'; return; }
    projVec.copy(p.pivot.position);
    projVec.y += p.def.r * Number(window.SANDBOX.getParam('planetScale', 1)) + 0.9;
    projVec.project(camera);
    if (projVec.z > 1) { p.labelEl.style.display = 'none'; return; }
    p.labelEl.style.display = 'block';
    p.labelEl.style.left = ((projVec.x * 0.5 + 0.5) * window.innerWidth) + 'px';
    p.labelEl.style.top = ((-projVec.y * 0.5 + 0.5) * window.innerHeight) + 'px';
  });

  if (dt > 0) { fpsAcc += 1 / dt; fpsCount++; }
  if (fpsCount >= 8) {
    const earthDays = Math.round(simTime * 58);
    window.SANDBOX.reportTelemetry({
      fps: Math.round(fpsAcc / fpsCount),
      simTime: Number(simTime.toFixed(1)),
      metrics: { 'Дней (Земля)': earthDays, 'Планет': 8, 'Астероидов': window.SANDBOX.getParam('showAsteroids', true) ? astCount : 0 }
    });
    fpsAcc = 0; fpsCount = 0;
  }

  if (isSoftwareGl) afterDraw(tick);
  else frameId = requestAnimationFrame(tick);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.SANDBOX.reportReady();
tick();
</script>
</body>
</html>`;

const ENGINE_CODE = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0a0f1c; font-family: system-ui, sans-serif; color: #e2e8f0; }
  canvas { display: block; width: 100%; height: 100%; cursor: grab; }
  #cycles { position: fixed; left: 16px; top: 14px; display: flex; gap: 6px; pointer-events: none; flex-wrap: wrap; }
  .cyl { font-size: 11px; padding: 4px 8px; border-radius: 8px; background: rgba(10,15,28,0.82); border: 1px solid rgba(148,163,184,0.22); }
</style>
</head>
<body>
<div id="cycles"></div>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const isSoftwareGl = (() => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch { return true; }
})();

const renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = !isSoftwareGl;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b101d);
scene.fog = new THREE.FogExp2(0x0b101d, 0.022);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 150);
camera.position.set(11.5, 6.2, 12.2);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = !isSoftwareGl;
controls.dampingFactor = 0.06;
controls.target.set(0, 1.4, 0);
controls.minDistance = 4;
controls.maxDistance = 32;

// Lights
const key = new THREE.DirectionalLight(0xfff1dc, 2.2);
key.position.set(9, 14, 10);
key.castShadow = !isSoftwareGl;
scene.add(key);
scene.add(new THREE.HemisphereLight(0x60a5fa, 0x1e293b, 0.9));
const rim = new THREE.DirectionalLight(0x38bdf8, 1.1);
rim.position.set(-10, 5, -9);
scene.add(rim);

// Ground platform
const floor = new THREE.Mesh(
  new THREE.CylinderGeometry(16, 16, 0.3, 48),
  new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.78, metalness: 0.25 })
);
floor.position.y = -2.65;
floor.receiveShadow = true;
scene.add(floor);
const grid = new THREE.GridHelper(24, 24, 0x334155, 0x1e293b);
grid.position.y = -2.49;
scene.add(grid);

const steelMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.92, roughness: 0.24 });
const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.85, roughness: 0.38 });
const copperMat = new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.88, roughness: 0.28 });
const blockMat = new THREE.MeshPhysicalMaterial({ color: 0x475569, metalness: 0.5, roughness: 0.35, transparent: true, opacity: 0.26, depthWrite: false });
const headMat = new THREE.MeshPhysicalMaterial({ color: 0x64748b, metalness: 0.55, roughness: 0.3, transparent: true, opacity: 0.24, depthWrite: false });

const engineRoot = new THREE.Group();
scene.add(engineRoot);

// Engine stand
const stand = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.45, 3.6), new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.7, metalness: 0.4 }));
stand.position.y = -2.25;
engineRoot.add(stand);

// Outer cutaway block & cylinder head
const blockMesh = new THREE.Mesh(new THREE.BoxGeometry(9.2, 4.2, 3.1), blockMat);
blockMesh.position.y = 0.8;
blockMesh.renderOrder = 3;
blockMesh.userData = { info: { name: 'Блок цилиндров', details: 'Несущий корпус с четырьмя цилиндрами в ряд. Полупрозрачный режим позволяет видеть движение поршней.' } };
engineRoot.add(blockMesh);

const headGroup = new THREE.Group();
const headMesh = new THREE.Mesh(new THREE.BoxGeometry(9.4, 1.5, 3.2), headMat);
headMesh.position.y = 3.7;
headMesh.renderOrder = 3;
headGroup.add(headMesh);
engineRoot.add(headGroup);

// Crankshaft
const crankGroup = new THREE.Group();
crankGroup.position.set(0, -0.8, 0);
const mainShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 10.6, 20), darkSteelMat);
mainShaft.rotation.z = Math.PI / 2;
mainShaft.userData = { info: { name: 'Коленчатый вал', details: 'Преобразует возвратно-поступательное движение поршней во вращательное.' } };
crankGroup.add(mainShaft);

const flywheel = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 0.35, 32), darkSteelMat);
flywheel.rotation.z = Math.PI / 2;
flywheel.position.x = -5.15;
flywheel.userData = { info: { name: 'Маховик', details: 'Сглаживает неравномерность вращения коленвала и накапливает кинетическую энергию.' } };
crankGroup.add(flywheel);
engineRoot.add(crankGroup);

// Camshaft
const camGroup = new THREE.Group();
camGroup.position.set(0, 4.3, 0);
const camShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 9.2, 16), steelMat);
camShaft.rotation.z = Math.PI / 2;
camGroup.add(camShaft);
engineRoot.add(camGroup);

// 4-cylinder inline firing order 1-3-4-2 (phase offsets in radians over 4*PI cycle)
const PHASE_OFFSETS = [0, Math.PI, Math.PI * 3, Math.PI * 2]; // 1, 2, 3, 4
const CRANK_OFFSETS = [0, Math.PI, Math.PI, 0];
const X_POS = [-3.0, -1.0, 1.0, 3.0];
const R = 0.72; // crank radius
const L = 2.15; // rod length
const cylinders = [];
const pickables = [blockMesh, mainShaft, flywheel];

X_POS.forEach((x, idx) => {
  // Crank throw
  const crankAngle0 = CRANK_OFFSETS[idx];
  const web1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.05, 0.42), steelMat);
  web1.position.set(x - 0.34, Math.cos(crankAngle0) * R * 0.5, Math.sin(crankAngle0) * R * 0.5);
  web1.rotation.x = crankAngle0;
  crankGroup.add(web1);
  const web2 = web1.clone(); web2.position.x = x + 0.34;
  crankGroup.add(web2);
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.72, 16), copperMat);
  pin.rotation.z = Math.PI / 2;
  pin.position.set(x, Math.cos(crankAngle0) * R, Math.sin(crankAngle0) * R);
  crankGroup.add(pin);

  // Cylinder liner
  const liner = new THREE.Mesh(
    new THREE.CylinderGeometry(0.84, 0.84, 2.7, 28, 1, true),
    new THREE.MeshPhysicalMaterial({ color: 0x94a3b8, metalness: 0.7, roughness: 0.25, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false })
  );
  liner.position.set(x, 1.75, 0);
  engineRoot.add(liner);

  // Piston group
  const piston = new THREE.Group();
  const pBody = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 0.92, 24), steelMat);
  pBody.userData = { info: { name: 'Поршень №' + (idx + 1), details: 'Воспринимает давление сгорающей топливной смеси и передаёт усилие через шатун на коленвал.' } };
  piston.add(pBody);
  pickables.push(pBody);
  for (let r = 0; r < 2; r++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.035, 8, 24), copperMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.28 - r * 0.14;
    piston.add(ring);
  }
  engineRoot.add(piston);

  // Connecting rod
  const rod = new THREE.Mesh(new THREE.BoxGeometry(0.24, L, 0.26), darkSteelMat);
  rod.userData = { info: { name: 'Шатун №' + (idx + 1), details: 'Соединяет поршень с шейкой коленчатого вала.' } };
  engineRoot.add(rod);
  pickables.push(rod);

  // Combustion chamber glow volume
  const chamberMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.15, depthWrite: false });
  const chamber = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.74, 0.8, 20), chamberMat);
  chamber.position.set(x, 2.7, 0);
  engineRoot.add(chamber);

  // Spark plug
  const plugBody = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.85, 12), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 }));
  plugBody.position.set(x, 3.65, 0);
  headGroup.add(plugBody);
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0 });
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10), sparkMat);
  spark.position.set(x, 3.05, 0);
  headGroup.add(spark);

  // Valves (intake & exhaust)
  const inValve = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.28, 0.7, 14), new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.7, roughness: 0.3 }));
  inValve.position.set(x - 0.32, 3.45, 0.36);
  headGroup.add(inValve);
  const exValve = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.28, 0.7, 14), new THREE.MeshStandardMaterial({ color: 0xf97316, metalness: 0.7, roughness: 0.3 }));
  exValve.position.set(x + 0.32, 3.45, -0.36);
  headGroup.add(exValve);

  cylinders.push({ idx, x, piston, rod, chamber, chamberMat, spark, sparkMat, inValve, exValve });
});

const cyclesDiv = document.getElementById('cycles');
const cylBadges = cylinders.map((_, i) => {
  const el = document.createElement('div');
  el.className = 'cyl';
  el.textContent = 'Ц' + (i + 1) + ': —';
  cyclesDiv.appendChild(el);
  return el;
});

// Raycasting
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let downPos = { x: 0, y: 0 };
renderer.domElement.addEventListener('pointerdown', (e) => { downPos = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(pickables, false);
  if (hits.length > 0 && hits[0].object.userData?.info) {
    window.SANDBOX.reportObjectSelect(hits[0].object.userData.info);
  }
});

let theta = 0;
let lastFrame = performance.now();
let fpsAcc = 0, fpsCount = 0;
let frameId = 0;
let explodeCurrent = 0;

function strokeInfo(phase) {
  const p = ((phase % (Math.PI * 4)) + Math.PI * 4) % (Math.PI * 4);
  if (p < Math.PI) return { name: 'Впуск', color: 0x38bdf8, op: 0.25 + 0.15 * Math.sin(p), intake: Math.sin(p), exhaust: 0, spark: 0 };
  if (p < Math.PI * 2) return { name: 'Сжатие', color: 0xf59e0b, op: 0.18 + 0.35 * ((p - Math.PI) / Math.PI), intake: 0, exhaust: 0, spark: p > Math.PI * 1.9 ? 1 : 0 };
  if (p < Math.PI * 3) {
    const t = (p - Math.PI * 2) / Math.PI;
    return { name: 'Рабочий ход', color: t < 0.2 ? 0xfef08a : 0xf97316, op: Math.max(0.15, 0.85 * (1 - t * 0.75)), intake: 0, exhaust: 0, spark: t < 0.12 ? 1 - t / 0.12 : 0 };
  }
  return { name: 'Выпуск', color: 0x94a3b8, op: 0.3 * Math.sin(p - Math.PI * 3), intake: 0, exhaust: Math.sin(p - Math.PI * 3), spark: 0 };
}

window.SANDBOX.onCommand((cmd) => {
  if (cmd.type === 'reset') {
    theta = 0;
    camera.position.set(11.5, 6.2, 12.2);
    controls.target.set(0, 1.4, 0);
    controls.update();
  } else if (cmd.type === 'triggerAction') {
    theta += Math.PI * 0.5;
  }
});

function afterDraw(cb) {
  const gl = renderer.getContext();
  const sync = gl.fenceSync && gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) { frameId = setTimeout(cb, 80); return; }
  gl.flush();
  const poll = () => {
    const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
    if (st === gl.UNSIGNALED) frameId = setTimeout(poll, 5);
    else { gl.deleteSync(sync); frameId = setTimeout(cb, 80); }
  };
  frameId = setTimeout(poll, 5);
}

function tick() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  const rpm = Number(window.SANDBOX.getParam('rpm', 650));
  const opacity = Number(window.SANDBOX.getParam('cutaway', 0.25));
  const explodeTarget = Number(window.SANDBOX.getParam('explode', 0));
  explodeCurrent = THREE.MathUtils.damp(explodeCurrent, explodeTarget, 6, dt);

  blockMat.opacity = opacity;
  headMat.opacity = Math.max(0.1, opacity * 0.9);
  blockMesh.visible = opacity > 0.04;
  headGroup.position.y = explodeCurrent * 2.2;
  camGroup.position.y = 4.3 + explodeCurrent * 3.1;

  if (!window.SANDBOX.isPaused) {
    // Visual scaled angular velocity so strokes are clearly readable
    const radPerSec = (rpm / 60) * Math.PI * 0.35 * window.SANDBOX.speed;
    theta += dt * radPerSec;
  }

  crankGroup.rotation.x = theta;
  camGroup.rotation.x = theta * 0.5;

  cylinders.forEach((c, i) => {
    const a = theta + CRANK_OFFSETS[i];
    const pinY = -0.8 + Math.cos(a) * R;
    const pinZ = Math.sin(a) * R;
    const pistonY = -0.8 + R * Math.cos(a) + Math.sqrt(Math.max(0.01, L * L - pinZ * pinZ));
    c.piston.position.set(c.x, pistonY, 0);

    // Rod center & tilt
    c.rod.position.set(c.x, (pinY + pistonY) * 0.5, pinZ * 0.5);
    c.rod.rotation.x = -Math.atan2(pinZ, pistonY - pinY);

    // Combustion volume between piston crown and head bottom (y = 3.0)
    const crownY = pistonY + 0.46;
    const h = Math.max(0.12, 3.05 - crownY);
    c.chamber.position.y = crownY + h * 0.5;
    c.chamber.scale.y = h / 0.8;

    const info = strokeInfo(theta + PHASE_OFFSETS[i]);
    c.chamberMat.color.setHex(info.color);
    c.chamberMat.opacity = info.op;
    c.sparkMat.opacity = info.spark;
    c.spark.scale.setScalar(0.7 + info.spark * 0.9);
    c.inValve.position.y = 3.45 - info.intake * 0.28;
    c.exValve.position.y = 3.45 - info.exhaust * 0.28;

    cylBadges[i].textContent = 'Ц' + (i + 1) + ': ' + info.name;
    cylBadges[i].style.borderColor = '#' + info.color.toString(16).padStart(6, '0');
  });

  controls.update();
  renderer.render(scene, camera);

  if (dt > 0) { fpsAcc += 1 / dt; fpsCount++; }
  if (fpsCount >= 8) {
    window.SANDBOX.reportTelemetry({
      fps: Math.round(fpsAcc / fpsCount),
      simTime: Number((theta / (Math.PI * 2)).toFixed(1)),
      metrics: { 'Обороты': Math.round(rpm) + ' об/мин', 'Цикл': '4-тактный (1-3-4-2)', 'Мощность ~': Math.round(rpm * 0.028) + ' л.с.' }
    });
    fpsAcc = 0; fpsCount = 0;
  }

  if (isSoftwareGl) afterDraw(tick);
  else frameId = requestAnimationFrame(tick);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.SANDBOX.reportReady();
tick();
</script>
</body>
</html>`;

const CITY_CODE = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0f172a; }
  canvas { display: block; width: 100%; height: 100%; cursor: grab; }
</style>
</head>
<body>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const isSoftwareGl = (() => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch { return true; }
})();

const renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = !isSoftwareGl;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1224);
scene.fog = new THREE.FogExp2(0x0b1224, 0.011);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.3, 300);
camera.position.set(34, 24, 38);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = !isSoftwareGl;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI * 0.48;
controls.minDistance = 8;
controls.maxDistance = 120;
controls.target.set(0, 2, 0);

const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff4d6, 2.4);
sun.castShadow = !isSoftwareGl;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -40; sun.shadow.camera.right = 40;
sun.shadow.camera.top = 40; sun.shadow.camera.bottom = -40;
scene.add(sun);

// Extended terrain
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(260, 260),
  new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.92 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// Park plaza center
const park = new THREE.Mesh(
  new THREE.BoxGeometry(10.5, 0.14, 10.5),
  new THREE.MeshStandardMaterial({ color: 0x1d4b34, roughness: 0.88 })
);
park.position.y = 0.07;
park.receiveShadow = true;
park.userData = { info: { name: 'Центральный парк', details: 'Зелёная зона отдыха с фонтаном и деревьями в сердце квартала.' } };
scene.add(park);

// Animated fountain
const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.3, 0.45, 24), new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6 }));
basin.position.y = 0.35; scene.add(basin);
const water = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.85, 0.15, 24), new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.1, metalness: 0.3 }));
water.position.y = 0.52; scene.add(water);
const jet = new THREE.Mesh(new THREE.ConeGeometry(0.45, 2.1, 14), new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.65 }));
jet.position.y = 1.4; scene.add(jet);

// Roads grid
const roadMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.82 });
const lineMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.55 });
const roadCoords = [-21, -7, 7, 21];
roadCoords.forEach((p) => {
  const rx = new THREE.Mesh(new THREE.PlaneGeometry(86, 3.2), roadMat);
  rx.rotation.x = -Math.PI / 2; rx.position.set(0, 0.02, p); scene.add(rx);
  const rz = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 86), roadMat);
  rz.rotation.x = -Math.PI / 2; rz.position.set(p, 0.025, 0); scene.add(rz);
  for (let d = -38; d <= 38; d += 4) {
    const dashX = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.14), lineMat);
    dashX.rotation.x = -Math.PI / 2; dashX.position.set(d, 0.04, p); scene.add(dashX);
    const dashZ = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 1.6), lineMat);
    dashZ.rotation.x = -Math.PI / 2; dashZ.position.set(p, 0.042, d); scene.add(dashZ);
  }
});

// Window texture generator
function makeWindowTexture(hue, seed) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = hue; ctx.fillRect(0, 0, 128, 256);
  const em = document.createElement('canvas'); em.width = 128; em.height = 256;
  const ectx = em.getContext('2d');
  ectx.fillStyle = '#000'; ectx.fillRect(0, 0, 128, 256);
  let r = seed;
  const rand = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  for (let y = 12; y < 248; y += 16) {
    for (let x = 10; x < 118; x += 18) {
      const lit = rand() > 0.36;
      ctx.fillStyle = lit ? '#a5d8ff' : '#1e293b';
      ctx.fillRect(x, y, 12, 9);
      if (lit) {
        ectx.fillStyle = rand() > 0.3 ? '#ffd89b' : '#93c5fd';
        ectx.fillRect(x, y, 12, 9);
      }
    }
  }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(em); emissiveMap.colorSpace = THREE.SRGBColorSpace;
  return { map, emissiveMap };
}

const buildingMaterials = [];
const pickables = [park];
const blockCoords = [-14, 0, 14];
let bSeed = 42;
let buildingCount = 0;

blockCoords.forEach((bx) => {
  blockCoords.forEach((bz) => {
    if (bx === 0 && bz === 0) return; // park
    const dist = Math.hypot(bx, bz);
    const numSub = dist < 16 ? 2 : 3;
    for (let s = 0; s < numSub; s++) {
      bSeed += 13;
      const h = (dist < 16 ? 12 : 6) + Math.abs(Math.sin(bSeed)) * (dist < 16 ? 18 : 11);
      const w = 3.2 + (bSeed % 3) * 0.7;
      const d = 3.2 + ((bSeed + 1) % 3) * 0.7;
      const ox = bx + (s - (numSub - 1) / 2) * 3.1;
      const oz = bz + Math.sin(bSeed) * 2.1;

      const palette = ['#334155', '#3b4a62', '#2b394e', '#475569'];
      const tex = makeWindowTexture(palette[bSeed % palette.length], bSeed * 7);
      const mat = new THREE.MeshStandardMaterial({
        map: tex.map,
        emissive: new THREE.Color(0xffe0a8),
        emissiveMap: tex.emissiveMap,
        emissiveIntensity: 0.9,
        roughness: 0.35,
        metalness: 0.45
      });
      buildingMaterials.push(mat);

      const group = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      body.position.y = h / 2;
      body.castShadow = !isSoftwareGl;
      body.receiveShadow = true;
      body.userData = {
        info: {
          name: h > 18 ? 'Бизнес-башня #' + (buildingCount + 1) : 'Жилой комплекс #' + (buildingCount + 1),
          details: 'Композитное здание с процедурным остеклением и адаптивной подсветкой окон.',
          metrics: { 'Высота': Math.round(h * 3.4) + ' м', 'Этажей ~': Math.round(h * 1.1) }
        }
      };
      group.add(body);
      pickables.push(body);

      // Rooftop cap + spire for tall buildings
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.7, d * 0.78), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 }));
      roof.position.y = h + 0.35;
      group.add(roof);
      if (h > 19) {
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 3.6, 8), new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.9, roughness: 0.2 }));
        spire.position.y = h + 2.4;
        group.add(spire);
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), new THREE.MeshBasicMaterial({ color: 0xf43f5e }));
        beacon.position.y = h + 4.2;
        group.add(beacon);
      }

      group.position.set(ox, 0, oz);
      scene.add(group);
      buildingCount++;
    }
  });
});

// Trees (InstancedMesh)
const treePos = [
  [-3.8,-3.8],[-3.8,0],[-3.8,3.8],[3.8,-3.8],[3.8,0],[3.8,3.8],[0,-3.8],[0,3.8],
  [-2.6,-2.4],[2.6,2.4],[-2.6,2.4],[2.6,-2.4],
  [-26,-16],[-26,0],[-26,16],[26,-16],[26,0],[26,16],[0,-26],[0,26],[-16,-26],[16,-26],[-16,26],[16,26]
];
const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.2, 1.3, 8), new THREE.MeshStandardMaterial({ color: 0x5c3d2e, roughness: 0.9 }), treePos.length);
const crowns = new THREE.InstancedMesh(new THREE.ConeGeometry(0.95, 2.2, 8), new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.85 }), treePos.length);
const dummy = new THREE.Object3D();
treePos.forEach(([x, z], i) => {
  const sc = 0.85 + (i % 4) * 0.14;
  dummy.position.set(x, 0.65 * sc, z); dummy.scale.setScalar(sc); dummy.updateMatrix(); trunks.setMatrixAt(i, dummy.matrix);
  dummy.position.set(x, 2.0 * sc, z); dummy.scale.setScalar(sc); dummy.updateMatrix(); crowns.setMatrixAt(i, dummy.matrix);
  crowns.setColorAt(i, new THREE.Color().setHSL(0.36 + (i % 3) * 0.025, 0.6, 0.34 + (i % 3) * 0.05));
});
trunks.frustumCulled = false; crowns.frustumCulled = false;
scene.add(trunks, crowns);

// Animated cars
const cars = [];
const carColors = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0xe2e8f0, 0x8b5cf6];
for (let i = 0; i < 28; i++) {
  const axis = i % 2 === 0 ? 'x' : 'z';
  const laneIdx = i % roadCoords.length;
  const dir = i % 4 < 2 ? 1 : -1;
  const laneOffset = dir * 0.72;
  const car = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(axis === 'x' ? 1.55 : 0.78, 0.42, axis === 'x' ? 0.78 : 1.55),
    new THREE.MeshStandardMaterial({ color: carColors[i % carColors.length], metalness: 0.6, roughness: 0.3 })
  );
  body.position.y = 0.28; car.add(body);
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(axis === 'x' ? 0.8 : 0.66, 0.32, axis === 'x' ? 0.66 : 0.8),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.8 })
  );
  cabin.position.y = 0.62; car.add(cabin);
  const headL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.56), new THREE.MeshBasicMaterial({ color: 0xfef9c3 }));
  if (axis === 'x') { headL.position.set(dir * 0.79, 0.28, 0); }
  else { headL.rotation.y = Math.PI / 2; headL.position.set(0, 0.28, dir * 0.79); }
  car.add(headL);
  scene.add(car);
  cars.push({ car, axis, road: roadCoords[laneIdx] + laneOffset, dir, pos: -38 + Math.random() * 76, spd: 5 + Math.random() * 4.5, headL });
}

// Raycast selection
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let downPos = { x: 0, y: 0 };
renderer.domElement.addEventListener('pointerdown', (e) => { downPos = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(pickables, false);
  if (hits.length > 0 && hits[0].object.userData?.info) {
    window.SANDBOX.reportObjectSelect(hits[0].object.userData.info);
  }
});

let simTime = 0;
let lastFrame = performance.now();
let fpsAcc = 0, fpsCount = 0;
let frameId = 0;

function updateAtmosphere() {
  const hour = Number(window.SANDBOX.getParam('timeOfDay', 20.5));
  const lightsOn = window.SANDBOX.getParam('cityLights', true) !== false;
  const ang = ((hour - 6) / 12) * Math.PI;
  const sunElev = Math.sin(ang);
  sun.position.set(Math.cos(ang) * 48, Math.max(-18, sunElev * 48), 26);

  const dayF = THREE.MathUtils.clamp((sunElev + 0.15) / 0.65, 0, 1);
  const nightSky = new THREE.Color(0x070d1b);
  const sunsetSky = new THREE.Color(0x3b233a);
  const daySky = new THREE.Color(0x4f84b8);
  const sky = sunElev > 0 && sunElev < 0.35
    ? sunsetSky.clone().lerp(daySky, sunElev / 0.35)
    : nightSky.clone().lerp(daySky, dayF);

  scene.background = sky;
  scene.fog.color.copy(sky);
  sun.intensity = 0.25 + dayF * 2.4;
  hemi.intensity = 0.35 + dayF * 0.7;
  const emIntensity = lightsOn ? THREE.MathUtils.lerp(1.15, 0.08, dayF) : 0;
  buildingMaterials.forEach((m) => { m.emissiveIntensity = emIntensity; });
  cars.forEach((c) => { c.headL.visible = lightsOn || dayF < 0.6; });
}

window.SANDBOX.onCommand((cmd) => {
  if (cmd.type === 'reset') {
    simTime = 0;
    camera.position.set(34, 24, 38);
    controls.target.set(0, 2, 0);
    controls.update();
  } else if (cmd.type === 'triggerAction') {
    // Smooth switch between top-down and street hero shot
    if (camera.position.y > 30) camera.position.set(24, 9, 24);
    else camera.position.set(34, 36, 38);
    controls.update();
  }
});

function afterDraw(cb) {
  const gl = renderer.getContext();
  const sync = gl.fenceSync && gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) { frameId = setTimeout(cb, 80); return; }
  gl.flush();
  const poll = () => {
    const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
    if (st === gl.UNSIGNALED) frameId = setTimeout(poll, 5);
    else { gl.deleteSync(sync); frameId = setTimeout(cb, 80); }
  };
  frameId = setTimeout(poll, 5);
}

function tick() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  updateAtmosphere();
  const traffic = Number(window.SANDBOX.getParam('traffic', 1));

  if (!window.SANDBOX.isPaused) {
    simTime += dt * window.SANDBOX.speed;
    jet.scale.y = 0.85 + Math.sin(simTime * 5) * 0.25;
    cars.forEach((c, i) => {
      c.car.visible = i < Math.round(cars.length * Math.min(1, traffic / 1.5));
      c.pos += c.dir * c.spd * dt * window.SANDBOX.speed * (0.4 + traffic * 0.6);
      if (c.pos > 42) c.pos = -42;
      if (c.pos < -42) c.pos = 42;
      if (c.axis === 'x') c.car.position.set(c.pos, 0.03, c.road);
      else c.car.position.set(c.road, 0.03, c.pos);
    });
  }

  controls.update();
  renderer.render(scene, camera);

  if (dt > 0) { fpsAcc += 1 / dt; fpsCount++; }
  if (fpsCount >= 8) {
    const h = Number(window.SANDBOX.getParam('timeOfDay', 20.5));
    const hh = String(Math.floor(h)).padStart(2, '0');
    const mm = String(Math.floor((h % 1) * 60)).padStart(2, '0');
    window.SANDBOX.reportTelemetry({
      fps: Math.round(fpsAcc / fpsCount),
      simTime: Number(simTime.toFixed(1)),
      metrics: { 'Время': hh + ':' + mm, 'Зданий': buildingCount, 'Машин': Math.round(cars.length * Math.min(1, traffic / 1.5)) }
    });
    fpsAcc = 0; fpsCount = 0;
  }

  if (isSoftwareGl) afterDraw(tick);
  else frameId = requestAnimationFrame(tick);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.SANDBOX.reportReady();
tick();
</script>
</body>
</html>`;

const EARTHQUAKE_CODE = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0c1220; font-family: system-ui, sans-serif; color: #e2e8f0; }
  canvas.three { display: block; width: 100%; height: 100%; cursor: grab; }
  #seismo-box { position: fixed; left: 16px; top: 14px; width: 220px; background: rgba(10,15,28,0.84); border: 1px solid rgba(148,163,184,0.26); border-radius: 12px; padding: 8px 10px; pointer-events: none; }
  #seismo-box .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #94a3b8; margin-bottom: 4px; display: flex; justify-content: space-between; }
  #seismo { display: block; width: 200px; height: 48px; }
</style>
</head>
<body>
<div id="seismo-box">
  <div class="lbl"><span>Сейсмограф</span><span id="mag-val">M 6.2</span></div>
  <canvas id="seismo" width="200" height="48"></canvas>
</div>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const isSoftwareGl = (() => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch { return true; }
})();

const renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
renderer.domElement.className = 'three';
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = !isSoftwareGl;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0c1220);
scene.fog = new THREE.FogExp2(0x0c1220, 0.014);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.2, 200);
camera.position.set(22, 16, 26);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = !isSoftwareGl;
controls.target.set(0, 3.5, 0);
controls.minDistance = 8;
controls.maxDistance = 65;

const key = new THREE.DirectionalLight(0xfff1dc, 2.3);
key.position.set(14, 22, 16);
key.castShadow = !isSoftwareGl;
scene.add(key);
scene.add(new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.8));

// Static base world
const worldFloor = new THREE.Mesh(
  new THREE.PlaneGeometry(200, 200),
  new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.94 })
);
worldFloor.rotation.x = -Math.PI / 2;
worldFloor.position.y = -2.2;
scene.add(worldFloor);

// Hydraulic seismic base
const subBase = new THREE.Mesh(
  new THREE.BoxGeometry(20, 0.8, 16),
  new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7, metalness: 0.4 })
);
subBase.position.y = -1.8;
scene.add(subBase);

// Shake table plate
const tableGroup = new THREE.Group();
const plate = new THREE.Mesh(
  new THREE.BoxGeometry(19, 1.0, 15),
  new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.82 })
);
plate.position.y = -0.5;
plate.receiveShadow = true;
tableGroup.add(plate);

// Seismic fault crack line
const faultLine = new THREE.Mesh(
  new THREE.BoxGeometry(18.6, 0.08, 0.28),
  new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.5 })
);
faultLine.position.set(0, 0.02, 0.8);
tableGroup.add(faultLine);

// Expanding seismic wave rings
const waveRings = [];
for (let i = 0; i < 3; i++) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.8, 1.25, 48),
    new THREE.MeshBasicMaterial({ color: i === 0 ? 0xf43f5e : 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0, depthWrite: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  tableGroup.add(ring);
  waveRings.push({ ring, t: i * 0.33 });
}

// Buildings with real harmonic sway per story
const BLDG_SPECS = [
  { x: -6.2, z: -3.2, w: 3.1, d: 3.1, floors: 3, color: 0x60a5fa, freq: 2.8, name: 'Низкий офис (3 эт.)' },
  { x: -1.4, z: -3.0, w: 3.0, d: 3.0, floors: 6, color: 0x38bdf8, freq: 1.85, name: 'Жилая башня (6 эт.)' },
  { x: 3.8, z: -3.0, w: 3.2, d: 3.2, floors: 9, color: 0xa78bfa, freq: 1.25, name: 'Небоскрёб (9 эт.)' },
  { x: -4.2, z: 3.4, w: 3.6, d: 2.8, floors: 5, color: 0x34d399, freq: 2.1, name: 'Лаборатория (5 эт.)' },
  { x: 2.0, z: 3.4, w: 2.9, d: 2.9, floors: 7, color: 0xfbbf24, freq: 1.5, name: 'Деловой центр (7 эт.)' },
];

const buildings = [];
const pickables = [];

BLDG_SPECS.forEach((sp) => {
  const baseGroup = new THREE.Group();
  baseGroup.position.set(sp.x, 0, sp.z);
  const isolatorMat = new THREE.MeshStandardMaterial({ color: 0x10b981, metalness: 0.7, roughness: 0.3 });
  const isolator = new THREE.Mesh(new THREE.BoxGeometry(sp.w * 1.06, 0.28, sp.d * 1.06), isolatorMat);
  isolator.position.y = 0.14;
  baseGroup.add(isolator);

  const floorGroups = [];
  const floorMats = [];
  let parent = baseGroup;
  for (let f = 0; f < sp.floors; f++) {
    const fg = new THREE.Group();
    fg.position.y = f === 0 ? 0.28 : 1.15;
    const fMat = new THREE.MeshStandardMaterial({ color: sp.color, roughness: 0.42, metalness: 0.35 });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(sp.w, 1.04, sp.d), fMat);
    slab.position.y = 0.52;
    slab.castShadow = !isSoftwareGl;
    slab.receiveShadow = true;
    slab.userData = { info: { name: sp.name, details: 'Этажная модель с затухающими гармоническими колебаниями и расчётом резонанса.' } };
    fg.add(slab);
    pickables.push(slab);
    // Window band accent
    const band = new THREE.Mesh(new THREE.BoxGeometry(sp.w + 0.04, 0.36, sp.d + 0.04), new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.18, metalness: 0.8 }));
    band.position.y = 0.6;
    fg.add(band);

    parent.add(fg);
    parent = fg;
    floorGroups.push(fg);
    floorMats.push(fMat);
  }
  tableGroup.add(baseGroup);
  buildings.push({ sp, baseGroup, isolator, isolatorMat, floorGroups, floorMats, xDisp: 0, xVel: 0, zDisp: 0, zVel: 0, damage: 0 });
});

scene.add(tableGroup);

// Raycasting
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let downPos = { x: 0, y: 0 };
renderer.domElement.addEventListener('pointerdown', (e) => { downPos = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(pickables, false);
  if (hits.length > 0 && hits[0].object.userData?.info) {
    window.SANDBOX.reportObjectSelect(hits[0].object.userData.info);
  }
});

// Seismograph 2D canvas
const sCanvas = document.getElementById('seismo');
const sCtx = sCanvas.getContext('2d');
const magLabel = document.getElementById('mag-val');
const seismoSamples = new Array(100).fill(0);

let simTime = 0;
let quakeBoost = 0;
let lastFrame = performance.now();
let fpsAcc = 0, fpsCount = 0;
let frameId = 0;
let groundX = 0, groundZ = 0, prevGroundX = 0, prevGroundZ = 0;

window.SANDBOX.onCommand((cmd) => {
  if (cmd.type === 'reset') {
    simTime = 0; quakeBoost = 0; groundX = 0; groundZ = 0; prevGroundX = 0; prevGroundZ = 0;
    buildings.forEach((b) => {
      b.xDisp = 0; b.xVel = 0; b.zDisp = 0; b.zVel = 0; b.damage = 0;
      b.floorGroups.forEach((fg) => { fg.rotation.set(0, 0, 0); });
      b.floorMats.forEach((m) => m.color.setHex(b.sp.color));
    });
    seismoSamples.fill(0);
    camera.position.set(22, 16, 26);
    controls.target.set(0, 3.5, 0);
    controls.update();
  } else if (cmd.type === 'triggerAction') {
    quakeBoost = 1.6;
  }
});

function afterDraw(cb) {
  const gl = renderer.getContext();
  const sync = gl.fenceSync && gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) { frameId = setTimeout(cb, 80); return; }
  gl.flush();
  const poll = () => {
    const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
    if (st === gl.UNSIGNALED) frameId = setTimeout(poll, 5);
    else { gl.deleteSync(sync); frameId = setTimeout(cb, 80); }
  };
  frameId = setTimeout(poll, 5);
}

function drawSeismo() {
  sCtx.clearRect(0, 0, 200, 48);
  sCtx.strokeStyle = 'rgba(148,163,184,0.22)';
  sCtx.beginPath(); sCtx.moveTo(0, 24); sCtx.lineTo(200, 24); sCtx.stroke();
  sCtx.strokeStyle = '#f43f5e';
  sCtx.lineWidth = 1.6;
  sCtx.beginPath();
  for (let i = 0; i < seismoSamples.length; i++) {
    const x = (i / (seismoSamples.length - 1)) * 200;
    const y = 24 - seismoSamples[i] * 18;
    if (i === 0) sCtx.moveTo(x, y); else sCtx.lineTo(x, y);
  }
  sCtx.stroke();
}

function tick() {
  const now = performance.now();
  const dt = Math.min(0.04, (now - lastFrame) / 1000);
  lastFrame = now;

  const magnitude = Number(window.SANDBOX.getParam('magnitude', 6.2));
  const waveFreq = Number(window.SANDBOX.getParam('frequency', 1.8));
  const hasIsolators = window.SANDBOX.getParam('baseIsolation', true) !== false;
  magLabel.textContent = 'M ' + magnitude.toFixed(1);

  if (!window.SANDBOX.isPaused) {
    const sdt = dt * window.SANDBOX.speed;
    simTime += sdt;
    quakeBoost = Math.max(0, quakeBoost - sdt * 0.65);

    const amp = Math.pow(10, (magnitude - 5.2) * 0.34) * 0.22 + quakeBoost * 0.45;
    prevGroundX = groundX; prevGroundZ = groundZ;
    groundX = Math.sin(simTime * waveFreq * Math.PI * 2) * amp + Math.sin(simTime * waveFreq * 4.7) * amp * 0.35;
    groundZ = Math.cos(simTime * waveFreq * Math.PI * 1.45) * amp * 0.55;
    tableGroup.position.set(groundX, Math.sin(simTime * waveFreq * 7) * amp * 0.08, groundZ);

    const groundAccX = (groundX - prevGroundX) / Math.max(0.008, sdt);
    const groundAccZ = (groundZ - prevGroundZ) / Math.max(0.008, sdt);

    const isolationFactor = hasIsolators ? 0.38 : 1.0;
    const damp = hasIsolators ? 2.4 : 0.72;

    let avgDmg = 0;
    buildings.forEach((b) => {
      b.isolatorMat.color.setHex(hasIsolators ? 0x10b981 : 0x64748b);
      const k = Math.pow(b.sp.freq * Math.PI * 2, 2);
      const forceX = -k * b.xDisp - damp * b.xVel - groundAccX * 0.22 * isolationFactor;
      const forceZ = -k * b.zDisp - damp * b.zVel - groundAccZ * 0.22 * isolationFactor;
      b.xVel += forceX * sdt; b.xDisp += b.xVel * sdt;
      b.zVel += forceZ * sdt; b.zDisp += b.zVel * sdt;
      b.xDisp = THREE.MathUtils.clamp(b.xDisp, -1.6, 1.6);
      b.zDisp = THREE.MathUtils.clamp(b.zDisp, -1.6, 1.6);

      const tiltMag = Math.hypot(b.xDisp, b.zDisp);
      if (tiltMag > 0.28) {
        b.damage = Math.min(100, b.damage + (tiltMag - 0.28) * 18 * sdt);
      }
      avgDmg += b.damage;

      b.floorGroups.forEach((fg, fi) => {
        const w = (fi + 1) / b.sp.floors;
        fg.rotation.z = -b.xDisp * 0.085 * w;
        fg.rotation.x = b.zDisp * 0.085 * w;
        const dm = b.damage / 100;
        b.floorMats[fi].color.setHex(b.sp.color).lerp(new THREE.Color(0xef4444), dm * 0.75);
      });
    });

    // Wave rings
    waveRings.forEach((wr) => {
      wr.t = (wr.t + sdt * 0.45 * (0.6 + waveFreq * 0.3)) % 1;
      const s = 0.6 + wr.t * 8.5;
      wr.ring.scale.setScalar(s);
      wr.ring.material.opacity = Math.max(0, (1 - wr.t) * Math.min(0.85, amp * 0.9));
    });

    seismoSamples.push(THREE.MathUtils.clamp(groundX / 1.4, -1, 1));
    if (seismoSamples.length > 100) seismoSamples.shift();
    drawSeismo();

    if (dt > 0) { fpsAcc += 1 / dt; fpsCount++; }
    if (fpsCount >= 8) {
      window.SANDBOX.reportTelemetry({
        fps: Math.round(fpsAcc / fpsCount),
        simTime: Number(simTime.toFixed(1)),
        metrics: {
          'Магнитуда': 'M ' + magnitude.toFixed(1),
          'Повреждения': Math.round(avgDmg / buildings.length) + '%',
          'Сейсмоизоляция': hasIsolators ? 'Вкл.' : 'Выкл.'
        }
      });
      fpsAcc = 0; fpsCount = 0;
    }
  }

  controls.update();
  renderer.render(scene, camera);
  if (isSoftwareGl) afterDraw(tick);
  else frameId = requestAnimationFrame(tick);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.SANDBOX.reportReady();
tick();
</script>
</body>
</html>`;

export const SANDBOX_PRESETS: SandboxSimulation[] = [
  {
    id: 'preset_solar_system',
    title: 'Солнечная система',
    description:
      'Интерактивная 3D-модель с 8 планетами, кольцами Сатурна, Луной и поясом астероидов. Нажмите на любую планету, чтобы изучить её характеристики.',
    category: 'space',
    engine: 'threejs',
    code: SOLAR_SYSTEM_CODE,
    params: [
      { id: 'orbitSpeed', label: 'Скорость орбит', type: 'range', min: 0.1, max: 3, step: 0.1, value: 1, unit: '×' },
      { id: 'planetScale', label: 'Масштаб планет', type: 'range', min: 0.6, max: 1.8, step: 0.1, value: 1, unit: '×' },
      { id: 'sunGlow', label: 'Свечение Солнца', type: 'range', min: 0.4, max: 1.8, step: 0.1, value: 1 },
      { id: 'showOrbits', label: 'Показывать орбиты', type: 'boolean', value: true },
      { id: 'showLabels', label: 'Названия планет', type: 'boolean', value: true },
      { id: 'showAsteroids', label: 'Пояс астероидов', type: 'boolean', value: true },
    ],
    actionLabel: 'Общий обзор',
    tips: [
      'Добавь комету с ярким хвостом, пролетающую мимо Солнца',
      'Ускорь орбиты в 2 раза и выдели Землю крупнее',
      'Объясни, почему Сатурн имеет кольца и как движутся планеты',
    ],
    version: 1,
    isPreset: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'preset_engine_4cyl',
    title: '4-цилиндровый двигатель',
    description:
      'Реалистичная кинематическая 3D-модель двигателя внутреннего сгорания в разрезе с коленвалом, поршнями, шатунами, клапанами и вспышками зажигания (порядок 1-3-4-2).',
    category: 'mechanics',
    engine: 'threejs',
    code: ENGINE_CODE,
    params: [
      { id: 'rpm', label: 'Обороты (RPM)', type: 'range', min: 150, max: 3200, step: 50, value: 650, unit: 'об/мин' },
      { id: 'cutaway', label: 'Прозрачность корпуса', type: 'range', min: 0, max: 0.85, step: 0.05, value: 0.25 },
      { id: 'explode', label: 'Разбор узлов', type: 'range', min: 0, max: 1, step: 0.05, value: 0 },
    ],
    actionLabel: 'Прокрутить на 90°',
    tips: [
      'Сделай двигатель V6 или добавь турбину рядом с блоком',
      'Объясни разницу между тактами сжатия и рабочего хода',
      'Увеличь прозрачность корпуса, чтобы лучше видеть клапаны',
    ],
    version: 1,
    isPreset: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'preset_city_3d',
    title: 'Интерактивный 3D-город',
    description:
      'Живой мегаполис со стеклянными небоскрёбами, парком и фонтаном, дорогами и потоком автомобилей. Управляйте временем суток, подсветкой и плотностью трафика.',
    category: 'city',
    engine: 'threejs',
    code: CITY_CODE,
    params: [
      { id: 'timeOfDay', label: 'Время суток', type: 'range', min: 0, max: 23.9, step: 0.2, value: 20.5, unit: 'ч' },
      { id: 'traffic', label: 'Плотность трафика', type: 'range', min: 0.2, max: 1.5, step: 0.1, value: 1, unit: '×' },
      { id: 'cityLights', label: 'Огни города и фары', type: 'boolean', value: true },
    ],
    actionLabel: 'Сменить ракурс',
    tips: [
      'Добавь летающие дроны и неоновые вывески в стиле киберпанк',
      'Включи падающий дождь и отражения на дорогах',
      'Сделай полдень и расскажи, как устроены кварталы города',
    ],
    version: 1,
    isPreset: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'preset_earthquake',
    title: 'Симуляция землетрясения',
    description:
      'Инженерная виброплатформа с 5 многоэтажными зданиями разной жёсткости, сейсмическими волнами и живым сейсмографом. Проверьте влияние сейсмоизоляции на устойчивость.',
    category: 'physics',
    engine: 'threejs',
    code: EARTHQUAKE_CODE,
    params: [
      { id: 'magnitude', label: 'Магнитуда (Рихтер)', type: 'range', min: 2.0, max: 8.8, step: 0.1, value: 6.2, unit: 'M' },
      { id: 'frequency', label: 'Частота волн', type: 'range', min: 0.5, max: 3.8, step: 0.1, value: 1.8, unit: 'Гц' },
      { id: 'baseIsolation', label: 'Сейсмоизоляция фундамента', type: 'boolean', value: true },
    ],
    actionLabel: 'Запустить толчок',
    tips: [
      'Выключи сейсмоизоляцию и объясни, почему высотное здание раскачивается сильнее',
      'Добавь мост между зданиями и покажи, как он реагирует на толчки',
      'Подними магнитуду до 8.0 и оцени повреждения',
    ],
    version: 1,
    isPreset: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
];
