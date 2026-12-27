export function buildDesktopCompanionScript(serverOrigin: string): string {
  const safeOrigin = (() => {
    try {
      const u = new URL(serverOrigin);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : 'https://YOUR-CODEX-AI-URL';
    } catch {
      return 'https://YOUR-CODEX-AI-URL';
    }
  })();

  return `#!/usr/bin/env node
/**
 * CODEX AGENT v2.0 — локальный агент-компаньон для компьютера разработчика.
 * Поддерживает реальное управление мышью (перемещение, клик, перетаскивание, прокрутка),
 * клавиатурой (включая кириллицу и горячие клавиши), окнами, файлами, снимками экрана
 * и командами терминала внутри выбранной папки --workspace.
 *
 * Первый запуск (всё включено):
 *   node codex-agent-desktop.mjs --server "${safeOrigin}" --pair XXXXX-XXXXX --name "Мой ПК" --workspace "." --all
 *
 * Повторный запуск (разрешения и токен подхватываются автоматически):
 *   node codex-agent-desktop.mjs
 *
 * Отдельные флаги разрешений:
 *   --all            включить все разрешения на этом ПК (экран, мышь/клавиатура, файлы, программы, браузер, проект, команды)
 *   --allow-screen   захват экрана в реальном времени (для ИИ-зрения)
 *   --allow-input    мышь и клавиатура (move, click, drag, scroll, type, hotkey)
 *   --allow-files    файлы и папки внутри --workspace
 *   --allow-apps     открытие и закрытие программ и http/https ссылок
 *   --allow-browser  браузерные действия и чтение публичных HTTPS-страниц
 *   --allow-project  диагностика и сборка проекта внутри --workspace
 *   --allow-shell    выполнение команд терминала внутри --workspace
 *   --revoke-all     сбросить сохранённые разрешения
 *
 * Требования: Node.js >= 20.
 * macOS: выдайте терминалу разрешения в
 *   Системные настройки -> Конфиденциальность и безопасность -> Универсальный доступ и Запись экрана.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const CONFIG_DIR = path.join(os.homedir(), '.codex-agent');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

let savedConfig = null;
if (fs.existsSync(CONFIG_FILE)) {
  try {
    savedConfig = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    savedConfig = null;
  }
}

const hasExplicitPermFlag = Boolean(
  args.all ||
  args['revoke-all'] ||
  args['allow-screen'] ||
  args['allow-files'] ||
  args['allow-apps'] ||
  args['allow-input'] ||
  args['allow-browser'] ||
  args['allow-project'] ||
  args['allow-shell']
);

const perms = args['revoke-all']
  ? {
      screenView: false,
      fileSystem: false,
      appsControl: false,
      mouseKeyboard: false,
      browserAutomation: false,
      projectRepair: false,
      shellAccess: false,
    }
  : hasExplicitPermFlag
    ? {
        screenView: Boolean(args.all || args['allow-screen']),
        fileSystem: Boolean(args.all || args['allow-files']),
        appsControl: Boolean(args.all || args['allow-apps']),
        mouseKeyboard: Boolean(args.all || args['allow-input']),
        browserAutomation: Boolean(args.all || args['allow-browser']),
        projectRepair: Boolean(args.all || args['allow-project']),
        shellAccess: Boolean(args.all || args['allow-shell']),
      }
    : savedConfig && savedConfig.perms
      ? {
          screenView: Boolean(savedConfig.perms.screenView),
          fileSystem: Boolean(savedConfig.perms.fileSystem),
          appsControl: Boolean(savedConfig.perms.appsControl),
          mouseKeyboard: Boolean(savedConfig.perms.mouseKeyboard),
          browserAutomation: Boolean(savedConfig.perms.browserAutomation),
          projectRepair: Boolean(savedConfig.perms.projectRepair),
          shellAccess: Boolean(savedConfig.perms.shellAccess),
        }
      : {
          screenView: false,
          fileSystem: false,
          appsControl: false,
          mouseKeyboard: false,
          browserAutomation: false,
          projectRepair: false,
          shellAccess: false,
        };

const grantedList = Object.entries(perms)
  .filter(([, v]) => v)
  .map(([k]) => k);

function getPlatform() {
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'win32') return 'windows';
  return 'linux';
}

const rawWorkspace = String(args.workspace || (savedConfig && savedConfig.workspace) || process.cwd());
const WORKSPACE_ROOT = fs.realpathSync(path.resolve(rawWorkspace));

function saveConfigFile(obj) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(obj, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function resolveSafeWorkspacePath(relOrAbs) {
  if (typeof relOrAbs !== 'string' || !relOrAbs.trim() || relOrAbs.includes('\\0')) {
    throw new Error('Некорректный путь к файлу.');
  }
  const candidate = path.resolve(WORKSPACE_ROOT, relOrAbs);
  if (candidate !== WORKSPACE_ROOT && !candidate.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Доступ запрещён: путь выходит за пределы --workspace.');
  }
  if (fs.existsSync(candidate)) {
    const real = fs.realpathSync(candidate);
    if (real !== WORKSPACE_ROOT && !real.startsWith(WORKSPACE_ROOT + path.sep)) {
      throw new Error('Доступ запрещён: символьная ссылка ведёт за пределы --workspace.');
    }
    return real;
  }
  return candidate;
}

async function apiJson(serverUrl, endpoint, body, deviceToken) {
  const headers = { 'Content-Type': 'application/json' };
  if (deviceToken) headers['X-Codex-Device-Token'] = deviceToken;
  const resp = await fetch(\`\${serverUrl.replace(/\\/$/, '')}\${endpoint}\`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || \`HTTP \${resp.status}\`);
  }
  return data;
}

let cachedScreenSize = { width: 1920, height: 1080, originX: 0, originY: 0, checkedAt: 0 };

async function getLogicalScreenSize(force = false) {
  if (!force && Date.now() - cachedScreenSize.checkedAt < 120000) {
    return cachedScreenSize;
  }
  const platform = getPlatform();
  try {
    if (platform === 'macos') {
      const jxa = 'ObjC.import("AppKit"); const f = $.NSScreen.mainScreen.frame; JSON.stringify({ w: Math.round(f.size.width), h: Math.round(f.size.height) });';
      const { stdout } = await execFileAsync('osascript', ['-l', 'JavaScript', '-e', jxa], { timeout: 4000 });
      const parsed = JSON.parse(stdout.trim());
      if (parsed.w > 100 && parsed.h > 100) {
        cachedScreenSize = { width: parsed.w, height: parsed.h, originX: 0, originY: 0, checkedAt: Date.now() };
      }
    } else if (platform === 'windows') {
      const ps = 'Add-Type -AssemblyName System.Windows.Forms; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; Write-Output "$($b.Width),$($b.Height),$($b.Left),$($b.Top)"';
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 5000 });
      const [w, h, ox, oy] = stdout.trim().split(',').map(Number);
      if (w > 100 && h > 100) {
        cachedScreenSize = { width: w, height: h, originX: ox || 0, originY: oy || 0, checkedAt: Date.now() };
      }
    } else {
      const { stdout } = await execFileAsync('xdotool', ['getdisplaygeometry'], { timeout: 4000 });
      const [w, h] = stdout.trim().split(/\\s+/).map(Number);
      if (w > 100 && h > 100) {
        cachedScreenSize = { width: w, height: h, originX: 0, originY: 0, checkedAt: Date.now() };
      }
    }
  } catch {
    // keep cached size
  }
  return cachedScreenSize;
}

async function resolveCoords(p, xKey = 'x', yKey = 'y', nxKey = 'normX', nyKey = 'normY') {
  const screen = await getLogicalScreenSize();
  const nx = p[nxKey];
  const ny = p[nyKey];
  if (nx !== undefined && ny !== undefined && Number.isFinite(Number(nx)) && Number.isFinite(Number(ny))) {
    const cx = Math.max(0, Math.min(1000, Number(nx)));
    const cy = Math.max(0, Math.min(1000, Number(ny)));
    return {
      x: Math.round(screen.originX + (cx / 1000) * screen.width),
      y: Math.round(screen.originY + (cy / 1000) * screen.height),
      screen,
    };
  }
  return {
    x: normalizeCoord(p[xKey], xKey),
    y: normalizeCoord(p[yKey], yKey),
    screen,
  };
}

async function captureScreenJpegBase64() {
  const platform = getPlatform();
  const screen = await getLogicalScreenSize();
  const tmpFile = path.join(os.tmpdir(), \`codex-agent-shot-\${process.pid}-\${Date.now()}.jpg\`);
  try {
    if (platform === 'macos') {
      await execFileAsync('screencapture', ['-x', '-t', 'jpg', tmpFile], { timeout: 6000 });
      // Always downscale Retina/4K frames to 1024px JPEG q52 (~60-110KB) for fast upload & Vision inference
      await execFileAsync('sips', ['-Z', '1024', '-s', 'formatOptions', '52', tmpFile], { timeout: 5000 }).catch(() => {});
    } else if (platform === 'windows') {
      const psScript = \`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size); $tw=[Math]::Min(1024,$b.Width); $th=[int]($b.Height*($tw/$b.Width)); $out=New-Object System.Drawing.Bitmap($tw,$th); $g2=[System.Drawing.Graphics]::FromImage($out); $g2.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::Bilinear; $g2.DrawImage($bmp,0,0,$tw,$th); $enc=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }; $ep=New-Object System.Drawing.Imaging.EncoderParameters(1); $ep.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 52L); $out.Save('\${tmpFile.replace(/'/g, "''")}',$enc,$ep); $g2.Dispose(); $out.Dispose(); $g.Dispose(); $bmp.Dispose();\`;
      await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], { timeout: 9000 });
    } else {
      try {
        await execFileAsync('scrot', ['-q', '52', tmpFile], { timeout: 6000 });
      } catch {
        await execFileAsync('import', ['-window', 'root', '-resize', '1024x>', '-quality', '52', tmpFile], { timeout: 6000 });
      }
    }
    const buf = fs.readFileSync(tmpFile);
    if (buf.length > 1_450_000) {
      return null;
    }
    return { mimeType: 'image/jpeg', dataBase64: buf.toString('base64'), width: screen.width, height: screen.height };
  } finally {
    try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
  }
}

async function openSafeUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Разрешены только http/https ссылки.');
  }
  const platform = getPlatform();
  if (platform === 'macos') await execFileAsync('open', [parsed.toString()]);
  else if (platform === 'windows') await execFileAsync('cmd.exe', ['/c', 'start', '', parsed.toString()]);
  else await execFileAsync('xdg-open', [parsed.toString()]);
}

const KEY_ALIAS_MAC = {
  cmd: 'command down', command: 'command down', meta: 'command down', super: 'command down',
  ctrl: 'control down', control: 'control down',
  alt: 'option down', option: 'option down',
  shift: 'shift down',
};
const KEY_CODE_MAC = {
  enter: 36, return: 36, tab: 48, space: 49, backspace: 51, delete: 117, escape: 53, esc: 53,
  left: 123, right: 124, down: 125, up: 126,
  home: 115, end: 119, pageup: 116, pagedown: 121,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
};
const KEY_ALIAS_XDO = {
  cmd: 'super', command: 'super', meta: 'super', super: 'super',
  ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', shift: 'shift',
  enter: 'Return', return: 'Return', tab: 'Tab', space: 'space',
  backspace: 'BackSpace', delete: 'Delete', escape: 'Escape', esc: 'Escape',
  left: 'Left', right: 'Right', down: 'Down', up: 'Up',
  home: 'Home', end: 'End', pageup: 'Prior', pagedown: 'Next',
};
const KEY_ALIAS_WIN = {
  cmd: '^', command: '^', meta: '^', super: '^',
  ctrl: '^', control: '^', alt: '%', option: '%', shift: '+',
  enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', space: ' ',
  backspace: '{BACKSPACE}', delete: '{DELETE}', escape: '{ESC}', esc: '{ESC}',
  left: '{LEFT}', right: '{RIGHT}', down: '{DOWN}', up: '{UP}',
  home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
};

function escapeWinSendKeys(raw) {
  return String(raw).replace(/([+^%~(){}\\[\\]])/g, '{$1}');
}

function normalizeSafeAppName(raw) {
  const name = String(raw || '').trim();
  if (!name || name.length > 80 || !/^[a-zA-Z0-9._\\-\\s\\u0400-\\u04FF]+$/.test(name)) {
    throw new Error('Недопустимое имя приложения.');
  }
  return name;
}

function normalizeCoord(val, label) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < -4000 || n > 12000) {
    throw new Error(\`Некорректная координата \${label} (нужно число от -4000 до 12000).\`);
  }
  return Math.round(n);
}

function isPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\\[|\\]$/g, '').replace(/\\.+$/, '');
  if (!h) return true;
  if (
    h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') ||
    h.endsWith('.internal') || h === 'metadata.google.internal' || h === 'metadata'
  ) {
    return true;
  }
  if (/^(?:0x[0-9a-f]+|\\d+)$/i.test(h)) return true;
  const parts = h.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(?:0x[0-9a-f]+|\\d+)$/i.test(p))) {
    if (parts.length !== 4 || parts.some((p) => /^0x/i.test(p) || (p.length > 1 && p.startsWith('0')))) {
      return true;
    }
    const [a, b] = parts.map(Number);
    if (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    ) return true;
  }
  if (h.includes(':')) {
    if (
      h === '::1' || h === '::' || h.startsWith('fe8') || h.startsWith('fe9') ||
      h.startsWith('fea') || h.startsWith('feb') || h.startsWith('fc') ||
      h.startsWith('fd') || h.startsWith('ff') || h.includes('::ffff:') ||
      h.startsWith('64:ff9b:')
    ) return true;
  }
  return false;
}

async function assertPublicHttpsUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    (parsed.port && parsed.port !== '443') ||
    isPrivateHost(parsed.hostname)
  ) {
    throw new Error('Разрешены только публичные HTTPS-страницы.');
  }
  const h = parsed.hostname.toLowerCase().replace(/^\\[|\\]$/g, '');
  if (!/^\\d{1,3}(?:\\.\\d{1,3}){3}$/.test(h) && !h.includes(':')) {
    const records = await dns.promises.lookup(h, { all: true, verbatim: true });
    if (!Array.isArray(records) || records.length === 0 || records.some((r) => isPrivateHost(r.address))) {
      throw new Error('Домен указывает на закрытый или локальный адрес.');
    }
  }
  return parsed;
}

async function runMacJxa(script) {
  await execFileAsync('osascript', ['-l', 'JavaScript', '-e', script], { timeout: 8000 });
}

async function performMouseMove(x, y) {
  const platform = getPlatform();
  if (platform === 'macos') {
    const jxa = [
      'ObjC.import("CoreGraphics");',
      \`const pt = $.CGPointMake(\${x}, \${y});\`,
      '$.CGWarpMouseCursorPosition(pt);',
      'const ev = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft);',
      '$.CGEventPost($.kCGHIDEventTap, ev);',
    ].join(' ');
    try {
      await runMacJxa(jxa);
    } catch {
      await execFileAsync('cliclick', [\`m:\${x},\${y}\`], { timeout: 5000 });
    }
  } else if (platform === 'windows') {
    const ps = [
      'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class M { [DllImport(\\"user32.dll\\")] public static extern bool SetCursorPos(int x, int y); }"',
      \`[M]::SetCursorPos(\${x}, \${y}) | Out-Null\`,
    ].join('; ');
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 8000 });
  } else {
    try {
      await execFileAsync('xdotool', ['mousemove', '--sync', String(x), String(y)], { timeout: 5000 });
    } catch {
      await execFileAsync('ydotool', ['mousemove', '--absolute', '-x', String(x), '-y', String(y)], { timeout: 5000 });
    }
  }
}

async function performMouseClick(x, y, button, doubleClick) {
  const platform = getPlatform();
  const btn = button === 'right' ? 'right' : button === 'middle' ? 'middle' : 'left';
  if (platform === 'macos') {
    const downEnum = btn === 'right' ? 'kCGEventRightMouseDown' : btn === 'middle' ? 'kCGEventOtherMouseDown' : 'kCGEventLeftMouseDown';
    const upEnum = btn === 'right' ? 'kCGEventRightMouseUp' : btn === 'middle' ? 'kCGEventOtherMouseUp' : 'kCGEventLeftMouseUp';
    const btnEnum = btn === 'right' ? 'kCGMouseButtonRight' : btn === 'middle' ? 'kCGMouseButtonCenter' : 'kCGMouseButtonLeft';
    const reps = doubleClick ? 2 : 1;
    const jxa = [
      'ObjC.import("CoreGraphics");',
      'ObjC.import("unistd");',
      \`const pt = $.CGPointMake(\${x}, \${y});\`,
      'const mv = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft);',
      '$.CGEventPost($.kCGHIDEventTap, mv);',
      '$.usleep(8000);',
      \`for (let i = 1; i <= \${reps}; i++) {\`,
      \`  const d = $.CGEventCreateMouseEvent(null, $.\${downEnum}, pt, $.\${btnEnum});\`,
      \`  const u = $.CGEventCreateMouseEvent(null, $.\${upEnum}, pt, $.\${btnEnum});\`,
      '  $.CGEventSetIntegerValueField(d, $.kCGMouseEventClickState, i);',
      '  $.CGEventSetIntegerValueField(u, $.kCGMouseEventClickState, i);',
      '  $.CGEventPost($.kCGHIDEventTap, d);',
      '  $.usleep(12000);',
      '  $.CGEventPost($.kCGHIDEventTap, u);',
      '  $.usleep(15000);',
      '}',
    ].join(' ');
    try {
      await runMacJxa(jxa);
    } catch {
      const py = [
        'import Quartz, time',
        \`p = (\${x}, \${y})\`,
        'Quartz.CGWarpMouseCursorPosition(p)',
        \`down_t = Quartz.kCGEventRightMouseDown if "\${btn}"=="right" else Quartz.kCGEventLeftMouseDown\`,
        \`up_t = Quartz.kCGEventRightMouseUp if "\${btn}"=="right" else Quartz.kCGEventLeftMouseUp\`,
        \`btn_id = Quartz.kCGMouseButtonRight if "\${btn}"=="right" else Quartz.kCGMouseButtonLeft\`,
        \`for _ in range(\${reps}):\`,
        '  d = Quartz.CGEventCreateMouseEvent(None, down_t, p, btn_id)',
        '  u = Quartz.CGEventCreateMouseEvent(None, up_t, p, btn_id)',
        '  Quartz.CGEventPost(Quartz.kCGHIDEventTap, d)',
        '  Quartz.CGEventPost(Quartz.kCGHIDEventTap, u)',
        '  time.sleep(0.05)',
      ].join('\\n');
      try {
        await execFileAsync('python3', ['-c', py], { timeout: 6000 });
      } catch {
        await execFileAsync('cliclick', [btn === 'right' ? \`rc:\${x},\${y}\` : doubleClick ? \`dc:\${x},\${y}\` : \`c:\${x},\${y}\`], { timeout: 6000 });
      }
    }
  } else if (platform === 'windows') {
    const downFlag = btn === 'right' ? '0x0008' : btn === 'middle' ? '0x0020' : '0x0002';
    const upFlag = btn === 'right' ? '0x0010' : btn === 'middle' ? '0x0040' : '0x0004';
    const reps = doubleClick ? 2 : 1;
    const ps = [
      'Add-Type -TypeDefinition @"',
      'using System; using System.Runtime.InteropServices;',
      'public class M {',
      '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);',
      '  [DllImport("user32.dll")] public static extern void mouse_event(int f, int dx, int dy, int d, int e);',
      '}',
      '"@',
      \`[M]::SetCursorPos(\${x}, \${y}) | Out-Null\`,
      'Start-Sleep -Milliseconds 10',
      \`for ($i=0; $i -lt \${reps}; $i++) { [M]::mouse_event(\${downFlag}, 0, 0, 0, 0); Start-Sleep -Milliseconds 15; [M]::mouse_event(\${upFlag}, 0, 0, 0, 0); Start-Sleep -Milliseconds 20 }\`,
    ].join('\\n');
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 8000 });
  } else {
    const xBtn = btn === 'right' ? '3' : btn === 'middle' ? '2' : '1';
    try {
      await execFileAsync('xdotool', ['mousemove', '--sync', String(x), String(y)], { timeout: 5000 });
      await execFileAsync('xdotool', ['click', '--repeat', doubleClick ? '2' : '1', xBtn], { timeout: 5000 });
    } catch {
      await execFileAsync('ydotool', ['mousemove', '--absolute', '-x', String(x), '-y', String(y)], { timeout: 5000 });
      await execFileAsync('ydotool', ['click', btn === 'right' ? '0xC1' : '0xC0'], { timeout: 5000 });
    }
  }
}

async function performMouseDrag(x1, y1, x2, y2) {
  const platform = getPlatform();
  if (platform === 'macos') {
    const jxa = [
      'ObjC.import("CoreGraphics");',
      'ObjC.import("unistd");',
      \`const start = $.CGPointMake(\${x1}, \${y1});\`,
      \`const end = $.CGPointMake(\${x2}, \${y2});\`,
      '$.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, start, $.kCGMouseButtonLeft));',
      '$.usleep(15000);',
      'for (let i = 1; i <= 8; i++) {',
      '  const px = start.x + (end.x - start.x) * (i / 8);',
      '  const py = start.y + (end.y - start.y) * (i / 8);',
      '  $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, $.CGPointMake(px, py), $.kCGMouseButtonLeft));',
      '  $.usleep(8000);',
      '}',
      '$.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, end, $.kCGMouseButtonLeft));',
    ].join(' ');
    await runMacJxa(jxa);
  } else if (platform === 'windows') {
    const ps = [
      'Add-Type -TypeDefinition @"',
      'using System; using System.Runtime.InteropServices;',
      'public class M {',
      '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);',
      '  [DllImport("user32.dll")] public static extern void mouse_event(int f, int dx, int dy, int d, int e);',
      '}',
      '"@',
      \`[M]::SetCursorPos(\${x1}, \${y1}) | Out-Null\`,
      'Start-Sleep -Milliseconds 15',
      '[M]::mouse_event(0x0002, 0, 0, 0, 0)',
      'for ($i=1; $i -le 8; $i++) {',
      \`  $px=[int](\${x1} + (\${x2}-\${x1})*$i/8); $py=[int](\${y1} + (\${y2}-\${y1})*$i/8)\`,
      '  [M]::SetCursorPos($px, $py) | Out-Null; Start-Sleep -Milliseconds 8',
      '}',
      '[M]::mouse_event(0x0004, 0, 0, 0, 0)',
    ].join('\\n');
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 10000 });
  } else {
    await execFileAsync('xdotool', ['mousemove', '--sync', String(x1), String(y1), 'mousedown', '1', 'mousemove', '--sync', String(x2), String(y2), 'mouseup', '1'], { timeout: 8000 });
  }
}

async function performMouseScroll(deltaY, deltaX) {
  const dy = Math.max(-20, Math.min(20, Math.round(Number(deltaY) || 0)));
  const dx = Math.max(-20, Math.min(20, Math.round(Number(deltaX) || 0)));
  const platform = getPlatform();
  if (platform === 'macos') {
    const jxa = [
      'ObjC.import("CoreGraphics");',
      \`const ev = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, \${dy}, \${dx});\`,
      '$.CGEventPost($.kCGHIDEventTap, ev);',
    ].join(' ');
    await runMacJxa(jxa);
  } else if (platform === 'windows') {
    const wheelAmount = dy * 120;
    const ps = [
      'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class M { [DllImport(\\"user32.dll\\")] public static extern void mouse_event(int f, int dx, int dy, int d, int e); }"',
      \`[M]::mouse_event(0x0800, 0, 0, \${wheelAmount}, 0)\`,
    ].join('; ');
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 6000 });
  } else {
    const btn = dy < 0 ? '5' : '4';
    const reps = Math.max(1, Math.min(10, Math.abs(dy) || 3));
    await execFileAsync('xdotool', ['click', '--repeat', String(reps), btn], { timeout: 5000 });
  }
}

async function performTypeText(rawText) {
  const text = String(rawText || '').slice(0, 1500);
  if (!text) throw new Error('Пустой текст для ввода.');
  const platform = getPlatform();
  const hasNonAsciiOrMultiline = /[^\\x20-\\x7E]/.test(text);

  if (platform === 'macos') {
    if (hasNonAsciiOrMultiline || text.length > 20) {
      // Instant paste via pbcopy + Cmd+V (much faster than keystroke for Cyrillic & long text)
      await new Promise((resolve, reject) => {
        const pb = spawn('pbcopy');
        pb.on('error', reject);
        pb.on('close', (code) => (code === 0 ? resolve() : reject(new Error('pbcopy failed'))));
        pb.stdin.write(text, 'utf8');
        pb.stdin.end();
      });
      await execFileAsync('osascript', ['-e', 'tell application "System Events" to keystroke "v" using {command down}'], { timeout: 5000 });
    } else {
      const escaped = text.replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
      await execFileAsync('osascript', ['-e', \`tell application "System Events" to keystroke "\${escaped}"\`], { timeout: 5000 });
    }
  } else if (platform === 'linux') {
    await execFileAsync('xdotool', ['type', '--clearmodifiers', '--delay', '0', '--', text], { timeout: 8000 });
  } else {
    if (hasNonAsciiOrMultiline || text.length > 25) {
      const b64 = Buffer.from(text, 'utf8').toString('base64');
      const ps = \`$t=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('\${b64}')); Set-Clipboard -Value $t; Start-Sleep -Milliseconds 15; Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^v')\`;
      await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 7000 });
    } else {
      const safeText = escapeWinSendKeys(text).replace(/'/g, "''");
      const ps = \`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('\${safeText}')\`;
      await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 6000 });
    }
  }
}

async function performHotkey(rawKeys) {
  const tokens = (Array.isArray(rawKeys) ? rawKeys : String(rawKeys || '').split(/[+\\s]+/))
    .map((k) => String(k).trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 5);
  if (tokens.length === 0) throw new Error('Не указана комбинация клавиш.');
  const platform = getPlatform();
  if (platform === 'macos') {
    const mainKey = tokens[tokens.length - 1];
    const mods = tokens.slice(0, -1).map((m) => KEY_ALIAS_MAC[m]).filter(Boolean);
    const modClause = mods.length ? \` using {\${mods.join(', ')}}\` : '';
    if (KEY_CODE_MAC[mainKey] !== undefined) {
      await execFileAsync('osascript', ['-e', \`tell application "System Events" to key code \${KEY_CODE_MAC[mainKey]}\${modClause}\`], { timeout: 5000 });
    } else if (/^[a-z0-9]$/.test(mainKey)) {
      await execFileAsync('osascript', ['-e', \`tell application "System Events" to keystroke "\${mainKey}"\${modClause}\`], { timeout: 5000 });
    } else {
      throw new Error(\`Неподдерживаемая клавиша: \${mainKey}\`);
    }
  } else if (platform === 'windows') {
    let seq = '';
    for (const k of tokens.slice(0, -1)) {
      if (KEY_ALIAS_WIN[k] && k !== 'space') seq += KEY_ALIAS_WIN[k];
    }
    const last = tokens[tokens.length - 1];
    if (KEY_ALIAS_WIN[last]) seq += KEY_ALIAS_WIN[last];
    else if (/^[a-z0-9]$/.test(last)) seq += last;
    else throw new Error(\`Неподдерживаемая клавиша: \${last}\`);
    const ps = \`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('\${seq.replace(/'/g, "''")}')\`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 5000 });
  } else {
    const mapped = tokens.map((k) => {
      if (KEY_ALIAS_XDO[k]) return KEY_ALIAS_XDO[k];
      if (/^[a-z0-9]$/.test(k)) return k;
      throw new Error(\`Неподдерживаемая клавиша: \${k}\`);
    });
    await execFileAsync('xdotool', ['key', '--clearmodifiers', mapped.join('+')], { timeout: 5000 });
  }
}

async function runShellCommand(commandText) {
  const cmd = String(commandText || '').trim();
  if (!cmd) throw new Error('Пустая команда.');
  const platform = getPlatform();
  const opts = { cwd: WORKSPACE_ROOT, timeout: 60_000, maxBuffer: 2 * 1024 * 1024 };
  let res;
  if (platform === 'windows') {
    res = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', cmd], opts);
  } else {
    res = await execFileAsync('/bin/sh', ['-lc', cmd], opts);
  }
  const combined = ((res.stdout || '') + '\\n' + (res.stderr || '')).trim();
  return combined.slice(0, 1200) || 'Команда выполнена (вывод пуст).';
}

async function maybeCaptureFrame(skipFrame, delayMs = 150) {
  if (!perms.screenView || skipFrame) return null;
  if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  return captureScreenJpegBase64().catch(() => null);
}

async function executeCommand(cmd) {
  const p = cmd.params || {};
  const skipFrame = p._skipFrame === true;
  const platform = getPlatform();

  switch (cmd.actionType) {
    case 'desktop_screenshot': {
      if (!perms.screenView) throw new Error('Не выдано разрешение --allow-screen (перезапустите помощник с --all).');
      const shot = await captureScreenJpegBase64();
      if (!shot) throw new Error('Не удалось захватить экран (проверьте разрешение «Запись экрана» в ОС).');
      return { ok: true, summary: \`Снимок экрана отправлен (\${shot.width}×\${shot.height}).\`, frame: shot };
    }

    case 'browser_open':
    case 'browser_navigate': {
      if (!perms.appsControl && !perms.browserAutomation) {
        throw new Error('Не выдано разрешение --allow-apps или --allow-browser.');
      }
      const targetUrl = String(p.url || '');
      await openSafeUrl(targetUrl);
      const shot = await maybeCaptureFrame(skipFrame, 280);
      return { ok: true, summary: \`Открыта ссылка: \${targetUrl}\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'browser_extract': {
      let parsed = await assertPublicHttpsUrl(String(p.url || '').trim());
      let resp = null;
      for (let hop = 0; hop <= 3; hop++) {
        resp = await fetch(parsed.toString(), {
          headers: { 'User-Agent': 'CodexAgentDesktop/2.0' },
          signal: AbortSignal.timeout(8000),
          redirect: 'manual',
        });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          await resp.body?.cancel().catch(() => {});
          if (!loc || hop === 3) throw new Error('Слишком много перенаправлений.');
          parsed = await assertPublicHttpsUrl(new URL(loc, parsed).toString());
          continue;
        }
        break;
      }
      if (!resp || !resp.ok) throw new Error(\`Сайт ответил кодом HTTP \${resp ? resp.status : 0}.\`);
      const html = (await resp.text()).slice(0, 400000);
      const title = (html.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i)?.[1] || parsed.hostname)
        .replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 140);
      const text = html.replace(/<script[\\s\\S]*?<\\/script>/gi, ' ')
        .replace(/<style[\\s\\S]*?<\\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 500);
      return { ok: true, summary: \`\${title}: \${text}\` };
    }

    case 'desktop_open_app': {
      if (!perms.appsControl) throw new Error('Не выдано разрешение --allow-apps.');
      const appName = normalizeSafeAppName(p.app || p.name);
      if (platform === 'macos') await execFileAsync('open', ['-a', appName]);
      else if (platform === 'windows') await execFileAsync('cmd.exe', ['/c', 'start', '', appName]);
      else await execFileAsync(appName, []);
      const shot = await maybeCaptureFrame();
      return { ok: true, summary: \`Приложение запущено: \${appName}\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'desktop_close_app': {
      if (!perms.appsControl) throw new Error('Не выдано разрешение --allow-apps.');
      const appName = normalizeSafeAppName(p.app || p.name);
      if (platform === 'macos') {
        const esc = appName.replace(/"/g, '\\\\"');
        await execFileAsync('osascript', ['-e', \`tell application "\${esc}" to quit\`], { timeout: 6000 });
      } else if (platform === 'windows') {
        const exe = appName.replace(/\\.exe$/i, '');
        await execFileAsync('powershell.exe', ['-NoProfile', '-Command', \`Stop-Process -Name '\${exe.replace(/'/g, "''")}' -ErrorAction Stop\`], { timeout: 6000 });
      } else {
        await execFileAsync('pkill', ['-x', appName], { timeout: 6000 });
      }
      const shot = await maybeCaptureFrame(skipFrame, 280);
      return { ok: true, summary: \`Приложение закрыто: \${appName}\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'desktop_move': {
      if (!perms.mouseKeyboard) throw new Error('Не выдано разрешение --allow-input (перезапустите помощник с --all).');
      const { x, y } = await resolveCoords(p, 'x', 'y', 'normX', 'normY');
      await performMouseMove(x, y);
      const shot = await maybeCaptureFrame(skipFrame, 120);
      return { ok: true, summary: \`Курсор перемещён в (\${x}, \${y}).\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'desktop_click':
    case 'browser_click': {
      if (!perms.mouseKeyboard) throw new Error('Не выдано разрешение --allow-input (перезапустите помощник с --all).');
      const { x, y } = await resolveCoords(p, 'x', 'y', 'normX', 'normY');
      const btn = p.button === 'right' ? 'right' : p.button === 'middle' ? 'middle' : 'left';
      const dbl = p.double === true || p.clicks === 2;
      await performMouseClick(x, y, btn, dbl);
      const shot = await maybeCaptureFrame(skipFrame, 150);
      return { ok: true, summary: \`Выполнен \${dbl ? 'двойной ' : ''}клик (\${btn}) в (\${x}, \${y}).\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'desktop_drag': {
      if (!perms.mouseKeyboard) throw new Error('Не выдано разрешение --allow-input.');
      const start = await resolveCoords(p, 'fromX', 'fromY', 'normFromX', 'normFromY');
      const end = await resolveCoords(p, 'toX', 'toY', 'normToX', 'normToY');
      await performMouseDrag(start.x, start.y, end.x, end.y);
      const shot = await maybeCaptureFrame(skipFrame, 150);
      return { ok: true, summary: \`Перетаскивание из (\${start.x}, \${start.y}) в (\${end.x}, \${end.y}).\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'desktop_scroll': {
      if (!perms.mouseKeyboard) throw new Error('Не выдано разрешение --allow-input.');
      const dir = String(p.direction || '').toLowerCase();
      const amount = Math.max(1, Math.min(20, Math.round(Number(p.amount || 5))));
      const dy = p.deltaY !== undefined ? Number(p.deltaY) : dir === 'down' ? -amount : dir === 'up' ? amount : -5;
      const dx = p.deltaX !== undefined ? Number(p.deltaX) : dir === 'right' ? -amount : dir === 'left' ? amount : 0;
      await performMouseScroll(dy, dx);
      const shot = await maybeCaptureFrame(skipFrame, 150);
      return { ok: true, summary: \`Прокрутка (dx=\${dx}, dy=\${dy}).\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'desktop_hotkey': {
      if (!perms.mouseKeyboard) throw new Error('Не выдано разрешение --allow-input.');
      await performHotkey(p.keys || p.hotkey || p.combination);
      const shot = await maybeCaptureFrame(skipFrame, 150);
      return { ok: true, summary: \`Нажата комбинация клавиш: \${Array.isArray(p.keys) ? p.keys.join('+') : String(p.keys || p.hotkey || p.combination)}\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'desktop_type':
    case 'browser_type': {
      if (!perms.mouseKeyboard) throw new Error('Не выдано разрешение --allow-input.');
      const text = String(p.text || '').slice(0, 1500);
      await performTypeText(text);
      if (p.pressEnter === true) {
        await new Promise((r) => setTimeout(r, 30));
        await performHotkey('enter');
      }
      const shot = await maybeCaptureFrame(skipFrame, p.pressEnter ? 220 : 100);
      return { ok: true, summary: \`Введён текст (\${text.length} симв.)\${p.pressEnter ? ' + Enter' : ''}.\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'wait': {
      const ms = Math.max(100, Math.min(15000, Math.round(Number(p.ms || 600))));
      await new Promise((r) => setTimeout(r, ms));
      const shot = await maybeCaptureFrame(skipFrame, 0);
      return { ok: true, summary: \`Пауза \${ms} мс.\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'fs_mkdir': {
      if (!perms.fileSystem) throw new Error('Не выдано разрешение --allow-files.');
      const target = resolveSafeWorkspacePath(String(p.path || p.folder || ''));
      fs.mkdirSync(target, { recursive: true });
      return { ok: true, summary: \`Папка создана: \${path.relative(WORKSPACE_ROOT, target) || '.'}\` };
    }

    case 'fs_list': {
      if (!perms.fileSystem) throw new Error('Не выдано разрешение --allow-files.');
      const target = resolveSafeWorkspacePath(String(p.path || '.'));
      const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 80).map((e) =>
        e.isDirectory() ? \`[dir] \${e.name}\` : e.name,
      );
      return { ok: true, summary: \`Файлы (\${entries.length}): \${entries.join(', ')}\` };
    }

    case 'fs_read': {
      if (!perms.fileSystem) throw new Error('Не выдано разрешение --allow-files.');
      const target = resolveSafeWorkspacePath(String(p.path || ''));
      const content = fs.readFileSync(target, 'utf8').slice(0, 2000);
      return { ok: true, summary: content || '(файл пуст)' };
    }

    case 'fs_write':
    case 'project_fix': {
      if (!perms.fileSystem && !perms.projectRepair) throw new Error('Не выдано разрешение --allow-files.');
      const target = resolveSafeWorkspacePath(String(p.path || ''));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, String(p.content || ''), 'utf8');
      return { ok: true, summary: \`Файл сохранён: \${path.relative(WORKSPACE_ROOT, target)}\` };
    }

    case 'fs_move': {
      if (!perms.fileSystem) throw new Error('Не выдано разрешение --allow-files.');
      const fromPath = resolveSafeWorkspacePath(String(p.from || p.source || ''));
      const toPath = resolveSafeWorkspacePath(String(p.to || p.destination || ''));
      fs.mkdirSync(path.dirname(toPath), { recursive: true });
      fs.renameSync(fromPath, toPath);
      return { ok: true, summary: \`Перемещено в \${path.relative(WORKSPACE_ROOT, toPath)}\` };
    }

    case 'fs_delete': {
      if (!perms.fileSystem) throw new Error('Не выдано разрешение --allow-files.');
      const target = resolveSafeWorkspacePath(String(p.path || ''));
      if (target === WORKSPACE_ROOT) throw new Error('Нельзя удалить корневую папку --workspace.');
      fs.rmSync(target, { recursive: true, force: false });
      return { ok: true, summary: \`Удалено: \${path.relative(WORKSPACE_ROOT, target)}\` };
    }

    case 'desktop_shell': {
      if (!perms.shellAccess) throw new Error('Не выдано разрешение --allow-shell (перезапустите помощник с --all).');
      const output = await runShellCommand(p.command || p.cmd);
      return { ok: true, summary: output };
    }

    case 'project_diagnose': {
      if (!perms.projectRepair) throw new Error('Не выдано разрешение --allow-project.');
      const { stdout, stderr } = await execFileAsync(
        process.platform === 'win32' ? 'npx.cmd' : 'npx',
        ['tsc', '--noEmit'],
        { cwd: WORKSPACE_ROOT, timeout: 60000 },
      ).catch((e) => ({ stdout: e.stdout || '', stderr: e.stderr || e.message }));
      const output = (stdout + '\\n' + stderr).trim().slice(0, 1000);
      return { ok: true, summary: output || 'Ошибок TypeScript не найдено.' };
    }

    case 'manual_handoff':
      return { ok: false, error: 'Требуется ручное действие разработчика (например, вход, 2FA или CAPTCHA).' };

    default:
      return {
        ok: false,
        error: \`Действие "\${cmd.actionType}" не поддерживается текущей версией локального агента.\`,
      };
  }
}

async function runStartupDiagnostics() {
  const platform = getPlatform();
  const screen = await getLogicalScreenSize(true);
  console.log(\`[CODEX AGENT] Платформа: \${platform} · Логический экран: \${screen.width}×\${screen.height}\`);
  if (perms.mouseKeyboard && platform === 'macos') {
    try {
      await runMacJxa('ObjC.import("ApplicationServices"); if (!$.AXIsProcessTrusted()) throw new Error("NO_AX");');
      console.log('[CODEX AGENT] Доступ к мыши и клавиатуре (Accessibility): OK');
    } catch {
      console.warn('[CODEX AGENT] ВНИМАНИЕ: macOS не выдала разрешение «Универсальный доступ» этому терминалу! Откройте Системные настройки -> Конфиденциальность и безопасность -> Универсальный доступ и включите ваш Терминал / VS Code.');
    }
  }
  if (perms.screenView) {
    try {
      const testShot = await captureScreenJpegBase64();
      console.log(testShot ? '[CODEX AGENT] Захват экрана: OK' : '[CODEX AGENT] ВНИМАНИЕ: не удалось сжать снимок экрана.');
    } catch (e) {
      console.warn('[CODEX AGENT] ВНИМАНИЕ: захват экрана не работает:', e instanceof Error ? e.message : e);
      if (platform === 'macos') {
        console.warn('  -> Разрешите «Запись экрана» в Системных настройках для вашего Терминала.');
      }
    }
  }
}

async function main() {
  let serverUrl = String(args.server || (savedConfig && savedConfig.serverUrl) || '${safeOrigin}').replace(/\\/$/, '');
  let deviceToken = '';

  if (args.pair) {
    console.log(\`[CODEX AGENT] Подключение к \${serverUrl}...\`);
    const paired = await apiJson(serverUrl, '/api/agent-bridge/pair', {
      code: String(args.pair),
      name: String(args.name || os.hostname()),
      platform: getPlatform(),
      osVersion: \`\${os.type()} \${os.release()}\`,
      agentVersion: '2.0.0-desktop',
      workspaceHint: WORKSPACE_ROOT,
      capabilities: perms,
      permissionsGranted: grantedList,
    });
    deviceToken = paired.deviceToken;
    saveConfigFile({
      serverUrl,
      deviceToken,
      deviceId: paired.device.id,
      name: paired.device.name,
      workspace: WORKSPACE_ROOT,
      perms,
    });
    console.log(\`[CODEX AGENT] Успешно подключено как "\${paired.device.name}". Настройки сохранены в \${CONFIG_FILE}\`);
  } else if (savedConfig && savedConfig.deviceToken) {
    deviceToken = savedConfig.deviceToken;
    if (hasExplicitPermFlag || args.workspace) {
      saveConfigFile({ ...savedConfig, serverUrl, workspace: WORKSPACE_ROOT, perms });
    }
    console.log(\`[CODEX AGENT] Запуск с сохранённой сессией: \${savedConfig.name}\`);
  } else {
    console.error('Укажите --pair КОД_ПОДКЛЮЧЕНИЯ для первого запуска.');
    process.exit(1);
  }

  console.log(\`[CODEX AGENT] Рабочая папка: \${WORKSPACE_ROOT}\`);
  console.log(\`[CODEX AGENT] Разрешения: \${grantedList.length ? grantedList.join(', ') : 'НЕТ (запустите с --all для полного управления)'}\`);
  await runStartupDiagnostics();

  let lastFrameAt = 0;
  let idleFrameBusy = false;
  while (true) {
    try {
      const poll = await apiJson(
        serverUrl,
        '/api/agent-bridge/poll',
        {
          capabilities: perms,
          permissionsGranted: grantedList,
          workspaceHint: WORKSPACE_ROOT,
          osVersion: \`\${os.type()} \${os.release()}\`,
          agentVersion: '2.1.0-desktop',
          waitMs: 18000,
        },
        deviceToken,
      );

      let activeCmd = poll.command || null;
      if (activeCmd) {
        // Execute chained/batched commands back-to-back with inline frames & zero extra /poll round-trips
        while (activeCmd) {
          console.log(\`[CODEX AGENT] Шаг: \${activeCmd.title} (\${activeCmd.actionType})\`);
          let result;
          try {
            result = await executeCommand(activeCmd);
            if (result.frame) lastFrameAt = Date.now();
          } catch (err) {
            result = { ok: false, error: err instanceof Error ? err.message : String(err) };
          }
          // If a step failed and skipped its screenshot, grab a fresh frame inline so the AI self-corrects immediately
          if (!result.ok && !result.frame && perms.screenView) {
            result.frame = await captureScreenJpegBase64().catch(() => null);
            if (result.frame) lastFrameAt = Date.now();
          }
          const reportRes = await apiJson(
            serverUrl,
            '/api/agent-bridge/result',
            {
              taskId: activeCmd.taskId,
              stepId: activeCmd.stepId,
              ok: Boolean(result.ok),
              summary: result.summary,
              error: result.error,
              ...(result.frame ? { frame: result.frame } : {}),
            },
            deviceToken,
          );
          activeCmd = reportRes && reportRes.command ? reportRes.command : null;
        }
        continue;
      }

      if (perms.screenView && !idleFrameBusy && Date.now() - lastFrameAt > 2000) {
        lastFrameAt = Date.now();
        idleFrameBusy = true;
        captureScreenJpegBase64()
          .then((shot) => {
            if (shot) return apiJson(serverUrl, '/api/agent-bridge/frame', shot, deviceToken);
          })
          .catch(() => {})
          .finally(() => { idleFrameBusy = false; });
      }
    } catch (err) {
      console.error('[CODEX AGENT] Ошибка связи:', err instanceof Error ? err.message : String(err));
      await new Promise((r) => setTimeout(r, 1200));
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

main().catch((err) => {
  console.error('[CODEX AGENT] Фатальная ошибка:', err);
  process.exit(1);
});
`;
}

