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
 * CODEX AGENT — локальный агент-компаньон для компьютера разработчика.
 * Работает только на вашем компьютере и подключается к серверу Codex AI
 * по одноразовому коду подключения с явными разрешениями.
 *
 * Запуск для подключения (первый раз):
 *   node codex-agent-desktop.mjs --server "${safeOrigin}" --pair XXXXX-XXXXX --name "Мой ПК" --workspace "." --allow-screen --allow-files --allow-apps
 *
 * Дополнительные флаги разрешений:
 *   --allow-screen   разрешить захват экрана в реальном времени
 *   --allow-files    разрешить операции с файлами ТОЛЬКО внутри --workspace
 *   --allow-apps     разрешить открытие безопасных http/https ссылок и приложений
 *   --allow-input    разрешить ввод с клавиатуры / клики (macOS Accessibility / xdotool / PowerShell)
 *   --allow-browser  разрешить браузерную автоматизацию (если локально установлен playwright)
 *   --allow-project  разрешить диагностику проекта (tsc --noEmit / npm run lint) внутри --workspace
 *
 * Требования: Node.js >= 20.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns';
import { execFile } from 'node:child_process';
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

const perms = {
  screenView: Boolean(args['allow-screen']),
  fileSystem: Boolean(args['allow-files']),
  appsControl: Boolean(args['allow-apps']),
  mouseKeyboard: Boolean(args['allow-input']),
  browserAutomation: Boolean(args['allow-browser']),
  projectRepair: Boolean(args['allow-project']),
};

const grantedList = Object.entries(perms)
  .filter(([, v]) => v)
  .map(([k]) => k);

function getPlatform() {
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'win32') return 'windows';
  return 'linux';
}

const WORKSPACE_ROOT = fs.realpathSync(path.resolve(String(args.workspace || process.cwd())));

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

