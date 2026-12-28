#!/usr/bin/env node
/**
 * Zero-dependency offline self-contained 2D + 3D preview generator & safe browser launcher (`open-preview.mjs`).
 *
 * Generates `<stem>.preview.html` that opens directly via `file://` or double-click with ZERO CORS errors
 * and ZERO background server processes:
 *   - Tab 1: Inline sanitized 2D architectural blueprint (`<stem>.preview.svg`) + Chinese room dimensions table.
 *   - Tab 2: Interactive 3D Warm-Ivory controller (`<ha-3d-home-card>`) with base64-inlined `.glb`,
 *            XSS-escaped inline module bundle, mock `hass` light/curtain toggles, and 00:00-24:00 sunset slider.
 *   - Launches system default browser via argument-array `spawn` (zero shell string concatenation).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compileNormalizedToGlb } from './compile-glb.mjs';
import { validateFloorplanFile } from './validate-floorplan.mjs';
import { renderPreviewSvg } from './render-preview-svg.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function escapeHtmlText(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function serializeJsonForInlineScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Escape `</script` (case-insensitive) inside inline JS module source so no string literal
 * can ever prematurely terminate `<script type="module">`.
 */
export function escapeJsModuleForInlineScript(jsSource) {
  return String(jsSource ?? '')
    .replace(/<\/script/gi, '<\\/script')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Probe local `ha-3d-home-card.js` single-file ESM bundle across standard locations.
 */
export function probeLocalCardBundle(explicitCardJsPath = null, cwd = process.cwd()) {
  if (explicitCardJsPath) {
    const resolved = path.resolve(explicitCardJsPath);
    return fs.existsSync(resolved) ? resolved : null;
  }
  const candidates = [
    path.resolve(cwd, 'ha-3d-home-card.js'),
    path.resolve(cwd, '../ha-3d-home-card.js'),
    path.resolve(cwd, 'dist/ha-3d-home-card.js'),
    path.resolve(__dirname, '../ha-3d-home-card.js'),
    path.resolve(__dirname, '../../../dist/ha-3d-home-card.js')
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

export function isCiEnvironment(env = process.env) {
  const isTruthy = (v) => Boolean(v && v !== '0' && v !== 'false');
  return (
    isTruthy(env.CI) ||
    isTruthy(env.GITHUB_ACTIONS) ||
    isTruthy(env.GITLAB_CI) ||
    isTruthy(env.JENKINS_URL) ||
    isTruthy(env.BUILDKITE)
  );
}

/**
 * Launch default system browser safely using argument-array `execFile`/`spawn` (NO shell or cmd.exe parsing).
 * On Windows, invokes `rundll32.exe url.dll,FileProtocolHandler <htmlPath>` directly so `&` in paths is 100% inert.
 * Gracefully degrades without throwing if no GUI browser opener is available.
 */
export function launchBrowserSafely(htmlPath, options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const resolvedHtml = platform === 'win32' && /^[a-zA-Z]:\\/.test(String(htmlPath))
    ? String(htmlPath)
    : path.resolve(htmlPath);

  if (options.noOpen || isCiEnvironment(env)) {
    return { opened: false, reason: options.noOpen ? 'no-open' : 'ci-env', command: null, args: [] };
  }
  if (platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
    return { opened: false, reason: 'headless-linux', command: null, args: [] };
  }

  if (platform === 'win32') {
    const cmd = 'rundll32.exe';
    const args = ['url.dll,FileProtocolHandler', resolvedHtml];
    const runExecFile = options.execFileFn || execFile;
    try {
      const child = runExecFile(cmd, args, { windowsHide: true }, () => {
        // Ignore async opener callback errors on minimal Windows servers
      });
      child?.on?.('error', () => {});
      child?.unref?.();
      return { opened: true, reason: 'spawned', command: cmd, args };
    } catch {
      return { opened: false, reason: 'spawn-error', command: cmd, args };
    }
  }

  const cmd = platform === 'darwin' ? 'open' : 'xdg-open';
  const args = [resolvedHtml];
  const runSpawn = options.spawnFn || spawn;

  try {
    const child = runSpawn(cmd, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child?.on?.('error', () => {
      // Gracefully ignore missing browser opener binary on minimal systems
    });
    child?.unref?.();
    return { opened: true, reason: 'spawned', command: cmd, args };
  } catch {
    return { opened: false, reason: 'spawn-error', command: cmd, args };
  }
}

function sanitizeInlineSvg(svgContent) {
  const raw = String(svgContent ?? '');
  return raw
    .replace(/^\uFEFF?\s*<\?xml[^>]*\?>\s*/i, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .trim();
}

/**
 * Build a 100% offline self-contained `<stem>.preview.html` string.
 */
export function buildPreviewHtml(opts) {
  const {
    title = '我的三维家 · 本地预览',
    svgContent = '',
    glbBuffer = null,
    metadata = null,
    rooms = [],
    totalAreaM2 = 0,
    autoFixes = [],
    cardJsSource = null
  } = opts;

  const safeTitle = escapeHtmlText(title);
  const cleanSvg = sanitizeInlineSvg(svgContent);
  const effectiveRooms =
    Array.isArray(rooms) && rooms.length > 0
      ? rooms
      : Array.isArray(metadata?.rooms)
        ? metadata.rooms
        : [];
  const computedArea =
    totalAreaM2 > 0
      ? Number(totalAreaM2).toFixed(1)
      : effectiveRooms.reduce((acc, r) => acc + (Number(r.area) || 0), 0).toFixed(1);

  const roomChipsHtml = effectiveRooms
    .map((r) => {
      const rName = escapeHtmlText(r.name || r.id || '房间');
      const rArea = Number(r.area || 0).toFixed(1);
      return `<span class="room-chip">${rName} <strong>${rArea}㎡</strong></span>`;
    })
    .join('');

  const autoFixBadgeHtml =
    Array.isArray(autoFixes) && autoFixes.length > 0
      ? `<span class="autofix-pill" title="${escapeHtmlText(autoFixes.map((f) => f.message).join('；'))}">已自动微调 ${autoFixes.length} 处小偏差</span>`
      : '';

  const has3dBundle = Boolean(cardJsSource && glbBuffer && glbBuffer.length > 0);
  const glbBase64 = has3dBundle ? Buffer.from(glbBuffer).toString('base64') : '';

  const previewPayload = has3dBundle
    ? {
        title: String(title || '我的三维家'),
        modelDataUri: `data:model/gltf-binary;base64,${glbBase64}`,
        lights: (metadata?.lights || []).map((l, idx) => ({
          slotId: String(l.id || `light_${idx}`),
          entityId: `light.demo_slot_${idx}`,
          name: String(l.name || l.id || `灯光 ${idx + 1}`),
          kelvin: Number(l.kelvin) || 3000,
          roomId: String(l.roomId || l.room || ''),
          defaultOn: idx < 2
        })),
        curtains: (metadata?.curtains || []).map((c, idx) => ({
          slotId: String(c.id || `curtain_${idx}`),
          entityId: `cover.demo_slot_${idx}`,
          name: String(c.name || c.id || `窗帘 ${idx + 1}`),
          position: Math.round(Number(c.openFraction ?? c.open_fraction ?? 0.65) * 100)
        }))
      }
    : null;

  const view3dHtml = has3dBundle
    ? `
      <div class="toolbar-3d" data-testid="preview-3d-toolbar">
        <div class="solar-ctrl">
          <span class="ctrl-label">昼夜光影体验</span>
          <input id="preview-solar-slider" data-testid="preview-solar-slider" type="range" min="0" max="1439" value="750" aria-label="昼夜日照时间滑条" />
          <span id="preview-time-label" data-testid="preview-time-label" class="time-readout">12:30 · 正午暖阳</span>
        </div>
        <div class="quick-btns">
          <button type="button" class="mini-btn" data-time-preset="750">正午 12:30</button>
          <button type="button" class="mini-btn" data-time-preset="1095">日落 18:15</button>
          <button type="button" class="mini-btn" data-time-preset="1320">夜间 22:00</button>
          <button type="button" class="mini-btn accent" id="btn-all-lights-on" data-testid="preview-lights-all-on">全屋开灯</button>
          <button type="button" class="mini-btn" id="btn-all-lights-off" data-testid="preview-lights-all-off">全屋关灯</button>
        </div>
      </div>
      <div class="card-stage-host">
        <ha-3d-home-card id="preview-card"></ha-3d-home-card>
      </div>`
    : `
      <div class="missing-card-box" data-testid="preview-3d-missing-card">
        <h3>已生成 2D 户型蓝图（尚未下载本地 3D 卡片包）</h3>
        <p>你可以先在「1. 核对平面房间与尺寸 (2D 蓝图)」确认每个房间的长宽、门窗和家具位置；如需在本地体验 3D 点灯交互，让 AI 自动下载单文件卡片即可：</p>
        <pre>curl -fsSL -L https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js -o ha-3d-home-card.js</pre>
      </div>`;

  const inlineModuleScripts = has3dBundle
    ? `
  <script type="module">
${escapeJsModuleForInlineScript(cardJsSource)}
  </script>
  <script type="module">
    const PAYLOAD = ${serializeJsonForInlineScript(previewPayload)};
    const BASE_DATE_UTC_MS = Date.UTC(2026, 4, 15, -8, 0, 0);
    let minutesOfDay = 750;
    let cardMounted = false;

    const entityStates = {
      'weather.demo_home': {
        state: 'sunny',
        attributes: { temperature: 24.6, humidity: 48, cloud_coverage: 8 }
      },
      'sensor.demo_indoor_temp': {
        state: '24.2',
        attributes: { unit_of_measurement: '°C' }
      },
      'sensor.demo_indoor_humidity': {
        state: '49',
        attributes: { unit_of_measurement: '%' }
      }
    };

    const bindings = {
      lights: {},
      switches: {},
      curtains: {},
      climates: {},
      sensors: {
        temperature: 'sensor.demo_indoor_temp',
        humidity: 'sensor.demo_indoor_humidity'
      }
    };

    for (const l of PAYLOAD.lights) {
      bindings.lights[l.slotId] = { entity: l.entityId, name: l.name };
      entityStates[l.entityId] = {
        state: l.defaultOn ? 'on' : 'off',
        attributes: {
          friendly_name: l.name,
          brightness: 235,
          color_temp_kelvin: l.kelvin,
          min_color_temp_kelvin: 2700,
          max_color_temp_kelvin: 6200,
          supported_color_modes: ['color_temp']
        }
      };
    }

    for (const c of PAYLOAD.curtains) {
      bindings.curtains[c.slotId] = { entity: c.entityId, name: c.name };
      entityStates[c.entityId] = {
        state: c.position > 0 ? 'open' : 'closed',
        attributes: {
          friendly_name: c.name,
          current_position: c.position,
          supported_features: 15
        }
      };
    }

    function formatTimeLabel(mins) {
      const h = Math.floor(mins / 60) % 24;
      const m = Math.floor(mins % 60);
      const hhmm = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
      const phase = mins < 360 || mins >= 1170 ? '静谧柔夜' : mins >= 1035 ? '日落余晖' : mins < 540 ? '晨光漫射' : '正午暖阳';
      return hhmm + ' · ' + phase;
    }

    function buildMockHass() {
      return {
        __isDemoMock: true,
        connected: true,
        themes: { darkMode: false },
        config: { latitude: 31.2, longitude: 120.0 },
        states: { ...entityStates },
        callService: async (domain, service, data = {}) => {
          const rawIds = Array.isArray(data.entity_id) ? data.entity_id : [data.entity_id];
          for (const entityId of rawIds) {
            if (!entityId || !entityStates[entityId]) continue;
            const cur = entityStates[entityId];
            const nextAttrs = { ...(cur.attributes || {}) };
            let nextState = cur.state;

            if (domain === 'light' || domain === 'switch') {
              if (service === 'turn_off') nextState = 'off';
              else if (service === 'turn_on') {
                nextState = 'on';
                if (Number.isFinite(data.brightness)) nextAttrs.brightness = data.brightness;
                else if (!Number.isFinite(nextAttrs.brightness)) nextAttrs.brightness = 235;
                if (Number.isFinite(data.color_temp_kelvin)) nextAttrs.color_temp_kelvin = data.color_temp_kelvin;
              } else if (service === 'toggle') {
                nextState = cur.state === 'on' ? 'off' : 'on';
              }
            } else if (domain === 'cover') {
              if (service === 'open_cover') {
                nextState = 'open';
                nextAttrs.current_position = 100;
              } else if (service === 'close_cover') {
                nextState = 'closed';
                nextAttrs.current_position = 0;
              } else if (service === 'set_cover_position' && Number.isFinite(data.position)) {
                nextState = data.position > 0 ? 'open' : 'closed';
                nextAttrs.current_position = data.position;
              }
            }

            entityStates[entityId] = { ...cur, state: nextState, attributes: nextAttrs };
          }
          pushHassToCard();
        }
      };
    }

    function pushHassToCard() {
      const card = document.getElementById('preview-card');
      if (!card || !cardMounted) return;
      const simMs = BASE_DATE_UTC_MS + minutesOfDay * 60000;
      card.hass = buildMockHass();
      card.setSimulatedTime(simMs);
    }

    function ensureCardMounted() {
      const card = document.getElementById('preview-card');
      if (!card) return;
      if (!cardMounted) {
        cardMounted = true;
        card.setConfig({
          title: PAYLOAD.title,
          model_url: PAYLOAD.modelDataUri,
          default_camera: 'top',
          theme: 'warm-ivory',
          weather_entity: 'weather.demo_home',
          bindings
        });
        pushHassToCard();
      } else {
        card.getViewer?.()?.setActive(true);
      }
    }

    function setMinutesOfDay(mins) {
      minutesOfDay = Math.max(0, Math.min(1439, Math.round(Number(mins) || 0)));
      const slider = document.getElementById('preview-solar-slider');
      const label = document.getElementById('preview-time-label');
      if (slider) slider.value = String(minutesOfDay);
      if (label) label.textContent = formatTimeLabel(minutesOfDay);
      pushHassToCard();
    }

    function turnAllLights(turnOn) {
      for (const l of PAYLOAD.lights) {
        const cur = entityStates[l.entityId];
        if (!cur) continue;
        entityStates[l.entityId] = {
          ...cur,
          state: turnOn ? 'on' : 'off',
          attributes: { ...(cur.attributes || {}), brightness: 242 }
        };
      }
      pushHassToCard();
    }

    const sliderEl = document.getElementById('preview-solar-slider');
    if (sliderEl) {
      sliderEl.addEventListener('input', (e) => setMinutesOfDay(e.target.value));
    }
    for (const btn of document.querySelectorAll('[data-time-preset]')) {
      btn.addEventListener('click', () => setMinutesOfDay(Number(btn.dataset.timePreset)));
    }
    document.getElementById('btn-all-lights-on')?.addEventListener('click', () => turnAllLights(true));
    document.getElementById('btn-all-lights-off')?.addEventListener('click', () => turnAllLights(false));

    window.__ha3dPreviewOnEnter3D = () => {
      ensureCardMounted();
    };
    window.__ha3dPreviewOnLeave3D = () => {
      const card = document.getElementById('preview-card');
      card?.getViewer?.()?.setActive(false);
    };
    window.__ha3dPreview = {
      setView: (v) => window.__ha3dSwitchPreviewTab?.(v),
      setMinutesOfDay,
      turnAllLights
    };
  </script>`
    : `
  <script>
    window.__ha3dPreview = {
      setView: (v) => window.__ha3dSwitchPreviewTab?.(v)
    };
  </script>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="icon" href="data:," />
  <title>${safeTitle} · 2D+3D 离线核对预览</title>
  <style>
    :root {
      --bg: #f6f0e6;
      --surface: #fffdf9;
      --border: #e2d8c8;
      --text: #2d3632;
      --muted: #6c6459;
      --accent: #b87333;
      --accent-soft: #f5e6d3;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    }
    .top-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 20px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      box-shadow: 0 2px 10px rgba(72, 56, 38, 0.04);
    }
    .view-tabs {
      display: inline-flex;
      gap: 6px;
      padding: 4px;
      background: #efe7da;
      border-radius: 999px;
    }
    .tab-btn {
      border: 0;
      background: transparent;
      color: var(--muted);
      font-size: 13.5px;
      font-weight: 600;
      padding: 8px 16px;
      border-radius: 999px;
      cursor: pointer;
      transition: background 0.16s, color 0.16s;
    }
    .tab-btn[aria-selected="true"] {
      background: var(--surface);
      color: var(--text);
      box-shadow: 0 1px 4px rgba(55, 42, 28, 0.1);
    }
    .summary-zone {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 4px;
      max-width: 100%;
    }
    .room-strip {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: 6px;
      font-size: 12px;
      color: var(--muted);
    }
    .room-chip {
      background: #f3ece0;
      padding: 2px 8px;
      border-radius: 6px;
      color: #463f36;
    }
    .autofix-pill {
      background: #e7f3ec;
      color: #246847;
      padding: 2px 8px;
      border-radius: 6px;
      font-weight: 600;
    }
    .feedback-tip {
      font-size: 12.5px;
      color: var(--accent);
      font-weight: 500;
    }
    .main-stage {
      max-width: 1380px;
      margin: 0 auto;
      padding: 14px 20px 20px;
    }
    .blueprint-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 12px;
      display: flex;
      justify-content: center;
      align-items: center;
      box-shadow: 0 6px 22px rgba(72, 56, 38, 0.05);
    }
    .blueprint-card svg {
      width: auto;
      height: calc(100vh - 150px);
      min-height: 480px;
      max-height: 820px;
      max-width: 100%;
      display: block;
    }
    .toolbar-3d {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 16px;
      margin-bottom: 10px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
    }
    .solar-ctrl {
      display: flex;
      align-items: center;
      gap: 10px;
      flex: 1;
      min-width: 260px;
    }
    .ctrl-label {
      font-size: 13px;
      font-weight: 600;
      color: var(--text);
      white-space: nowrap;
    }
    .solar-ctrl input[type="range"] {
      flex: 1;
      max-width: 300px;
      accent-color: var(--accent);
      cursor: pointer;
    }
    .time-readout {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--accent);
      min-width: 108px;
    }
    .quick-btns {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .mini-btn {
      border: 1px solid var(--border);
      background: #faf5ec;
      color: #453d34;
      padding: 5px 11px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .mini-btn.accent {
      background: var(--accent-soft);
      border-color: #dec09e;
      color: #7d4918;
    }
    .card-stage-host {
      max-width: 1340px;
      margin: 0 auto;
    }
    .missing-card-box {
      max-width: 720px;
      margin: 40px auto;
      padding: 24px 28px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      line-height: 1.65;
    }
    .missing-card-box pre {
      background: #2b2723;
      color: #f7efe2;
      padding: 12px 14px;
      border-radius: 10px;
      overflow-x: auto;
      font-size: 12.5px;
    }
    [hidden] { display: none !important; }
  </style>
</head>
<body>
  <header class="top-bar">
    <div class="view-tabs" role="tablist">
      <button type="button" id="btn-view-2d" data-testid="tab-view-2d" class="tab-btn" role="tab" aria-selected="true">1. 核对平面房间与尺寸 (2D 蓝图)</button>
      <button type="button" id="btn-view-3d" data-testid="tab-view-3d" class="tab-btn" role="tab" aria-selected="false">2. 抢先体验 3D 暖米白遥控器（可点灯/切日落）</button>
    </div>
    <div class="summary-zone" data-testid="preview-room-summary">
      <div class="room-strip">
        <span>共 <strong>${effectiveRooms.length}</strong> 个空间 · 总计 <strong>${escapeHtmlText(computedArea)} m²</strong></span>
        ${roomChipsHtml}
        ${autoFixBadgeHtml}
      </div>
      <div class="feedback-tip">哪里尺寸、门窗或家具位置不对，直接切回聊天框用大白话告诉 AI 修改即可</div>
    </div>
  </header>

  <main class="main-stage">
    <section id="panel-view-2d" data-testid="panel-view-2d">
      <div class="blueprint-card" data-testid="preview-2d-stage">
        ${cleanSvg}
      </div>
    </section>

    <section id="panel-view-3d" data-testid="panel-view-3d" hidden>
      ${view3dHtml}
    </section>
  </main>

  <script>
    (function () {
      const btn2d = document.getElementById('btn-view-2d');
      const btn3d = document.getElementById('btn-view-3d');
      const panel2d = document.getElementById('panel-view-2d');
      const panel3d = document.getElementById('panel-view-3d');

      function switchTab(mode) {
        const is3d = mode === '3d';
        btn2d.setAttribute('aria-selected', String(!is3d));
        btn3d.setAttribute('aria-selected', String(is3d));
        panel2d.hidden = is3d;
        panel3d.hidden = !is3d;
        if (is3d) {
          if (typeof window.__ha3dPreviewOnEnter3D === 'function') {
            window.__ha3dPreviewOnEnter3D();
          }
        } else if (typeof window.__ha3dPreviewOnLeave3D === 'function') {
          window.__ha3dPreviewOnLeave3D();
        }
      }

      btn2d.addEventListener('click', () => switchTab('2d'));
      btn3d.addEventListener('click', () => switchTab('3d'));
      window.__ha3dSwitchPreviewTab = switchTab;
    })();
  </script>
${inlineModuleScripts}
</body>
</html>
`;
}

/**
 * Write `<stem>.preview.html` to `outDir` and optionally launch default browser.
 */
export function generateAndOpenPreview(opts) {
  const {
    outDir,
    stem = 'floorplan',
    title = '我的三维家',
    svgContent,
    svgPath,
    glbBuffer,
    glbPath,
    metadata = null,
    rooms = [],
    totalAreaM2 = 0,
    autoFixes = [],
    cardJsPath = null,
    noOpen = false
  } = opts;

  const resolvedOutDir = path.resolve(outDir);
  fs.mkdirSync(resolvedOutDir, { recursive: true });

  const effectiveSvg =
    typeof svgContent === 'string' && svgContent.length > 0
      ? svgContent
      : svgPath && fs.existsSync(svgPath)
        ? fs.readFileSync(svgPath, 'utf8')
        : '';

  const effectiveGlb =
    glbBuffer && glbBuffer.length > 0
      ? glbBuffer
      : glbPath && fs.existsSync(glbPath)
        ? fs.readFileSync(glbPath)
        : null;

  const detectedCardPath = probeLocalCardBundle(cardJsPath);
  const cardJsSource =
    detectedCardPath && fs.existsSync(detectedCardPath)
      ? fs.readFileSync(detectedCardPath, 'utf8')
      : null;

  const html = buildPreviewHtml({
    title,
    svgContent: effectiveSvg,
    glbBuffer: effectiveGlb,
    metadata,
    rooms,
    totalAreaM2,
    autoFixes,
    cardJsSource
  });

  const htmlPath = path.join(resolvedOutDir, `${stem}.preview.html`);
  fs.writeFileSync(htmlPath, html, 'utf8');

  const launchResult = launchBrowserSafely(htmlPath, { noOpen });

  return {
    htmlPath,
    cardBundled: Boolean(cardJsSource && effectiveGlb),
    cardJsPath: detectedCardPath,
    browserOpened: launchResult.opened,
    launchReason: launchResult.reason
  };
}

function runCli() {
  const args = process.argv.slice(2);
  let target = null;
  let stem = null;
  let cardJsPath = null;
  let noOpen = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--stem' && args[i + 1]) stem = args[++i];
    else if (a === '--card-js' && args[i + 1]) cardJsPath = args[++i];
    else if (a === '--no-open') noOpen = true;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node open-preview.mjs <floorplan.json | preview.html | build-dir> [--stem <name>] [--card-js <path>] [--no-open]');
      process.exit(0);
    } else if (!a.startsWith('-') && !target) {
      target = a;
    }
  }

  if (!target) {
    console.error('错误: 请指定 <preview.html>、<floorplan.json> 或构建输出目录。');
    process.exit(2);
  }

  const resolved = path.resolve(target);
  if (!fs.existsSync(resolved)) {
    console.error(`错误: 找不到目标路径 ${resolved}`);
    process.exit(2);
  }

  const stat = fs.statSync(resolved);
  if (stat.isFile() && resolved.endsWith('.html')) {
    const res = launchBrowserSafely(resolved, { noOpen });
    console.log(`[open-preview] 预览页: ${resolved}${res.opened ? ' (已打开默认浏览器)' : ''}`);
    return;
  }

  if (stat.isFile() && resolved.endsWith('.json')) {
    const val = validateFloorplanFile(resolved, { autoFix: true });
    const svg = renderPreviewSvg(val);
    const glbRes = val.ok && val.normalized ? compileNormalizedToGlb(val.normalized) : null;
    const outDir = path.dirname(resolved);
    const effStem = stem || path.basename(resolved, '.json');
    const previewRes = generateAndOpenPreview({
      outDir,
      stem: effStem,
      title: val.normalized?.meta?.title || effStem,
      svgContent: svg,
      glbBuffer: glbRes?.buffer || null,
      metadata: glbRes?.metadata || null,
      rooms: val.normalized?.rooms || [],
      totalAreaM2: val.summary?.total_area_m2 || 0,
      autoFixes: val.auto_fixes || [],
      cardJsPath,
      noOpen
    });
    console.log(`[open-preview] 已生成离线预览页: ${previewRes.htmlPath}`);
    return;
  }

  if (stat.isDirectory()) {
    const files = fs.readdirSync(resolved);
    const svgFile = stem
      ? `${stem}.preview.svg`
      : files.find((f) => f.endsWith('.preview.svg'));
    if (!svgFile || !fs.existsSync(path.join(resolved, svgFile))) {
      console.error(`错误: 目录 ${resolved} 中未找到 *.preview.svg，请先执行 compile.mjs。`);
      process.exit(1);
    }
    const effStem = stem || svgFile.replace(/\.preview\.svg$/, '');
    const glbFile = files.find((f) => f.startsWith(`${effStem}.`) && f.endsWith('.glb'));
    const reportPath = path.join(resolved, 'report.json');
    const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : {};
    const previewRes = generateAndOpenPreview({
      outDir: resolved,
      stem: effStem,
      title: effStem,
      svgPath: path.join(resolved, svgFile),
      glbPath: glbFile ? path.join(resolved, glbFile) : null,
      totalAreaM2: report?.summary?.total_area_m2 || 0,
      autoFixes: report?.auto_fixes || [],
      cardJsPath,
      noOpen
    });
    console.log(`[open-preview] 已生成离线预览页: ${previewRes.htmlPath}`);
  }
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
