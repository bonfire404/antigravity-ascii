#!/usr/bin/env node
/* Usage: node manage-ide-wallpapers.cjs install|ensure|verify|status|restore|uninstall|disable-autoupdate [antigravity-ide-path] */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const BUNDLE_PREFIX = 'agy-ide-ascii-bundle';
const HTML_TARGETS = ['workbench.html', 'workbench-jetski-agent.html'];
const MARKER_START = '<!-- BEGIN AGY IDE ASCII WALLPAPERS -->';
const MARKER_END = '<!-- END AGY IDE ASCII WALLPAPERS -->';
const TASK_NAME = 'AntigravityIDE_AsciiWallpapers_Ensure';
const STARTUP_VBS_NAME = 'Antigravity-ASCII-Wallpapers-Ensure.vbs';
const PAYLOAD_FILES = [
  'manage-ide-wallpapers.cjs',
  'ide-ascii-wallpapers.js',
  'wallpaper-scenes.js',
  'ascii-wallpapers.js'
];

function getAppDataPayloadDir() {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'Antigravity IDE', 'ascii-wallpapers');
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

function resolveWorkbenchDir(customArg) {
  const custom = customArg || process.argv[3] || process.env.ANTIGRAVITY_IDE_PATH;
  const relDir = path.join('resources', 'app', 'out', 'vs', 'code', 'electron-browser', 'workbench');

  if (custom) {
    const p = path.resolve(custom);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return path.dirname(p);
    const nested = path.join(p, relDir);
    if (fs.existsSync(nested)) return nested;
    return p;
  }

  const candidates = [];
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity IDE', relDir));
      candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', relDir));
    }
    if (process.env.ProgramFiles) {
      candidates.push(path.join(process.env.ProgramFiles, 'Antigravity IDE', relDir));
      candidates.push(path.join(process.env.ProgramFiles, 'Antigravity', relDir));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Antigravity IDE.app/Contents/Resources/app/out/vs/code/electron-browser/workbench');
  } else {
    candidates.push('/opt/Antigravity IDE/resources/app/out/vs/code/electron-browser/workbench');
    candidates.push('/usr/share/antigravity-ide/resources/app/out/vs/code/electron-browser/workbench');
  }

  return candidates.find(c => fs.existsSync(path.join(c, 'workbench.html'))) || candidates[0] || '';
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

function setupAutoReinstall() {
  if (process.platform !== 'win32') return;
  const payloadDir = getAppDataPayloadDir();
  const startupVbs = getStartupVbsPath();
  if (!payloadDir) return;

  fs.mkdirSync(payloadDir, { recursive: true });

  // Copy self-contained payload to %APPDATA% so auto-reinstall works even if repo folder moves
  const normRoot = path.resolve(ROOT).toLowerCase();
  const normPayload = path.resolve(payloadDir).toLowerCase();
  if (normRoot !== normPayload) {
    for (const file of PAYLOAD_FILES) {
      fs.copyFileSync(path.join(ROOT, file), path.join(payloadDir, file));
    }
  }

  const nodeExe = process.execPath;
  const targetScript = path.join(payloadDir, 'manage-ide-wallpapers.cjs');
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

  // 1. Per-user Startup VBS (runs silently at Windows sign-in with zero elevation required)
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
  } catch (e) {
    console.warn('Note: Periodic scheduled task skipped (Startup folder hook is active).');
  }
}

function removeAutoReinstall() {
  if (process.platform !== 'win32') return;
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

  const payloadDir = getAppDataPayloadDir();
  if (payloadDir && fs.existsSync(payloadDir)) {
    const normRoot = path.resolve(ROOT).toLowerCase();
    const normPayload = path.resolve(payloadDir).toLowerCase();
    if (normRoot !== normPayload) {
      try {
        fs.rmSync(payloadDir, { recursive: true, force: true });
        console.log(`Removed AppData copy:   ${payloadDir}`);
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
    if (isFullyPatched(workbenchDir, htmlFiles)) return;
    patchIdeFiles(workbenchDir, htmlFiles, true);
    return;
  }

  if (action === 'status') {
    const bundles = findBundleFiles(workbenchDir);
    const startupVbs = getStartupVbsPath();
    const payloadDir = getAppDataPayloadDir();
    console.log(`Directory:     ${workbenchDir}`);
    console.log(`Bundles:       ${bundles.length ? bundles.map(b => path.basename(b)).join(', ') : 'none'}`);
    for (const f of htmlFiles) {
      const html = fs.readFileSync(f, 'utf8');
      const bk = f + '.ascii-wallpapers.backup';
      console.log(`- ${path.basename(f)}: patched=${html.includes(MARKER_START) ? 'yes' : 'no'}, backup=${fs.existsSync(bk) ? 'yes' : 'no'}`);
    }
    console.log(`Auto-Reinstall:`);
    console.log(`- AppData copy:   ${payloadDir && fs.existsSync(payloadDir) ? 'present (' + payloadDir + ')' : 'none'}`);
    console.log(`- Startup hook:   ${startupVbs && fs.existsSync(startupVbs) ? 'enabled' : 'disabled'}`);
    console.log(`- Scheduled task: ${isScheduledTaskInstalled() ? 'enabled (' + TASK_NAME + ', every 2h one-shot)' : 'disabled'}`);
    return;
  }

  if (action === 'verify') {
    const { bundle, bundleName, themeCount } = buildBundle();
    console.log(`Directory: ${workbenchDir}`);
    console.log(`Bundle OK: ${bundleName} (${(bundle.length / 1024).toFixed(1)} KB, ${themeCount} themes, syntax & Trusted Types verified)`);
    return;
  }

  if (action === 'install') {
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