async function captureScreenJpegBase64() {
  const platform = getPlatform();
  const tmpFile = path.join(os.tmpdir(), \`codex-agent-shot-\${process.pid}-\${Date.now()}.jpg\`);
  try {
    if (platform === 'macos') {
      await execFileAsync('screencapture', ['-x', '-t', 'jpg', tmpFile], { timeout: 8000 });
    } else if (platform === 'windows') {
      const psScript = \`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size); $bmp.Save('\${tmpFile.replace(/'/g, "''")}',[System.Drawing.Imaging.ImageFormat]::Jpeg); $g.Dispose(); $bmp.Dispose();\`;
      await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], { timeout: 10000 });
    } else {
      try {
        await execFileAsync('scrot', ['-q', '65', tmpFile], { timeout: 8000 });
      } catch {
        await execFileAsync('import', ['-window', 'root', '-quality', '65', tmpFile], { timeout: 8000 });
      }
    }
    const buf = fs.readFileSync(tmpFile);
    if (buf.length > 1_450_000) {
      return null;
    }
    return { mimeType: 'image/jpeg', dataBase64: buf.toString('base64') };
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
  enter: 36, return: 36, tab: 48, space: 49, backspace: 51, delete: 51, escape: 53, esc: 53,
  left: 123, right: 124, down: 125, up: 126,
};
const KEY_ALIAS_XDO = {
  cmd: 'super', command: 'super', meta: 'super', super: 'super',
  ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', shift: 'shift',
  enter: 'Return', return: 'Return', tab: 'Tab', space: 'space',
  backspace: 'BackSpace', delete: 'Delete', escape: 'Escape', esc: 'Escape',
  left: 'Left', right: 'Right', down: 'Down', up: 'Up',
};
const KEY_ALIAS_WIN = {
  cmd: '^', command: '^', meta: '^', super: '^',
  ctrl: '^', control: '^', alt: '%', option: '%', shift: '+',
  enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', space: ' ',
  backspace: '{BACKSPACE}', delete: '{DELETE}', escape: '{ESC}', esc: '{ESC}',
  left: '{LEFT}', right: '{RIGHT}', down: '{DOWN}', up: '{UP}',
};

function escapeWinSendKeys(raw) {
  return String(raw).replace(/([+^%~(){}\\[\\]])/g, '{$1}');
}

function normalizeSafeAppName(raw) {
  const name = String(raw || '').trim();
  if (!name || name.length > 64 || !/^[a-zA-Z0-9._\\-\\s\\u0400-\\u04FF]+$/.test(name)) {
    throw new Error('Недопустимое имя приложения.');
  }
  return name;
}

function normalizeCoord(val, label) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 10000) {
    throw new Error(\`Некорректная координата \${label} (нужно число от 0 до 10000).\`);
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

async function performMouseClick(x, y, button, doubleClick) {
  const platform = getPlatform();
  const btn = button === 'right' ? 'right' : 'left';
  if (platform === 'macos') {
    const py = [
      'import Quartz, time',
      \`p = (\${x}, \${y})\`,
      'Quartz.CGWarpMouseCursorPosition(p)',
      \`down_t = Quartz.kCGEventRightMouseDown if "\${btn}"=="right" else Quartz.kCGEventLeftMouseDown\`,
      \`up_t = Quartz.kCGEventRightMouseUp if "\${btn}"=="right" else Quartz.kCGEventLeftMouseUp\`,
      \`btn_id = Quartz.kCGMouseButtonRight if "\${btn}"=="right" else Quartz.kCGMouseButtonLeft\`,
      \`for _ in range(\${doubleClick ? 2 : 1}):\`,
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
  } else if (platform === 'windows') {
    const downFlag = btn === 'right' ? '0x0008' : '0x0002';
    const upFlag = btn === 'right' ? '0x0010' : '0x0004';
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
      \`for ($i=0; $i -lt \${reps}; $i++) { [M]::mouse_event(\${downFlag}, 0, 0, 0, 0); [M]::mouse_event(\${upFlag}, 0, 0, 0, 0); Start-Sleep -Milliseconds 60 }\`,
    ].join('\\n');
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 8000 });
  } else {
    const xBtn = btn === 'right' ? '3' : '1';
    await execFileAsync('xdotool', ['mousemove', '--sync', String(x), String(y)], { timeout: 5000 });
    await execFileAsync('xdotool', ['click', '--repeat', doubleClick ? '2' : '1', xBtn], { timeout: 5000 });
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

async function executeCommand(cmd) {
  const p = cmd.params || {};
  const platform = getPlatform();

  switch (cmd.actionType) {
    case 'desktop_screenshot': {
      if (!perms.screenView) throw new Error('Не выдано разрешение --allow-screen.');
      const shot = await captureScreenJpegBase64();
      if (!shot) throw new Error('Не удалось захватить экран или файл больше 1.5 МБ.');
      return { ok: true, summary: 'Снимок экрана отправлен.', frame: shot };
    }

    case 'browser_open':
    case 'browser_navigate': {
      if (!perms.appsControl && !perms.browserAutomation) {
        throw new Error('Не выдано разрешение --allow-apps или --allow-browser.');
      }
      const targetUrl = String(p.url || '');
      await openSafeUrl(targetUrl);
      return { ok: true, summary: \`Открыта ссылка: \${targetUrl}\` };
    }

    case 'browser_extract': {
      let parsed = await assertPublicHttpsUrl(String(p.url || '').trim());
      let resp = null;
      for (let hop = 0; hop <= 3; hop++) {
        resp = await fetch(parsed.toString(), {
          headers: { 'User-Agent': 'CodexAgentDesktop/1.3' },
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
      return { ok: true, summary: \`Приложение запущено: \${appName}\` };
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
      return { ok: true, summary: \`Приложение закрыто: \${appName}\` };
    }

    case 'desktop_click': {
      if (!perms.mouseKeyboard) throw new Error('Не выдано разрешение --allow-input.');
      const x = normalizeCoord(p.x, 'x');
      const y = normalizeCoord(p.y, 'y');
      const btn = p.button === 'right' ? 'right' : 'left';
      const dbl = p.double === true || p.clicks === 2;
      await performMouseClick(x, y, btn, dbl);
      const shot = perms.screenView ? await captureScreenJpegBase64().catch(() => null) : null;
      return { ok: true, summary: \`Выполнен \${dbl ? 'двойной ' : ''}клик (\${btn}) в (\${x}, \${y}).\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'desktop_hotkey': {
      if (!perms.mouseKeyboard) throw new Error('Не выдано разрешение --allow-input.');
      await performHotkey(p.keys || p.hotkey || p.combination);
      const shot = perms.screenView ? await captureScreenJpegBase64().catch(() => null) : null;
      return { ok: true, summary: \`Нажата комбинация клавиш: \${Array.isArray(p.keys) ? p.keys.join('+') : String(p.keys || p.hotkey || p.combination)}\`, ...(shot ? { frame: shot } : {}) };
    }

    case 'desktop_type': {
      if (!perms.mouseKeyboard) throw new Error('Не выдано разрешение --allow-input.');
      const text = String(p.text || '').slice(0, 500);
      if (!text) throw new Error('Пустой текст для ввода.');
      if (platform === 'macos') {
        const escaped = text.replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
        await execFileAsync('osascript', ['-e', \`tell application "System Events" to keystroke "\${escaped}"\`], { timeout: 8000 });
      } else if (platform === 'linux') {
        await execFileAsync('xdotool', ['type', '--clearmodifiers', '--', text], { timeout: 8000 });
      } else {
        const safeText = escapeWinSendKeys(text).replace(/'/g, "''");
        const ps = \`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('\${safeText}')\`;
        await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 8000 });
      }
      return { ok: true, summary: \`Введён текст (\${text.length} симв.).\` };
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
      return { ok: true, summary: \`Прочитан файл (\${content.length} симв.)\` };
    }

    case 'fs_write': {
      if (!perms.fileSystem) throw new Error('Не выдано разрешение --allow-files.');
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
      fs.rmSync(target, { recursive: false, force: false });
      return { ok: true, summary: \`Удалён файл: \${path.relative(WORKSPACE_ROOT, target)}\` };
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
      return { ok: false, error: 'Требуется ручное действие разработчика (например, вход или CAPTCHA).' };

    default:
      return {
        ok: false,
        error: \`Действие "\${cmd.actionType}" не поддерживается текущей версией локального агента или требует дополнительной настройки.\`,
      };
  }
}

async function main() {
  let serverUrl = String(args.server || '${safeOrigin}').replace(/\\/$/, '');
  let deviceToken = '';

  if (args.pair) {
    console.log(\`[CODEX AGENT] Подключение к \${serverUrl}...\`);
    const paired = await apiJson(serverUrl, '/api/agent-bridge/pair', {
      code: String(args.pair),
      name: String(args.name || os.hostname()),
      platform: getPlatform(),
      osVersion: \`\${os.type()} \${os.release()}\`,
      agentVersion: '1.0.0',
      workspaceHint: WORKSPACE_ROOT,
      capabilities: perms,
      permissionsGranted: grantedList,
    });
    deviceToken = paired.deviceToken;
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      CONFIG_FILE,
      JSON.stringify({ serverUrl, deviceToken, deviceId: paired.device.id, name: paired.device.name }, null, 2),
      { encoding: 'utf8', mode: 0o600 },
    );
    console.log(\`[CODEX AGENT] Успешно подключено как "\${paired.device.name}". Токен сохранён в \${CONFIG_FILE}\`);
  } else if (fs.existsSync(CONFIG_FILE)) {
    const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    serverUrl = String(args.server || saved.serverUrl).replace(/\\/$/, '');
    deviceToken = saved.deviceToken;
    console.log(\`[CODEX AGENT] Запуск с сохранённой сессией: \${saved.name}\`);
  } else {
    console.error('Укажите --pair КОД_ПОДКЛЮЧЕНИЯ для первого запуска.');
    process.exit(1);
  }

  console.log(\`[CODEX AGENT] Рабочая папка: \${WORKSPACE_ROOT}\`);
  console.log(\`[CODEX AGENT] Разрешения: \${grantedList.length ? grantedList.join(', ') : 'нет (только просмотр статуса)'}\`);

  let lastFrameAt = 0;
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
          agentVersion: '1.2.0',
          waitMs: 12000,
        },
        deviceToken,
      );

      if (perms.screenView && Date.now() - lastFrameAt > 3500) {
        lastFrameAt = Date.now();
        captureScreenJpegBase64()
          .then((shot) => {
            if (shot) return apiJson(serverUrl, '/api/agent-bridge/frame', shot, deviceToken);
          })
          .catch(() => {});
      }

      if (poll.command) {
        console.log(\`[CODEX AGENT] Шаг: \${poll.command.title} (\${poll.command.actionType})\`);
        let result;
        try {
          result = await executeCommand(poll.command);
          if (result.frame) {
            await apiJson(serverUrl, '/api/agent-bridge/frame', result.frame, deviceToken).catch(() => {});
          }
        } catch (err) {
          result = { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
        await apiJson(
          serverUrl,
          '/api/agent-bridge/result',
          {
            taskId: poll.command.taskId,
            stepId: poll.command.stepId,
            ok: Boolean(result.ok),
            summary: result.summary,
            error: result.error,
          },
          deviceToken,
        );
        // Immediately loop to pick up the next step without idle delay
        continue;
      }
    } catch (err) {
      console.error('[CODEX AGENT] Ошибка связи:', err instanceof Error ? err.message : String(err));
      await new Promise((r) => setTimeout(r, 2000));
    }
    await new Promise((r) => setTimeout(r, 150));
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