export function buildAndroidTermuxScript(serverOrigin: string): string {
  const safeOrigin = (() => {
    try {
      const u = new URL(serverOrigin);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : 'https://YOUR-CODEX-AI-URL';
    } catch {
      return 'https://YOUR-CODEX-AI-URL';
    }
  })();

  return `#!/data/data/com.termux/files/usr/bin/bash
# CODEX AGENT — официальный помощник для Android (Termux + Termux:API)
# Все действия выполняются ТОЛЬКО с явно переданными разрешениями.
#
# Установка зависимостей в Termux:
#   pkg install nodejs termux-api
#   (плюс приложение Termux:API из F-Droid / Google Play)
#
# Первый запуск (подключение по одноразовому коду из вкладки CODEX AGENT -> Устройства):
#   bash codex-agent-android.sh --pair XXXXX-XXXXX --name "Мой Android" --allow-open --allow-notify
#
# Флаги разрешений (по умолчанию ВСЕ выключены):
#   --allow-open      разрешить открытие http/https ссылок через termux-open-url
#   --allow-notify    разрешить системные уведомления (termux-notification)
#   --allow-files     разрешить выбор/список файлов только внутри ~/storage/shared/Download/CodexAgent
#   --allow-toast     разрешить короткие системные сообщения (termux-toast)

set -euo pipefail

SERVER_URL="${safeOrigin}"
PAIR_CODE=""
DEVICE_NAME="Android Developer"
ALLOW_OPEN="0"
ALLOW_NOTIFY="0"
ALLOW_FILES="0"
ALLOW_TOAST="0"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --server) SERVER_URL="$2"; shift 2 ;;
    --pair) PAIR_CODE="$2"; shift 2 ;;
    --name) DEVICE_NAME="$2"; shift 2 ;;
    --allow-open) ALLOW_OPEN="1"; shift ;;
    --allow-notify) ALLOW_NOTIFY="1"; shift ;;
    --allow-files) ALLOW_FILES="1"; shift ;;
    --allow-toast) ALLOW_TOAST="1"; shift ;;
    *) echo "Неизвестный параметр: $1"; exit 1 ;;
  esac
done

TMP_RUNNER="$(mktemp "\${TMPDIR:-/tmp}/codex-android-XXXXXX.mjs")"
trap 'rm -f "$TMP_RUNNER"' EXIT

cat > "$TMP_RUNNER" << 'EOF'
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const serverUrl = process.env.CDX_SERVER.replace(/\\/$/, '');
const pairCode = process.env.CDX_PAIR || '';
const deviceName = process.env.CDX_NAME || 'Android';
const allowOpen = process.env.CDX_ALLOW_OPEN === '1';
const allowNotify = process.env.CDX_ALLOW_NOTIFY === '1';
const allowFiles = process.env.CDX_ALLOW_FILES === '1';
const allowToast = process.env.CDX_ALLOW_TOAST === '1';

const perms = [];
if (allowOpen) perms.push('system_links');
if (allowNotify || allowToast) perms.push('notifications');
if (allowFiles) perms.push('media_files');

const caps = {
  mobileIntents: allowOpen,
  mediaUploadAfterPermission: allowFiles,
  screenView: false,
};

const cfgDir = path.join(os.homedir(), '.codex-agent');
const cfgFile = path.join(cfgDir, 'android-config.json');
const safeDir = path.join(os.homedir(), 'storage', 'shared', 'Download', 'CodexAgent');

async function post(endpoint, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-Codex-Device-Token'] = token;
  const r = await fetch(serverUrl + endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}

async function runCmd(cmd) {
  const p = cmd.params || {};
  if (cmd.actionType === 'android_open_url' || cmd.actionType === 'browser_open' || cmd.actionType === 'android_intent') {
    if (!allowOpen) throw new Error('Не выдано разрешение --allow-open.');
    const raw = String(p.url || p.uri || '');
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      throw new Error('Разрешены только http/https ссылки.');
    }
    await execFileAsync('termux-open-url', [u.toString()]);
    return { ok: true, summary: 'Открыта ссылка на Android: ' + u.toString() };
  }
  if (cmd.actionType === 'android_share_files' || cmd.actionType === 'fs_list') {
    if (!allowFiles) throw new Error('Не выдано разрешение --allow-files.');
    fs.mkdirSync(safeDir, { recursive: true });
    const list = fs.readdirSync(safeDir).slice(0, 50);
    return { ok: true, summary: 'Файлы в CodexAgent (' + list.length + '): ' + list.join(', ') };
  }
  if (allowToast) {
    await execFileAsync('termux-toast', ['CODEX AGENT: ' + String(cmd.title || '').slice(0, 120)]).catch(() => {});
  }
  if (allowNotify) {
    await execFileAsync('termux-notification', ['--title', 'CODEX AGENT', '--content', String(cmd.title || cmd.description || '').slice(0, 200)]).catch(() => {});
  }
  return { ok: false, error: 'Требуется ручное подтверждение/действие на экране Android.' };
}

let token = '';
if (pairCode) {
  const res = await post('/api/agent-bridge/pair', {
    code: pairCode,
    name: deviceName,
    platform: 'android',
    osVersion: 'Android (Termux)',
    agentVersion: '1.0.0',
    capabilities: caps,
    permissionsGranted: perms,
  });
  token = res.deviceToken;
  fs.mkdirSync(cfgDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(cfgFile, JSON.stringify({ serverUrl, token, name: res.device.name }), { mode: 0o600 });
  console.log('[CODEX AGENT Android] Подключено:', res.device.name);
} else if (fs.existsSync(cfgFile)) {
  const saved = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  token = saved.token;
  console.log('[CODEX AGENT Android] Запуск:', saved.name);
} else {
  console.error('Укажите --pair КОД_ИЗ_ПАНЕЛИ_РАЗРАБОТЧИКА');
  process.exit(1);
}

while (true) {
  try {
    const poll = await post('/api/agent-bridge/poll', { capabilities: caps, permissionsGranted: perms, waitMs: 12000 }, token);
    if (poll.command) {
      let out;
      try { out = await runCmd(poll.command); }
      catch (e) { out = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
      await post('/api/agent-bridge/result', {
        taskId: poll.command.taskId,
        stepId: poll.command.stepId,
        ok: Boolean(out.ok),
        summary: out.summary,
        error: out.error,
      }, token);
      continue;
    }
  } catch (e) {
    console.error('[CODEX AGENT Android] Связь:', e instanceof Error ? e.message : String(e));
    await new Promise((r) => setTimeout(r, 2000));
  }
  await new Promise((r) => setTimeout(r, 150));
}
EOF

CDX_SERVER="$SERVER_URL" \\
CDX_PAIR="$PAIR_CODE" \\
CDX_NAME="$DEVICE_NAME" \\
CDX_ALLOW_OPEN="$ALLOW_OPEN" \\
CDX_ALLOW_NOTIFY="$ALLOW_NOTIFY" \\
CDX_ALLOW_FILES="$ALLOW_FILES" \\
CDX_ALLOW_TOAST="$ALLOW_TOAST" \\
node "$TMP_RUNNER"
`;
}

