#!/usr/bin/env node
/* Usage: node manage-ide-wallpapers.cjs install|ensure|verify|status|restore|uninstall|disable-autoupdate [antigravity-ide-path] */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const BUNDLE_PREFIX = 'agy-ide-ascii-bundle';
const HTML_TARGETS = ['workbench.html', 'workbench-jetski-agent.html'];
const MARKER_START = '<!-- BEGIN AGY IDE ASCII WALLPAPERS -->';
const MARKER_END = '<!-- END AGY IDE ASCII WALLPAPERS -->';
const TASK_NAME = 'AntigravityIDE_AsciiWallpapers_Ensure';
const STARTUP_VBS_NAME = 'Antigravity-ASCII-Wallpapers-Ensure.vbs';
const LINUX_AUTOSTART_NAME = 'antigravity-ide-ascii-wallpapers.desktop';
const SYSTEMD_UNIT_NAME = 'antigravity-ide-ascii-wallpapers';
const PAYLOAD_FILES = [
  'manage-ide-wallpapers.cjs',
  'ide-ascii-wallpapers.js',
  'wallpaper-scenes.js',
  'ascii-wallpapers.js'
];

function isChromeOsLinux() {
  if (process.platform !== 'linux') return false;
  try {
    return (
      fs.existsSync('/dev/.cros_milestone') ||
      fs.existsSync('/etc/apt/sources.list.d/cros.list') ||
      Boolean(process.env.SOMMELIER_VERSION)
    );
  } catch {
    return false;
  }
}

function getPayloadDir() {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'Antigravity IDE', 'ascii-wallpapers');
  }
  if (process.platform === 'linux') {
    const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    return path.join(xdg, 'antigravity-ide-ascii-wallpapers');
  }
  return '';
}

function getStartupVbsPath() {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(
      process.env.APPDATA,
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Startup',
      STARTUP_VBS_NAME
    );
  }
  return '';
}

function getLinuxAutostartPath() {
  if (process.platform !== 'linux') return '';
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'autostart', LINUX_AUTOSTART_NAME);
}

function getSystemdUserDir() {
  if (process.platform !== 'linux') return '';
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'systemd', 'user');
}

function findBinWorkbenchDirs(relDir) {
  const found = [];
  if (process.platform !== 'linux' || !process.env.PATH) return found;
  const binNames = ['antigravity-ide', 'antigravity'];
  for (const dir of process.env.PATH.split(path.delimiter)) {
    if (!dir) continue;
    for (const name of binNames) {
      const candidate = path.join(dir, name);
      try {
        if (!fs.existsSync(candidate)) continue;
        const real = fs.realpathSync(candidate);
        let cur = path.dirname(real);
        for (let depth = 0; depth < 4; depth++) {
          found.push(path.join(cur, relDir));
          const parent = path.dirname(cur);
          if (parent === cur) break;
          cur = parent;
        }
      } catch {}
    }
  }
  return found;
}

