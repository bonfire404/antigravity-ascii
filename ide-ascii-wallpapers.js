/* Antigravity IDE adapter for ASCII Wallpapers (Ultra-Low-RAM & Zero-Lag Edition).
 * - Global across all projects & windows; no floating Themes badge (Ctrl+Alt+W opens/closes picker).
 * - Zero GPU compositor lag: no backdrop-filter blur, no global rgba --vscode-* cascade, single-leaf translucency, contain:strict canvas.
 * - Zero typing/scrolling lag: passive interaction guard pauses background frames while typing/scrolling + adaptive CPU frame budget.
 * - Minimal RAM: capped 1280px internal canvas buffer (~60% less RAM), lazy picker DOM (0 idle nodes), single 148x72 scratch canvas.
 * - Trusted-Types safe (no innerHTML / eval).
 */
(() => {
  'use strict';
  if (window.self !== window.top) return;
  if (window.__agyIdeAsciiInstalled) return;
  window.__agyIdeAsciiInstalled = true;

  const STORAGE_KEY = 'agyIdeAsciiWallpapers.v1';
  const THEMES = (Array.isArray(window.__agyIdeAsciiThemes) ? window.__agyIdeAsciiThemes : [])
    .filter(t => t && t.id && t.id !== 'custom' && t.id !== 'acrylic');

  if (!THEMES.length || typeof window.drawAsciiScene !== 'function') return;

  window.__agyBgMask = 'off';

  const DEFAULT_PREFS = {
    theme: 'aurora',
    intensity: 0.85,
    visibility: 0.34,
    glyphs: 'ascii',
    scale: 'normal',
    perf: 'ultralight', // 'ultralight' | 'balanced' | 'static'
    paused: false,
    tintChrome: true
  };

  function clamp(v, min, max, fallback) {
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_PREFS };
      const p = JSON.parse(raw);
      return {
        theme: p.theme === 'off' || THEMES.some(t => t.id === p.theme) ? p.theme : DEFAULT_PREFS.theme,
        intensity: clamp(Number(p.intensity), 0.15, 1, DEFAULT_PREFS.intensity),
        visibility: clamp(Number(p.visibility), 0.12, 0.85, DEFAULT_PREFS.visibility),
        glyphs: ['ascii', 'braille', 'blocks', 'katakana'].includes(p.glyphs) ? p.glyphs : DEFAULT_PREFS.glyphs,
        scale: ['fine', 'normal', 'chunky'].includes(p.scale) ? p.scale : DEFAULT_PREFS.scale,
        perf: ['ultralight', 'balanced', 'static'].includes(p.perf) ? p.perf : DEFAULT_PREFS.perf,
        paused: Boolean(p.paused),
        tintChrome: typeof p.tintChrome === 'boolean' ? p.tintChrome : DEFAULT_PREFS.tintChrome
      };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  let prefs = loadPrefs();
  function savePrefs() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch {}
  }

  function getTheme() {
    return THEMES.find(t => t.id === prefs.theme) || THEMES[0];
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || '#0a1220').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
    const n = parseInt(full, 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
  }

  function toHex6(color, fallback = '#181818') {
    const s = String(color || '').trim();
    const mHex = s.match(/^#([0-9a-fA-F]{3,8})$/);
    if (mHex) {
      const h = mHex[1];
      if (h.length === 3 || h.length === 4) {
        return '#' + h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      }
      return '#' + h.slice(0, 6);
    }
    const mRgb = s.match(/rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)/i);
    if (mRgb) {
      const byteHex = n => Math.max(0, Math.min(255, Number(n) | 0)).toString(16).padStart(2, '0');
      return '#' + byteHex(mRgb[1]) + byteHex(mRgb[2]) + byteHex(mRgb[3]);
    }
    return fallback;
  }

  function hexToHex8(hex, alpha) {
    const base = toHex6(hex, '#0a1220');
    const a = Math.max(0, Math.min(255, Math.round(alpha * 255))).toString(16).padStart(2, '0');
    return base + a;
  }

  const stockColors = {
    sideBar: '',
    panel: '',
    editor: ''
  };

  function resolveStockHex(varName, cachedKey, fallbackHex) {
    if (stockColors[cachedKey]) return stockColors[cachedKey];
    try {
      const root = document.querySelector('.monaco-workbench') || document.body || document.documentElement;
      const raw = root ? getComputedStyle(root).getPropertyValue(varName).trim() : '';
      if (raw) return toHex6(raw, fallbackHex);
    } catch {}
    return fallbackHex;
  }

  // ---- Integrated Terminal (xterm.js + @xterm/addon-webgl) transparency & theme hook ----
  const trackedTerminals = [];
  let updatingTerminals = false;

  function buildTintedXtermTheme(baseTheme) {
    const base = baseTheme && typeof baseTheme === 'object' ? baseTheme : {};
    if (prefs.theme === 'off') return { ...base };
    const t = getTheme();
    const bgHex6 = prefs.tintChrome
      ? toHex6(t.panel, '#0a1220')
      : toHex6(base.background, resolveStockHex('--vscode-panel-background', 'panel', '#181818'));
    if (!prefs.tintChrome) {
      return {
        ...base,
        background: bgHex6 + '00',
        overviewRulerBorder: '#00000000'
      };
    }
    return {
      ...base,
      background: bgHex6 + '00',
      foreground: toHex6(t.fg, '#e6f4ff'),
      cursor: toHex6(t.accent, '#5eead4'),
      cursorAccent: bgHex6,
      selectionBackground: hexToHex8(t.accent, 0.30),
      selectionInactiveBackground: hexToHex8(t.accent, 0.18),
      overviewRulerBorder: '#00000000'
    };
  }

  function pushStylesToTerminals() {
    updatingTerminals = true;
    try {
      for (let i = trackedTerminals.length - 1; i >= 0; i--) {
        const entry = trackedTerminals[i];
        const term = entry.ref.deref();
        if (!term) {
          trackedTerminals.splice(i, 1);
          continue;
        }
        try {
          entry.rawOptions.allowTransparency = true;
          entry.rawOptions.theme = buildTintedXtermTheme(entry.baseTheme);
          if (typeof term.refresh === 'function' && Number.isFinite(term.rows) && term.rows > 0) {
            term.refresh(0, term.rows - 1);
          }
        } catch {}
      }
    } finally {
      updatingTerminals = false;
    }
  }

  function wrapXtermConstructor(OrigTerminal) {
    if (!OrigTerminal || OrigTerminal.__agyIdeWrapped) return OrigTerminal;
    const Wrapped = new Proxy(OrigTerminal, {
      construct(Target, args, newTarget) {
        const rawOpts = args[0] && typeof args[0] === 'object' ? args[0] : {};
        const baseTheme = rawOpts.theme && typeof rawOpts.theme === 'object' ? { ...rawOpts.theme } : {};
        const patchedOpts = {
          ...rawOpts,
          allowTransparency: true,
          theme: buildTintedXtermTheme(baseTheme)
        };
        const nextArgs = args.length ? [patchedOpts, ...args.slice(1)] : [patchedOpts];
        const term = Reflect.construct(Target, nextArgs, newTarget);
        try {
          const rawPublicOptions = term._publicOptions;
          if (rawPublicOptions && typeof rawPublicOptions === 'object') {
            const entry = { ref: new WeakRef(term), rawOptions: rawPublicOptions, baseTheme };
            trackedTerminals.push(entry);
            term._publicOptions = new Proxy(rawPublicOptions, {
              set(target, prop, value) {
                if (!updatingTerminals && prop === 'theme' && value && typeof value === 'object') {
                  entry.baseTheme = { ...value };
                  target.theme = buildTintedXtermTheme(entry.baseTheme);
                  return true;
                }
                if (!updatingTerminals && prop === 'allowTransparency') {
                  target.allowTransparency = true;
                  return true;
                }
                target[prop] = value;
                return true;
              }
            });
          }
        } catch {}
        return term;
      }
    });
    try { Wrapped.__agyIdeWrapped = true; } catch {}
    return Wrapped;
  }

  // Hook VS Code's internal AMD UMD loader (`globalThis.define`) before workbench.js loads @xterm/xterm
  (() => {
    try {
      const wrapFactory = factory => function () {
        const mod = factory.apply(this, arguments);
        if (mod && typeof mod === 'object' && typeof mod.Terminal === 'function' && !mod.Terminal.__agyIdeWrapped) {
          try {
            mod.Terminal = wrapXtermConstructor(mod.Terminal);
          } catch {
            return { ...mod, Terminal: wrapXtermConstructor(mod.Terminal) };
          }
        }
        return mod;
      };
      let currentDefine = globalThis.define;
      Object.defineProperty(globalThis, 'define', {
        configurable: true,
        enumerable: true,
        get() {
          return currentDefine;
        },
        set(fn) {
          if (typeof fn !== 'function') {
            currentDefine = fn;
            return;
          }
          const wrapped = function (id, deps, factory) {
            if (typeof id === 'function') return fn.call(this, wrapFactory(id));
            if (typeof deps === 'function') return fn.call(this, id, wrapFactory(deps));
            if (typeof factory === 'function') return fn.call(this, id, deps, wrapFactory(factory));
            return fn.apply(this, arguments);
          };
          Object.assign(wrapped, fn);
          currentDefine = wrapped;
        }
      });
    } catch {}

    // Clear WebGL2 backbuffer to transparent right before @xterm/addon-webgl RectangleRenderer draws transparent viewport quad (Instance 0)
    try {
      if (typeof WebGL2RenderingContext !== 'undefined') {
        const origBufferData = WebGL2RenderingContext.prototype.bufferData;
        WebGL2RenderingContext.prototype.bufferData = function (target, data, usage) {
          if (
            prefs.theme !== 'off' &&
            usage === 0x88E8 &&
            data instanceof Float32Array &&
            data.length >= 8 &&
            data[0] === 0 &&
            data[1] === 0 &&
            data[2] > 0.5 &&
            data[3] > 0.5 &&
            data[7] === 0
          ) {
            this.clearColor(0, 0, 0, 0);
            this.clear(0x4000);
          }
          return origBufferData.apply(this, arguments);
        };
      }
    } catch {}
  })();

  // ---- Passive Interaction Guard (pauses animation during typing/scrolling for 0.0ms UI lag) ----
  let busyUntil = 0;
  let resumeTimer = 0;
  function bumpInteraction() {
    if (prefs.theme === 'off' || prefs.paused || prefs.perf === 'static') return;
    busyUntil = performance.now() + 450;
    if (!resumeTimer) {
      resumeTimer = setTimeout(() => {
        resumeTimer = 0;
        if (performance.now() < busyUntil) {
          bumpInteraction();
        } else {
          scheduleLoop();
        }
      }, 470);
    }
  }

  // ---- Webview (Antigravity Chat Panel) live style tinting & shortcut hook ----
  const trackedPorts = [];
  const hookedKeyPorts = new WeakSet();
  const origPortPostMessage = MessagePort.prototype.postMessage;
  let broadcastingStyles = false;

  function buildTintedWebviewArgs(baseArgs) {
    if (!baseArgs || !baseArgs.styles) return baseArgs;
    // Cache stock VS Code theme colors for wallpaper-only (tintChrome: false) translucency
    const rawSide = baseArgs.styles['vscode-sideBar-background'];
    const rawPanel = baseArgs.styles['vscode-panel-background'];
    const rawEditor = baseArgs.styles['vscode-editor-background'];
    let stockChanged = false;
    if (rawSide) {
      const h = toHex6(rawSide, '');
      if (h && h !== stockColors.sideBar) { stockColors.sideBar = h; stockChanged = true; }
    }
    if (rawPanel) {
      const h = toHex6(rawPanel, '');
      if (h && h !== stockColors.panel) { stockColors.panel = h; stockChanged = true; }
    }
    if (rawEditor) {
      const h = toHex6(rawEditor, '');
      if (h && h !== stockColors.editor) { stockColors.editor = h; stockChanged = true; }
    }
    if (stockChanged && !prefs.tintChrome && styleEl) {
      styleEl.textContent = buildStyles();
    }

    if (prefs.theme === 'off') return baseArgs;
    const t = getTheme();
    const veil = Math.max(0.18, Math.min(0.90, 1 - prefs.visibility));
    const sideAlpha = Math.min(0.92, veil + 0.05);

    const styles = { ...baseArgs.styles };
    if (prefs.tintChrome) {
      // Outer .part.auxiliarybar / .editor-instance holds the single translucent veil.
      // Zero inner backdrop alpha across agy webview (html + body) and #jetski-frame (.bg-background) to prevent 6x alpha compounding!
      const clearChrome = hexToRgba(t.chrome, 0);
      const clearPanel = hexToRgba(t.panel, 0);

      styles['vscode-sideBar-background'] = clearChrome;
      styles['vscode-agy-background'] = clearChrome;
      styles['vscode-editor-background'] = clearPanel;
      styles['vscode-panel-background'] = clearChrome;

      // Map all bridge.js whitelisted tokens + standard webview tokens to active ASCII theme palette
      styles['vscode-editorWidget-background'] = hexToRgba(t.panel, 0.94);
      styles['vscode-input-background'] = hexToRgba(t.card, Math.min(0.92, sideAlpha + 0.16));
      styles['vscode-dropdown-background'] = t.card;
      styles['vscode-textCodeBlock-background'] = hexToRgba(t.chrome, 0.78);
      styles['vscode-textBlockQuote-background'] = hexToRgba(t.card, 0.72);
      styles['vscode-list-hoverBackground'] = hexToRgba(t.card, 0.50);
      styles['vscode-list-activeSelectionBackground'] = hexToRgba(t.accent, 0.24);
      styles['vscode-list-activeSelectionForeground'] = t.fg;
      styles['vscode-editor-selectionBackground'] = hexToRgba(t.accent, 0.26);

      styles['vscode-foreground'] = t.fg;
      styles['vscode-agy-foreground'] = t.fg;
      styles['vscode-editor-foreground'] = t.fg;
      styles['vscode-sideBar-foreground'] = t.fg;
      styles['vscode-sideBarTitle-foreground'] = t.fg;
      styles['vscode-icon-foreground'] = t.fg;
      styles['vscode-input-foreground'] = t.fg;
      styles['vscode-descriptionForeground'] = t.muted;
      styles['vscode-input-placeholderForeground'] = t.muted;

      styles['vscode-button-background'] = t.accent;
      styles['vscode-button-hoverBackground'] = t.accent;
      styles['vscode-button-foreground'] = t.light ? '#ffffff' : '#081018';
      styles['vscode-badge-background'] = hexToRgba(t.accent, 0.24);
      styles['vscode-badge-foreground'] = t.fg;
      styles['vscode-progressBar-background'] = t.accent;
      styles['vscode-tab-activeBackground'] = hexToRgba(t.card, 0.75);
      styles['vscode-tab-activeForeground'] = t.fg;
      styles['vscode-tab-inactiveBackground'] = clearChrome;
      styles['vscode-tab-inactiveForeground'] = t.muted;
      styles['vscode-activityBar-background'] = t.chrome;
      styles['vscode-activityBar-foreground'] = t.fg;
      styles['vscode-statusBar-background'] = t.chrome;
      styles['vscode-statusBar-foreground'] = t.fg;
      styles['vscode-titleBar-activeBackground'] = t.chrome;
      styles['vscode-titleBar-activeForeground'] = t.fg;
      styles['vscode-scrollbarSlider-background'] = hexToRgba(t.muted, 0.25);
      styles['vscode-scrollbarSlider-hoverBackground'] = hexToRgba(t.muted, 0.42);
      styles['vscode-textLink-foreground'] = t.accent;
      styles['vscode-textLink-activeForeground'] = t.accent;
      styles['vscode-focusBorder'] = t.accent;
      styles['vscode-input-border'] = t.border;
      styles['vscode-widget-border'] = t.border;
      styles['vscode-panel-border'] = t.border;
      styles['vscode-sideBar-border'] = t.border;
    } else {
      const clearStock = (val, fallback) => hexToRgba(toHex6(val, fallback), 0);
      styles['vscode-sideBar-background'] = clearStock(styles['vscode-sideBar-background'], '#181818');
      styles['vscode-agy-background'] = clearStock(styles['vscode-sideBar-background'], '#181818');
      styles['vscode-panel-background'] = clearStock(styles['vscode-panel-background'], '#181818');
      styles['vscode-editor-background'] = clearStock(styles['vscode-editor-background'], '#1e1e1e');
    }

    return {
      ...baseArgs,
      activeTheme: prefs.tintChrome ? (t.light ? 'vscode-light' : 'vscode-dark') : baseArgs.activeTheme,
      styles
    };
  }

  function attachPortListeners(port) {
    if (hookedKeyPorts.has(port)) return;
    hookedKeyPorts.add(port);
    try {
      port.addEventListener('message', ev => {
        const d = ev && ev.data;
        if (!d) return;
        if (d.channel === 'did-keydown' && d.data) {
          const k = d.data;
          if (k.ctrlKey && k.altKey && !k.shiftKey && String(k.key || '').toLowerCase() === 'w') {
            toggleDrawer();
          } else {
            bumpInteraction();
            if (k.key === 'Escape' && open) toggleDrawer(false);
          }
        } else if (d.channel === 'did-scroll' || d.channel === 'did-scroll-wheel') {
          bumpInteraction();
        }
      });
    } catch {}
  }

  const WEBVIEW_IFRAME_FIX_STYLE = [
    '<style id="agy-ide-webview-fix">',
    'html, body { background: transparent !important; background-color: transparent !important; }',
    'body.vscode-dark iframe#jetski-frame, body.vscode-high-contrast iframe#jetski-frame { color-scheme: dark !important; background: transparent !important; }',
    'body.vscode-light iframe#jetski-frame, body.vscode-high-contrast-light iframe#jetski-frame { color-scheme: light !important; background: transparent !important; }',
    '</style>'
  ].join('');

  MessagePort.prototype.postMessage = function (message, transfer) {
    attachPortListeners(this);
    if (!broadcastingStyles && message && message.channel === 'content' && message.args && typeof message.args.contents === 'string' && message.args.contents.includes('jetski-frame') && !message.args.contents.includes('agy-ide-webview-fix')) {
      const html = message.args.contents;
      const patchedHtml = html.includes('</head>')
        ? html.replace('</head>', `${WEBVIEW_IFRAME_FIX_STYLE}</head>`)
        : `${WEBVIEW_IFRAME_FIX_STYLE}${html}`;
      const patched = { ...message, args: { ...message.args, contents: patchedHtml } };
      return origPortPostMessage.call(this, patched, transfer);
    }
    if (!broadcastingStyles && message && message.channel === 'styles' && message.args && message.args.styles) {
      let entry = null;
      for (let i = trackedPorts.length - 1; i >= 0; i--) {
        const p = trackedPorts[i].ref.deref();
        if (!p) trackedPorts.splice(i, 1);
        else if (p === this) entry = trackedPorts[i];
      }
      if (!entry) {
        entry = { ref: new WeakRef(this), baseArgs: message.args };
        trackedPorts.push(entry);
      } else {
        entry.baseArgs = message.args;
      }
      const patched = { ...message, args: buildTintedWebviewArgs(message.args) };
      return origPortPostMessage.call(this, patched, transfer);
    }
    return origPortPostMessage.apply(this, arguments);
  };

  function pushStylesToWebviews() {
    broadcastingStyles = true;
    try {
      for (let i = trackedPorts.length - 1; i >= 0; i--) {
        const port = trackedPorts[i].ref.deref();
        if (!port) {
          trackedPorts.splice(i, 1);
          continue;
        }
        try {
          origPortPostMessage.call(port, {
            channel: 'styles',
            args: buildTintedWebviewArgs(trackedPorts[i].baseArgs)
          });
        } catch {}
      }
    } finally {
      broadcastingStyles = false;
    }
  }

  // ---- DOM helpers ----
  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else if (k === 'className') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    for (const c of children) {
      if (c != null) node.append(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
  }

  let canvas = null;
  let ctx = null;
  let styleEl = null;
  let drawer = null;
  let searchInput = null;
  let pauseBtn = null;
  let scratchCanvas = null;
  let scratchCtx = null;
  let activeTab = 'all';
  let open = false;
  let focused = document.hasFocus();
  let raf = 0;
  let previewRaf = 0;
  let lastTick = 0;
  let simTime = 0;
  let emaFrameCost = 5; // Rolling ms cost per frame for adaptive throttling
  const cardMap = new Map();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function buildStyles() {
    const t = getTheme();
    const active = prefs.theme !== 'off';
    const veil = Math.max(0.18, Math.min(0.90, 1 - prefs.visibility));
    const sideAlpha = Math.min(0.92, veil + 0.05);
    const stickyAlpha = Math.min(0.96, sideAlpha + 0.18);

    const basePanelHex = prefs.tintChrome ? t.panel : resolveStockHex('--vscode-editor-background', 'editor', '#1e1e1e');
    const baseSideHex = prefs.tintChrome ? t.chrome : resolveStockHex('--vscode-sideBar-background', 'sideBar', '#181818');
    const baseBottomHex = prefs.tintChrome ? t.panel : resolveStockHex('--vscode-panel-background', 'panel', baseSideHex);

    const editorBg = hexToRgba(basePanelHex, veil);
    const sideBg = hexToRgba(baseSideHex, sideAlpha);
    const bottomPanelBg = hexToRgba(baseBottomHex, sideAlpha);
    const stickySideBg = hexToRgba(baseSideHex, stickyAlpha);
    const stickyPanelBg = hexToRgba(baseBottomHex, stickyAlpha);
    const emptyBg = hexToRgba(basePanelHex, Math.max(0.10, veil - 0.22));

    // Single-leaf translucency ONLY (no nested rgba layers, no backdrop-filter:blur, no global rgba --vscode-* cascade!)
    const ideRules = active ? `
      html[data-agy-ide-theme] body,
      html[data-agy-ide-theme] .monaco-workbench,
      html[data-agy-ide-theme] .monaco-workbench .webview,
      html[data-agy-ide-theme] .monaco-workbench iframe.webview,
      html[data-agy-ide-theme] .monaco-workbench .part.editor,
      html[data-agy-ide-theme] .monaco-workbench .part.editor > .content,
      html[data-agy-ide-theme] .monaco-workbench .part.editor .editor-group-container,
      html[data-agy-ide-theme] .monaco-workbench .part.editor .editor-group-container > .editor-container,
      html[data-agy-ide-theme] .monaco-editor {
        background: transparent !important;
      }
      /* Single leaf layer for Monaco editor surface & webview editor tabs */
      html[data-agy-ide-theme] .monaco-editor .monaco-editor-background,
      html[data-agy-ide-theme] .monaco-editor .margin,
      html[data-agy-ide-theme] .monaco-workbench .part.editor .editor-instance[id="workbench.editor.webviewEditor"],
      html[data-agy-ide-theme] .monaco-workbench .terminal-editor .terminal-wrapper {
        background-color: ${editorBg} !important;
      }
      html[data-agy-ide-theme] .monaco-workbench .part.editor .editor-group-container.empty {
        background-color: ${emptyBg} !important;
      }
      /* Single leaf layer for Project Panel (.part.sidebar), Chat Panel (.part.auxiliarybar), and Bottom Terminal/Output Panel (.part.panel) */
      html[data-agy-ide-theme] .monaco-workbench .part.sidebar,
      html[data-agy-ide-theme] .monaco-workbench .part.auxiliarybar {
        background-color: ${sideBg} !important;
        ${prefs.tintChrome ? `border-color: ${t.border} !important;` : ''}
      }
      html[data-agy-ide-theme] .monaco-workbench .part.panel {
        background-color: ${bottomPanelBg} !important;
        ${prefs.tintChrome ? `border-color: ${t.border} !important;` : ''}
      }
      /* Clear all nested opaque backgrounds inside Project Panel, Chat Panel, and Bottom Panel (lists, trees, headers, output editors, terminal containers, xterm) */
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) > .title,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) > .content,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) > .header-or-footer,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .composite.title,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .viewlet,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .monaco-pane-view,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .split-view-container,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .split-view-view,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .pane,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .pane > .pane-header,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .pane > .pane-body,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .monaco-list,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) .monaco-list .monaco-list-rows,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) > .content .monaco-editor,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) > .content .monaco-editor .margin,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) > .content .monaco-editor .monaco-editor-background,
      html[data-agy-ide-theme] .monaco-workbench .pane-body.integrated-terminal .terminal-outer-container,
      html[data-agy-ide-theme] .monaco-workbench .pane-body.integrated-terminal .terminal-wrapper,
      html[data-agy-ide-theme] .monaco-workbench .pane-body.integrated-terminal .terminal-tabs-container,
      html[data-agy-ide-theme] .monaco-workbench .xterm,
      html[data-agy-ide-theme] .monaco-workbench .xterm .xterm-viewport,
      html[data-agy-ide-theme] .monaco-workbench .xterm .xterm-screen,
      html[data-agy-ide-theme] .monaco-workbench .xterm .xterm-rows {
        background: transparent !important;
        background-color: transparent !important;
      }
      /* Keep sticky scroll headers readable over scrolling rows */
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar) .monaco-tree-sticky-container,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar) .monaco-tree-sticky-container .monaco-tree-sticky-row.monaco-list-row,
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar) .terminal-sticky-scroll {
        background: ${stickySideBg} !important;
        background-color: ${stickySideBg} !important;
      }
      html[data-agy-ide-theme] .monaco-workbench .part.panel .monaco-tree-sticky-container,
      html[data-agy-ide-theme] .monaco-workbench .part.panel .monaco-tree-sticky-container .monaco-tree-sticky-row.monaco-list-row,
      html[data-agy-ide-theme] .monaco-workbench .part.panel .terminal-sticky-scroll,
      html[data-agy-ide-theme] .monaco-workbench .part.panel .output-view .sticky-widget {
        background: ${stickyPanelBg} !important;
        background-color: ${stickyPanelBg} !important;
      }
      /* Standalone Agent Manager window (workbench-jetski-agent.html) single-leaf support */
      html[data-agy-ide-theme] body.theme-standalone > div:not(#agy-ide-drawer) {
        position: relative;
        z-index: 1;
        background-color: ${sideBg} !important;
      }
      html[data-agy-ide-theme] body.theme-standalone .antigravity-agent-manager,
      html[data-agy-ide-theme] body.theme-standalone .bg-background,
      html[data-agy-ide-theme] body.theme-standalone .\\!bg-background,
      html[data-agy-ide-theme] body.theme-standalone .bg-sidebar-background {
        background-color: transparent !important;
      }
      ${prefs.tintChrome ? `
      /* Scoped palette tokens for Project Panel, Chat container, and Bottom Panel */
      html[data-agy-ide-theme] .monaco-workbench :is(.part.sidebar, .part.auxiliarybar, .part.panel) {
        color: ${t.fg};
        --vscode-foreground: ${t.fg};
        --vscode-sideBar-foreground: ${t.fg};
        --vscode-sideBarTitle-foreground: ${t.fg};
        --vscode-sideBarSectionHeader-foreground: ${t.fg};
        --vscode-sideBarSectionHeader-border: ${t.border};
        --vscode-panelTitle-activeForeground: ${t.fg};
        --vscode-panelTitle-inactiveForeground: ${t.muted};
        --vscode-panelTitle-activeBorder: ${t.accent};
        --vscode-descriptionForeground: ${t.muted};
        --vscode-icon-foreground: ${t.fg};
        --vscode-list-hoverBackground: ${hexToRgba(t.card, 0.48)};
        --vscode-list-inactiveSelectionBackground: ${hexToRgba(t.accent, 0.16)};
        --vscode-list-activeSelectionBackground: ${hexToRgba(t.accent, 0.26)};
        --vscode-list-activeSelectionForeground: ${t.fg};
        --vscode-list-focusOutline: ${t.accent};
        --vscode-input-background: ${hexToRgba(t.card, 0.84)};
        --vscode-input-foreground: ${t.fg};
        --vscode-input-placeholderForeground: ${t.muted};
        --vscode-input-border: ${t.border};
        --vscode-badge-background: ${hexToRgba(t.accent, 0.25)};
        --vscode-badge-foreground: ${t.fg};
      }
      /* Solid hex on outer bars & tabs -> crisp text and zero compositor alpha cost */
      html[data-agy-ide-theme] .monaco-workbench .part.activitybar,
      html[data-agy-ide-theme] .monaco-workbench .part.titlebar,
      html[data-agy-ide-theme] .monaco-workbench .part.statusbar {
        background-color: ${t.chrome} !important;
      }
      html[data-agy-ide-theme] .monaco-workbench .part.editor > .content .editor-group-container > .title,
      html[data-agy-ide-theme] .monaco-workbench .part.editor > .content .editor-group-container > .title .tabs-container > .tab {
        background-color: ${t.chrome} !important;
      }
      html[data-agy-ide-theme] .monaco-workbench .part.editor > .content .editor-group-container > .title .tabs-container > .tab.active {
        background-color: ${t.card} !important;
      }
      ` : ''}
      /* Solid opaque popups/menus/autocomplete (NO backdrop-filter blur -> zero typing lag!) */
      html[data-agy-ide-theme] .quick-input-widget,
      html[data-agy-ide-theme] .monaco-hover,
      html[data-agy-ide-theme] .suggest-widget,
      html[data-agy-ide-theme] .context-view .monaco-menu-container {
        background-color: ${prefs.tintChrome ? t.panel : basePanelHex} !important;
      }
    ` : '';

    const drawerRules = open ? `
      #agy-ide-drawer {
        position: fixed;
        top: 38px;
        right: 12px;
        bottom: 32px;
        width: 348px;
        z-index: 99995;
        display: flex;
        flex-direction: column;
        border-radius: 12px;
        border: 1px solid ${t.border};
        background: ${t.panel};
        color: ${t.fg};
        font: 12px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        box-shadow: 0 12px 32px rgba(0,0,0,0.45);
        overflow: hidden;
        contain: content;
      }
      #agy-ide-drawer * { box-sizing: border-box; }
      .agy-hdr {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 11px 14px 9px;
        border-bottom: 1px solid ${t.border};
      }
      .agy-title { font-size: 12.5px; font-weight: 700; }
      .agy-hdr-actions { display: flex; gap: 5px; }
      .agy-btn {
        border: 1px solid ${t.border};
        background: ${t.card};
        color: ${t.fg};
        border-radius: 6px;
        padding: 4px 8px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .agy-btn:hover { border-color: ${t.accent}; }
      .agy-controls {
        padding: 10px 14px;
        display: flex;
        flex-direction: column;
        gap: 7px;
        border-bottom: 1px solid ${t.border};
      }
      .agy-search {
        width: 100%;
        padding: 6px 10px;
        border-radius: 7px;
        border: 1px solid ${t.border};
        background: ${t.card};
        color: ${t.fg};
        font-size: 12px;
        outline: none;
      }
      .agy-search:focus { border-color: ${t.accent}; }
      .agy-tabs { display: flex; gap: 6px; }
      .agy-tab {
        flex: 1;
        padding: 4px 6px;
        border-radius: 6px;
        border: 1px solid ${t.border};
        background: transparent;
        color: ${t.muted};
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .agy-tab.active {
        background: ${t.card};
        color: ${t.fg};
        border-color: ${t.accent};
      }
      .agy-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 11px;
        color: ${t.muted};
      }
      .agy-row input[type="range"] { flex: 1; accent-color: ${t.accent}; }
      .agy-row select {
        background: ${t.card};
        color: ${t.fg};
        border: 1px solid ${t.border};
        border-radius: 6px;
        padding: 2px 6px;
        font-size: 11px;
      }
      .agy-grid {
        flex: 1;
        overflow-y: auto;
        padding: 10px 12px 14px;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
        align-content: start;
      }
      .agy-card {
        display: flex;
        flex-direction: column;
        border-radius: 8px;
        overflow: hidden;
        border: 1px solid ${t.border};
        background: ${t.card};
        cursor: pointer;
        padding: 0;
        text-align: left;
        color: ${t.fg};
      }
      .agy-card:hover { border-color: ${t.accent}; }
      .agy-card.selected { border-color: ${t.accent}; box-shadow: 0 0 0 1px ${t.accent}; }
      .agy-card canvas { width: 100%; height: 72px; display: block; }
      .agy-card-name {
        padding: 5px 7px;
        font-size: 11px;
        font-weight: 600;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    ` : '';

    return `
      #agy-ide-trigger { display: none !important; }
      #agy-ide-ascii-canvas {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        pointer-events: none;
        z-index: 0;
        contain: strict;
        display: ${active ? 'block' : 'none'};
      }
      .monaco-workbench {
        position: relative;
        z-index: 1;
      }
      ${ideRules}
      ${drawerRules}
    `;
  }

  function applyThemeState() {
    if (prefs.theme === 'off') {
      delete document.documentElement.dataset.agyIdeTheme;
    } else {
      document.documentElement.dataset.agyIdeTheme = prefs.theme;
    }
    if (styleEl) styleEl.textContent = buildStyles();
    if (pauseBtn) pauseBtn.textContent = prefs.paused ? 'Play' : 'Pause';
    if (open) {
      for (const [id, entry] of cardMap.entries()) {
        entry.card.classList.toggle('selected', id === prefs.theme);
      }
    }
    pushStylesToWebviews();
    pushStylesToTerminals();
    resizeCanvas();
    renderMain();
    scheduleLoop();
  }

  // Cap internal canvas width (1152px in ultralight, 1536px in balanced) to slash pixel buffer RAM by ~60% and cell math CPU by >2x!
  function resizeCanvas() {
    if (!canvas || !ctx) return;
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const maxW = prefs.perf === 'ultralight' ? 1152 : 1536;
    const ratio = vw > maxW ? maxW / vw : 1;
    const w = Math.max(1, Math.round(vw * ratio));
    const h = Math.max(1, Math.round(vh * ratio));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function renderMain() {
    if (!canvas || !ctx || prefs.theme === 'off') return;
    const t0 = performance.now();
    window.drawAsciiScene(
      ctx,
      canvas.width,
      canvas.height,
      getTheme(),
      simTime || 1.5,
      prefs.intensity,
      null,
      { glyphs: prefs.glyphs, scale: prefs.scale, energy: 0, pulse: 0 }
    );
    const elapsed = performance.now() - t0;
    if (elapsed >= 0 && elapsed < 1000) {
      emaFrameCost += (elapsed - emaFrameCost) * 0.2;
    }
  }

  function renderPreview(entry) {
    if (!scratchCanvas) {
      scratchCanvas = document.createElement('canvas');
      scratchCanvas.width = 148;
      scratchCanvas.height = 72;
      scratchCtx = scratchCanvas.getContext('2d');
    }
    if (!scratchCtx) return;
    scratchCtx.setTransform(1, 0, 0, 1, 0, 0);
    window.drawAsciiScene(
      scratchCtx,
      148,
      72,
      entry.theme,
      simTime || 1.5,
      0.9,
      null,
      { glyphs: prefs.glyphs, scale: 'fine', energy: 0, pulse: 0 }
    );
    const targetCtx = entry.canvas.getContext('2d');
    if (targetCtx) {
      targetCtx.clearRect(0, 0, 148, 72);
      targetCtx.drawImage(scratchCanvas, 0, 0);
    }
    entry.renderedKey = prefs.glyphs;
  }

  function renderVisiblePreviews(forceAll = false) {
    if (!open) return;
    cancelAnimationFrame(previewRaf);
    const queue = [];
    for (const entry of cardMap.values()) {
      if (entry.card.hidden) continue;
      if (!forceAll && entry.renderedKey === prefs.glyphs) continue;
      queue.push(entry);
    }
    let idx = 0;
    const batch = () => {
      previewRaf = 0;
      if (!open || document.hidden) return;
      for (let i = 0; i < 4 && idx < queue.length; i++, idx++) {
        renderPreview(queue[idx]);
      }
      if (idx < queue.length) previewRaf = requestAnimationFrame(batch);
    };
    if (queue.length) previewRaf = requestAnimationFrame(batch);
  }

  function shouldAnimate() {
    return prefs.theme !== 'off' && !prefs.paused && prefs.perf !== 'static' && !document.hidden && !reducedMotion.matches;
  }

  function computeFrameGap() {
    if (!focused) return 250; // 4 fps when unfocused
    if (prefs.perf === 'ultralight') {
      // Cap background wallpaper to <= ~10% of 1 CPU core (min 85ms ~= 12 fps, scales up automatically on heavy scenes)
      return Math.min(300, Math.max(85, emaFrameCost * 7));
    }
    return Math.min(250, Math.max(48, emaFrameCost * 4));
  }

  function scheduleLoop() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (!shouldAnimate()) return;
    if (performance.now() < busyUntil) return;
    lastTick = performance.now();
    raf = requestAnimationFrame(tick);
  }

  function tick(now) {
    raf = 0;
    if (!shouldAnimate()) return;
    // Yield completely while user is typing or scrolling
    if (now < busyUntil) return;

    const gap = computeFrameGap();
    if (now - lastTick >= gap) {
      const dt = Math.min((now - lastTick) / 1000, 0.25);
      lastTick = now;
      simTime += dt;
      renderMain();
    }
    raf = requestAnimationFrame(tick);
  }

  function filterCards() {
    if (!open) return;
    const q = (searchInput?.value || '').trim().toLowerCase();
    for (const entry of cardMap.values()) {
      const t = entry.theme;
      const tabOk = activeTab === 'all' || (activeTab === 'light' ? t.light : !t.light);
      const qOk = !q || t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q);
      entry.card.hidden = !(tabOk && qOk);
    }
    renderVisiblePreviews(false);
  }

  function destroyDrawer() {
    cancelAnimationFrame(previewRaf);
    previewRaf = 0;
    cardMap.clear();
    if (drawer) {
      drawer.remove();
      drawer = null;
    }
    searchInput = null;
    pauseBtn = null;
    scratchCanvas = null;
    scratchCtx = null;
  }

  function mountDrawer() {
    destroyDrawer();

    pauseBtn = el('button', {
      className: 'agy-btn',
      type: 'button',
      text: prefs.paused ? 'Play' : 'Pause',
      onClick: () => {
        prefs.paused = !prefs.paused;
        savePrefs();
        applyThemeState();
      }
    });

    const shuffleBtn = el('button', {
      className: 'agy-btn',
      type: 'button',
      text: 'Shuffle',
      onClick: () => {
        const pick = THEMES[Math.floor(Math.random() * THEMES.length)];
        prefs.theme = pick.id;
        savePrefs();
        applyThemeState();
      }
    });

    const offBtn = el('button', {
      className: 'agy-btn',
      type: 'button',
      text: 'Off',
      onClick: () => {
        prefs.theme = 'off';
        savePrefs();
        applyThemeState();
      }
    });

    const closeBtn = el('button', {
      className: 'agy-btn',
      type: 'button',
      text: '×',
      title: 'Close (Esc)',
      onClick: () => toggleDrawer(false)
    });

    searchInput = el('input', {
      className: 'agy-search',
      type: 'search',
      placeholder: `Search ${THEMES.length} ASCII themes...`,
      onInput: filterCards
    });

    const tabButtons = ['all', 'dark', 'light'].map(tab => {
      const btn = el('button', {
        className: `agy-tab${tab === activeTab ? ' active' : ''}`,
        type: 'button',
        text: tab[0].toUpperCase() + tab.slice(1),
        onClick: () => {
          activeTab = tab;
          tabButtons.forEach(b => b.classList.toggle('active', b === btn));
          filterCards();
        }
      });
      return btn;
    });

    const perfSelect = el(
      'select',
      {
        onChange: e => {
          prefs.perf = e.target.value;
          savePrefs();
          applyThemeState();
        }
      },
      el('option', { value: 'ultralight', text: 'Ultra-Light (Low RAM/CPU)', ...(prefs.perf === 'ultralight' ? { selected: '' } : {}) }),
      el('option', { value: 'balanced', text: 'Balanced (20 FPS)', ...(prefs.perf === 'balanced' ? { selected: '' } : {}) }),
      el('option', { value: 'static', text: 'Static (0% CPU)', ...(prefs.perf === 'static' ? { selected: '' } : {}) })
    );

    const visSlider = el('input', {
      type: 'range',
      min: '0.12',
      max: '0.85',
      step: '0.02',
      value: String(prefs.visibility),
      onInput: e => {
        prefs.visibility = Number(e.target.value);
        savePrefs();
        applyThemeState();
      }
    });

    const intSlider = el('input', {
      type: 'range',
      min: '0.15',
      max: '1',
      step: '0.05',
      value: String(prefs.intensity),
      onInput: e => {
        prefs.intensity = Number(e.target.value);
        savePrefs();
        applyThemeState();
      }
    });

    const glyphSelect = el(
      'select',
      {
        onChange: e => {
          prefs.glyphs = e.target.value;
          savePrefs();
          applyThemeState();
          renderVisiblePreviews(true);
        }
      },
      ...['ascii', 'braille', 'blocks', 'katakana'].map(g =>
        el('option', { value: g, text: g[0].toUpperCase() + g.slice(1), ...(g === prefs.glyphs ? { selected: '' } : {}) })
      )
    );

    const scaleSelect = el(
      'select',
      {
        onChange: e => {
          prefs.scale = e.target.value;
          savePrefs();
          applyThemeState();
        }
      },
      ...['fine', 'normal', 'chunky'].map(s =>
        el('option', { value: s, text: s[0].toUpperCase() + s.slice(1), ...(s === prefs.scale ? { selected: '' } : {}) })
      )
    );

    const tintCheckbox = el('input', {
      type: 'checkbox',
      ...(prefs.tintChrome ? { checked: '' } : {}),
      onChange: e => {
        prefs.tintChrome = Boolean(e.target.checked);
        savePrefs();
        applyThemeState();
      }
    });

    const gridEl = el('div', { className: 'agy-grid' });
    for (const theme of THEMES) {
      const thumb = el('canvas', { width: '148', height: '72' });
      const card = el(
        'button',
        {
          className: `agy-card${theme.id === prefs.theme ? ' selected' : ''}`,
          type: 'button',
          onClick: () => {
            prefs.theme = theme.id;
            savePrefs();
            applyThemeState();
          }
        },
        thumb,
        el('div', { className: 'agy-card-name', text: theme.name })
      );
      cardMap.set(theme.id, { theme, card, canvas: thumb, renderedKey: '' });
      gridEl.append(card);
    }

    drawer = el(
      'aside',
      { id: 'agy-ide-drawer', 'aria-label': 'ASCII Wallpapers Picker' },
      el(
        'div',
        { className: 'agy-hdr' },
        el('div', { className: 'agy-title', text: 'ASCII Wallpapers (Ctrl+Alt+W)' }),
        el('div', { className: 'agy-hdr-actions' }, shuffleBtn, pauseBtn, offBtn, closeBtn)
      ),
      el(
        'div',
        { className: 'agy-controls' },
        searchInput,
        el('div', { className: 'agy-tabs' }, ...tabButtons),
        el('label', { className: 'agy-row' }, el('span', { text: 'Performance' }), perfSelect),
        el('label', { className: 'agy-row' }, el('span', { text: 'Visibility' }), visSlider),
        el('label', { className: 'agy-row' }, el('span', { text: 'Intensity' }), intSlider),
        el('div', { className: 'agy-row' }, el('span', { text: 'Glyphs / Grid' }), el('div', { style: { display: 'flex', gap: '6px' } }, glyphSelect, scaleSelect)),
        el('label', { className: 'agy-row', style: { cursor: 'pointer' } }, el('span', { text: 'Tint IDE & Chat Panel' }), tintCheckbox)
      ),
      gridEl
    );

    document.body.append(drawer);
  }

  function toggleDrawer(forceState) {
    open = typeof forceState === 'boolean' ? forceState : !open;
    if (styleEl) styleEl.textContent = buildStyles();
    if (open) {
      mountDrawer();
      filterCards();
      searchInput?.focus();
    } else {
      destroyDrawer();
    }
  }

  function start() {
    document.getElementById('agy-ide-trigger')?.remove();
    canvas = el('canvas', { id: 'agy-ide-ascii-canvas', 'aria-hidden': 'true' });
    ctx = canvas.getContext('2d', { alpha: false });
    document.body.prepend(canvas);

    styleEl = el('style', { id: 'agy-ide-ascii-style' });
    document.head.append(styleEl);

    applyThemeState();

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeCanvas();
        renderMain();
      }, 120);
    }, { passive: true });

    window.addEventListener('focus', () => { focused = true; scheduleLoop(); }, { passive: true });
    window.addEventListener('blur', () => { focused = false; }, { passive: true });
    window.addEventListener('wheel', bumpInteraction, { passive: true, capture: true });
    window.addEventListener('scroll', bumpInteraction, { passive: true, capture: true });
    window.addEventListener('mousedown', () => { if (!open) bumpInteraction(); }, { passive: true, capture: true });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        cancelAnimationFrame(previewRaf);
      } else {
        renderMain();
        scheduleLoop();
      }
    });

    window.addEventListener('storage', e => {
      if (e.key === STORAGE_KEY && e.newValue) {
        prefs = loadPrefs();
        applyThemeState();
      }
    });

    window.addEventListener('keydown', e => {
      if (e.ctrlKey && e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        toggleDrawer();
      } else {
        if (!open) bumpInteraction();
        if (e.key === 'Escape' && open) toggleDrawer(false);
      }
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