export function buildIosShortcutsSetupJson(serverOrigin: string): string {
  const safeOrigin = (() => {
    try {
      const u = new URL(serverOrigin);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : 'https://YOUR-CODEX-AI-URL';
    } catch {
      return 'https://YOUR-CODEX-AI-URL';
    }
  })();

  return JSON.stringify(
    {
      name: 'CODEX AGENT — настройка для iPhone / iPad (Apple Команды / Shortcuts)',
      honestLimits: [
        'iOS запрещает сторонним приложениям скрыто просматривать экран и управлять чужими приложениями в фоне.',
        'Все действия выполняются строго с явного разрешения разработчика через Apple Команды (Shortcuts), системные ссылки или выбор файлов/фото.',
      ],
      endpoints: {
        pair: `${safeOrigin}/api/agent-bridge/pair`,
        poll: `${safeOrigin}/api/agent-bridge/poll`,
        result: `${safeOrigin}/api/agent-bridge/result`,
        mobileEvent: `${safeOrigin}/api/agent-bridge/mobile/event`,
      },
      stepsToSetup: [
        '1. Проще всего: откройте вкладку CODEX AGENT -> Устройства прямо на iPhone и нажмите «Подключить этот телефон», выбрав нужные разрешения.',
        '2. Для Apple Команд: создайте быструю команду -> «Получить содержимое URL» (POST JSON) на адрес endpoints.pair с полями { code, name, platform: "ios", permissionsGranted: ["system_links", "media_files"] }.',
        '3. Сохраните возвращённый deviceToken в защищённую переменную команды и передавайте его в заголовке X-Codex-Device-Token.',
        '4. Для отправки события с iPhone используйте POST на endpoints.mobileEvent с полями { kind: "shortcut", summary: "Текст отчёта" }.',
      ],
      samplePairPayload: {
        code: 'XXXXX-XXXXX',
        name: 'iPhone разработчика',
        platform: 'ios',
        permissionsGranted: ['system_links', 'media_files'],
        capabilities: {
          mobileShortcuts: true,
          mediaUploadAfterPermission: true,
        },
      },
    },
    null,
    2,
  );
}