function resolveWorkbenchDir(customArg) {
  const custom = customArg || process.argv[3] || process.env.ANTIGRAVITY_IDE_PATH;
  const relDir = path.join('resources', 'app', 'out', 'vs', 'code', 'electron-browser', 'workbench');

  if (custom) {
    const p = path.resolve(custom);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return path.dirname(p);
    const nested = path.join(p, relDir);
    if (fs.existsSync(nested)) return nested;
    const macNested = path.join(p, 'Contents', 'Resources', 'app', 'out', 'vs', 'code', 'electron-browser', 'workbench');
    if (fs.existsSync(macNested)) return macNested;
    return p;
  }

  const candidates = [];
  if (process.platform === 'win32') {
    const bases = [
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
      process.env.ProgramFiles,
      process.env.ProgramW6432,
      process.env['ProgramFiles(x86)']
    ].filter(Boolean);
    const names = ['Antigravity IDE', 'Antigravity', 'antigravity-ide', 'antigravity'];
    for (const base of bases) {
      for (const name of names) {
        candidates.push(path.join(base, name, relDir));
      }
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Antigravity IDE.app/Contents/Resources/app/out/vs/code/electron-browser/workbench');
    candidates.push(path.join(os.homedir(), 'Applications', 'Antigravity IDE.app', 'Contents', 'Resources', 'app', 'out', 'vs', 'code', 'electron-browser', 'workbench'));
  } else {
    const home = os.homedir();
    const bases = [
      '/opt',
      '/usr/share',
      '/usr/lib',
      path.join(home, '.local', 'share'),
      path.join(home, 'Applications')
    ];
    const names = ['Antigravity IDE', 'antigravity-ide', 'Antigravity', 'antigravity'];
    for (const base of bases) {
      for (const name of names) {
        candidates.push(path.join(base, name, relDir));
      }
    }
    candidates.push(...findBinWorkbenchDirs(relDir));
  }

  const seen = new Set();
  const unique = candidates.filter(c => {
    const k = process.platform === 'win32' ? c.toLowerCase() : c;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  return unique.find(c => fs.existsSync(path.join(c, 'workbench.html'))) || unique[0] || '';
}

function extractThemesSource(asciiWallpapersSrc) {
  const startMatch = asciiWallpapersSrc.match(/const\s+themes\s*=\s*\[/);
  if (!startMatch) throw new Error('Could not find themes array in ascii-wallpapers.js');
  const startIdx = startMatch.index + startMatch[0].length - 1;
  let depth = 0;
  let inStr = false;
  let quote = '';
  let escaped = false;
  for (let i = startIdx; i < asciiWallpapersSrc.length; i++) {
    const ch = asciiWallpapersSrc[i];
    if (inStr) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === quote) inStr = false;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = true; quote = ch; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return asciiWallpapersSrc.slice(startIdx, i + 1);
    }
  }
  throw new Error('Unterminated themes array in ascii-wallpapers.js');
}

function buildBundle() {
  const scenesSrc = fs.readFileSync(path.join(ROOT, 'wallpaper-scenes.js'), 'utf8');
  const themesFileSrc = fs.readFileSync(path.join(ROOT, 'ascii-wallpapers.js'), 'utf8');
  const adapterSrc = fs.readFileSync(path.join(ROOT, 'ide-ascii-wallpapers.js'), 'utf8');
  const themesArrayLiteral = extractThemesSource(themesFileSrc);

  const sandbox = {};
  const parsedThemes = vm.runInNewContext(`(${themesArrayLiteral})`, sandbox, { filename: 'themes.js' });
  if (!Array.isArray(parsedThemes) || parsedThemes.length === 0) {
    throw new Error('Extracted themes array is empty');
  }

  const bundle = [
    '/* Generated bundle for Antigravity IDE ASCII Wallpapers */',
    `window.__agyIdeAsciiThemes = ${themesArrayLiteral};`,
    '(() => {',
    scenesSrc,
    'window.drawAsciiScene = drawAsciiScene;',
    '})();',
    adapterSrc
  ].join('\n\n');

  const hash8 = crypto.createHash('sha256').update(bundle).digest('hex').slice(0, 8);
  const bundleName = `${BUNDLE_PREFIX}.${hash8}.js`;

  new vm.Script(bundle, { filename: bundleName });

  if (/\.innerHTML\s*=/.test(adapterSrc)) {
    throw new Error('Adapter contains innerHTML assignment which violates Trusted Types');
  }

  return { bundle, bundleName, themeCount: parsedThemes.length };
}

function findBundleFiles(dir) {
  try {
    return fs.readdirSync(dir)
      .filter(name => name.startsWith(BUNDLE_PREFIX) && name.endsWith('.js'))
      .map(name => path.join(dir, name));
  } catch {
    return [];
  }
}

function stripInjected(html) {
  const re = new RegExp(`\\r?\\n?${MARKER_START}[\\s\\S]*?${MARKER_END}\\r?\\n?`, 'g');
  return html.replace(re, '\n');
}

function isFullyPatched(workbenchDir, htmlFiles) {
  for (const f of htmlFiles) {
    const html = fs.readFileSync(f, 'utf8');
    if (!html.includes(MARKER_START)) return false;
    const match = html.match(/src="\.\/(agy-ide-ascii-bundle\.[a-f0-9]+\.js)"/);
    if (!match) return false;
    if (!fs.existsSync(path.join(workbenchDir, match[1]))) return false;
  }
  return htmlFiles.length > 0;
}

function isScheduledTaskInstalled() {
  if (process.platform !== 'win32') return false;
  try {
    execFileSync('schtasks.exe', ['/Query', '/TN', TASK_NAME], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function copyPayloadFiles(payloadDir) {
  fs.mkdirSync(payloadDir, { recursive: true });
  const normRoot = process.platform === 'win32' ? path.resolve(ROOT).toLowerCase() : path.resolve(ROOT);
  const normPayload = process.platform === 'win32' ? path.resolve(payloadDir).toLowerCase() : path.resolve(payloadDir);
  if (normRoot !== normPayload) {
    for (const file of PAYLOAD_FILES) {
      fs.copyFileSync(path.join(ROOT, file), path.join(payloadDir, file));
    }
  }
}

function isSystemdTimerEnabled() {
  if (process.platform !== 'linux') return false;
  try {
    execFileSync('systemctl', ['--user', 'is-enabled', `${SYSTEMD_UNIT_NAME}.timer`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function setupAutoReinstall() {
  const payloadDir = getPayloadDir();
  if (!payloadDir) return;
  copyPayloadFiles(payloadDir);

  const nodeExe = process.execPath;
  const targetScript = path.join(payloadDir, 'manage-ide-wallpapers.cjs');

  if (process.platform === 'win32') {
    const startupVbs = getStartupVbsPath();
    const vbsEscape = s => String(s).replace(/"/g, '""');
    const vbsContent = [
      "' Silent 0-RAM one-shot updater check for Antigravity IDE ASCII Wallpapers",
      'Dim sh',
      'Set sh = CreateObject("WScript.Shell")',
      `sh.Run """${vbsEscape(nodeExe)}"" ""${vbsEscape(targetScript)}"" ensure", 0, False`,
      'Set sh = Nothing'
    ].join('\r\n') + '\r\n';

    const payloadVbs = path.join(payloadDir, 'run-silent.vbs');
    fs.writeFileSync(payloadVbs, vbsContent, 'utf8');

    // 1. Per-user Startup VBS (works on Windows x64, x86, ARM64 without admin)
    if (startupVbs && fs.existsSync(path.dirname(startupVbs))) {
      fs.writeFileSync(startupVbs, vbsContent, 'utf8');
    }

    // 2. Periodic one-shot Windows Scheduled Task (checks every 2 hours in ~15ms, 0 persistent RAM)
    try {
      execFileSync(
        'schtasks.exe',
        [
          '/Create',
          '/TN', TASK_NAME,
          '/SC', 'HOURLY',
          '/MO', '2',
          '/TR', `wscript.exe //B //Nologo "${payloadVbs}"`,
          '/F'
        ],
        { stdio: 'ignore' }
      );
    } catch {
      console.warn('Note: Periodic scheduled task skipped (Startup folder hook is active).');
    }
    return;
  }

  if (process.platform === 'linux') {
    const esc = s => String(s).replace(/(["\\])/g, '\\$1');
    const execLine = `"${esc(nodeExe)}" "${esc(targetScript)}" ensure`;

    // 1. XDG Autostart entry (works on Linux desktops & ChromeOS Crostini)
    const autostartPath = getLinuxAutostartPath();
    try {
      fs.mkdirSync(path.dirname(autostartPath), { recursive: true });
      const desktop = [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Antigravity IDE ASCII Wallpapers Check',
        `Exec=${execLine}`,
        'Hidden=false',
        'NoDisplay=true',
        'X-GNOME-Autostart-enabled=true'
      ].join('\n') + '\n';
      fs.writeFileSync(autostartPath, desktop, 'utf8');
    } catch {}

    // 2. Optional systemd --user one-shot timer (every 2h, 0 persistent RAM)
    const systemdDir = getSystemdUserDir();
    try {
      fs.mkdirSync(systemdDir, { recursive: true });
      const service = [
        '[Unit]',
        'Description=Ensure Antigravity IDE ASCII Wallpapers remain installed',
        '',
        '[Service]',
        'Type=oneshot',
        `ExecStart=${execLine}`
      ].join('\n') + '\n';
      const timer = [
        '[Unit]',
        'Description=Check Antigravity IDE ASCII Wallpapers every 2 hours',
        '',
        '[Timer]',
        'OnBootSec=2min',
        'OnUnitActiveSec=2h',
        'Persistent=true',
        '',
        '[Install]',
        'WantedBy=timers.target'
      ].join('\n') + '\n';
      fs.writeFileSync(path.join(systemdDir, `${SYSTEMD_UNIT_NAME}.service`), service, 'utf8');
      fs.writeFileSync(path.join(systemdDir, `${SYSTEMD_UNIT_NAME}.timer`), timer, 'utf8');
      execFileSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
      execFileSync('systemctl', ['--user', 'enable', '--now', `${SYSTEMD_UNIT_NAME}.timer`], { stdio: 'ignore' });
    } catch {
      // Container without systemd user session (XDG autostart remains active)
    }
  }
}

function removeAutoReinstall() {
  if (process.platform === 'win32') {
    if (isScheduledTaskInstalled()) {
      try {
        execFileSync('schtasks.exe', ['/Delete', '/TN', TASK_NAME, '/F'], { stdio: 'ignore' });
        console.log(`Removed scheduled task: ${TASK_NAME}`);
      } catch {}
    }

    const startupVbs = getStartupVbsPath();
    if (startupVbs && fs.existsSync(startupVbs)) {
      try {
        fs.unlinkSync(startupVbs);
        console.log(`Removed startup hook:   ${startupVbs}`);
      } catch {}
    }
  }

  if (process.platform === 'linux') {
    const autostartPath = getLinuxAutostartPath();
    if (autostartPath && fs.existsSync(autostartPath)) {
      try {
        fs.unlinkSync(autostartPath);
        console.log(`Removed autostart hook: ${autostartPath}`);
      } catch {}
    }

    const systemdDir = getSystemdUserDir();
    try {
      execFileSync('systemctl', ['--user', 'disable', '--now', `${SYSTEMD_UNIT_NAME}.timer`], { stdio: 'ignore' });
    } catch {}
    for (const ext of ['.service', '.timer']) {
      const unitPath = systemdDir ? path.join(systemdDir, `${SYSTEMD_UNIT_NAME}${ext}`) : '';
      if (unitPath && fs.existsSync(unitPath)) {
        try { fs.unlinkSync(unitPath); } catch {}
      }
    }
    try { execFileSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' }); } catch {}
  }

  const payloadDir = getPayloadDir();
  if (payloadDir && fs.existsSync(payloadDir)) {
    const normRoot = process.platform === 'win32' ? path.resolve(ROOT).toLowerCase() : path.resolve(ROOT);
    const normPayload = process.platform === 'win32' ? path.resolve(payloadDir).toLowerCase() : path.resolve(payloadDir);
    if (normRoot !== normPayload) {
      try {
        fs.rmSync(payloadDir, { recursive: true, force: true });
        console.log(`Removed payload copy:   ${payloadDir}`);
      } catch {}
    }
  }
}

function patchIdeFiles(workbenchDir, htmlFiles, quiet = false) {
  const { bundle, bundleName, themeCount } = buildBundle();
  for (const oldFile of findBundleFiles(workbenchDir)) {
    fs.unlinkSync(oldFile);
  }

  const bundlePath = path.join(workbenchDir, bundleName);
  fs.writeFileSync(bundlePath, bundle, 'utf8');
  const snippet = `${MARKER_START}\n<script src="./${bundleName}"></script>\n${MARKER_END}`;

  for (const f of htmlFiles) {
    const currentHtml = fs.readFileSync(f, 'utf8');
    const backupPath = f + '.ascii-wallpapers.backup';
    const wasUnpatched = !currentHtml.includes(MARKER_START);

    // Refresh backup whenever workbench.html is unpatched (first install OR fresh Antigravity IDE update!)
    if (wasUnpatched || !fs.existsSync(backupPath)) {
      fs.writeFileSync(backupPath, stripInjected(currentHtml), 'utf8');
      if (!quiet) console.log(`Backup saved: ${backupPath}`);
    }

    const baseHtml = stripInjected(currentHtml);
    if (!baseHtml.includes('</html>')) {
      throw new Error(`Unexpected HTML structure in ${f} (missing </html>)`);
    }
    const patchedHtml = baseHtml.replace('</html>', `${snippet}\n</html>`);
    fs.writeFileSync(f, patchedHtml, 'utf8');
    if (!quiet) console.log(`Patched:      ${f} -> ${bundleName}`);
  }

  return { bundleName, themeCount };
}

function main() {
  const action = (process.argv[2] || 'status').toLowerCase();
  const workbenchDir = resolveWorkbenchDir();
  const mainHtml = workbenchDir ? path.join(workbenchDir, 'workbench.html') : '';

  if (action === 'disable-autoupdate') {
    removeAutoReinstall();
    return;
  }

  if (!mainHtml || !fs.existsSync(mainHtml)) {
    if (action === 'ensure') process.exit(0);
    console.error(`Antigravity IDE workbench.html not found at: ${mainHtml || '(none)'}`);
    process.exit(1);
  }

  const htmlFiles = HTML_TARGETS
    .map(name => path.join(workbenchDir, name))
    .filter(p => fs.existsSync(p));

  if (action === 'ensure') {
    // Fast <20ms exit if already patched; only re-patches if an Antigravity IDE update wiped workbench.html
    try {
      if (isFullyPatched(workbenchDir, htmlFiles)) return;
      patchIdeFiles(workbenchDir, htmlFiles, true);
    } catch {
      process.exit(0);
    }
    return;
  }

  if (action === 'status') {
    const bundles = findBundleFiles(workbenchDir);
    const startupVbs = getStartupVbsPath();
    const autostartPath = getLinuxAutostartPath();
    const payloadDir = getPayloadDir();
    const platformLabel = isChromeOsLinux()
      ? `linux / ChromeOS Crostini (${process.arch})`
      : `${process.platform} (${process.arch})`;
    console.log(`Platform:      ${platformLabel}`);
    console.log(`Directory:     ${workbenchDir}`);
    console.log(`Bundles:       ${bundles.length ? bundles.map(b => path.basename(b)).join(', ') : 'none'}`);
    for (const f of htmlFiles) {
      const html = fs.readFileSync(f, 'utf8');
      const bk = f + '.ascii-wallpapers.backup';
      console.log(`- ${path.basename(f)}: patched=${html.includes(MARKER_START) ? 'yes' : 'no'}, backup=${fs.existsSync(bk) ? 'yes' : 'no'}`);
    }
    console.log(`Auto-Reinstall:`);
    console.log(`- Payload copy:   ${payloadDir && fs.existsSync(payloadDir) ? 'present (' + payloadDir + ')' : 'none'}`);
    if (process.platform === 'win32') {
      console.log(`- Startup hook:   ${startupVbs && fs.existsSync(startupVbs) ? 'enabled' : 'disabled'}`);
      console.log(`- Scheduled task: ${isScheduledTaskInstalled() ? 'enabled (' + TASK_NAME + ', every 2h one-shot)' : 'disabled'}`);
    } else if (process.platform === 'linux') {
      console.log(`- XDG autostart:  ${autostartPath && fs.existsSync(autostartPath) ? 'enabled' : 'disabled'}`);
      console.log(`- systemd timer:  ${isSystemdTimerEnabled() ? 'enabled (' + SYSTEMD_UNIT_NAME + '.timer, every 2h one-shot)' : 'disabled'}`);
    }
    return;
  }

  if (action === 'verify') {
    const { bundle, bundleName, themeCount } = buildBundle();
    console.log(`Platform:  ${process.platform} (${process.arch})`);
    console.log(`Directory: ${workbenchDir}`);
    console.log(`Bundle OK: ${bundleName} (${(bundle.length / 1024).toFixed(1)} KB, ${themeCount} themes, syntax & Trusted Types verified)`);
    return;
  }

  if (action === 'install') {
    try {
      fs.accessSync(workbenchDir, fs.constants.W_OK);
    } catch {
      const hint = process.platform === 'win32'
        ? 'Re-run your terminal as Administrator if Antigravity IDE is in Program Files.'
        : 'Re-run with sudo: sudo node manage-ide-wallpapers.cjs install';
      console.error(`Permission denied writing to: ${workbenchDir}\n${hint}`);
      process.exit(1);
    }
    const { themeCount } = patchIdeFiles(workbenchDir, htmlFiles, false);
    setupAutoReinstall();
    console.log(`Installed ASCII Wallpapers for Antigravity IDE (${themeCount} themes + 0-RAM auto-reinstall active).`);
    console.log('Reload Antigravity IDE (Ctrl+Shift+P -> "Developer: Reload Window").');
    return;
  }

  if (action === 'restore' || action === 'uninstall') {
    removeAutoReinstall();
    for (const f of htmlFiles) {
      const backupPath = f + '.ascii-wallpapers.backup';
      const currentHtml = fs.readFileSync(f, 'utf8');
      if (fs.existsSync(backupPath)) {
        fs.copyFileSync(backupPath, f);
        fs.unlinkSync(backupPath);
        console.log(`Restored:     ${f}`);
      } else if (currentHtml.includes(MARKER_START)) {
        fs.writeFileSync(f, stripInjected(currentHtml), 'utf8');
        console.log(`Cleaned:      ${f}`);
      }
    }
    for (const oldFile of findBundleFiles(workbenchDir)) {
      fs.unlinkSync(oldFile);
      console.log(`Removed:      ${oldFile}`);
    }
    console.log('Reload Antigravity IDE to return to the stock look.');
    return;
  }

  console.error(`Unknown action "${action}". Use: install | ensure | verify | status | restore | uninstall | disable-autoupdate`);
  process.exit(1);
}

main();
