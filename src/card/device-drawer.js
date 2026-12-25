/**
 * Right-Side Full-Height Slide-Over Drawer for <ha-3d-home-card>:
 *   Mode 1: Single Device Detail Drawer (`控制` | `历史` | `设置`)
 *   Mode 2: Pragmatic Scene Secondary Confirmation Drawer (`回家` / `离家` / `灯光全开` / `灯光全关` / `空调全关`)
 *
 * UX Guarantees:
 *   - Warm brown ~39% translucent backdrop with light blur + background scroll lock.
 *   - Touch/pointer swipe-right to dismiss, strictly EXCLUDING `<input type="range">` slider areas so dimming never accidentally closes the drawer.
 *   - Deterministic mock/fallback SVG history line chart & on/off timeline (6h / 24h / 72h), or live `hass.callApi('GET', 'history/period/...')` when connected to real HA.
 *   - Local browser `localStorage` favorite toggle immediately synced to Tab 1 & Tab 2.
 */
import { el, svgEl, parseDeviceBinding } from './dom.js';

export const PRAGMATIC_SCENES = Object.freeze([
  {
    id: 'home',
    label: '回家',
    desc: '开启主活动区照明，唤醒舒适居家灯光（自动跳过离线设备）'
  },
  {
    id: 'away',
    label: '离家',
    desc: '一键关闭全屋照明、普通插座开关与运行中的空调（自动跳过离线设备）'
  },
  {
    id: 'lights_on',
    label: '灯光全开',
    desc: '开启全屋所有在线照明回路（自动跳过离线设备）'
  },
  {
    id: 'lights_off',
    label: '灯光全关',
    desc: '关闭全屋所有在线照明回路（含处于物理墙控供电态的灯路）'
  },
  {
    id: 'ac_off',
    label: '空调全关',
    desc: '将全屋所有在线运行中的空调切换为关闭待机状态'
  }
]);

export function resolveMappedSceneEntity(scenesConfig, sceneId) {
  if (!scenesConfig || !sceneId) return null;
  let rawSpec = null;
  if (Array.isArray(scenesConfig)) {
    rawSpec = scenesConfig.find((s) => s && (s.id === sceneId || s.scene === sceneId)) || null;
  } else if (typeof scenesConfig === 'object') {
    rawSpec = scenesConfig[sceneId] || null;
  }
  const entityId = parseDeviceBinding(rawSpec).entity;
  if (!entityId) return null;
  const dom = entityId.split('.')[0];
  return dom === 'scene' || dom === 'script' ? entityId : null;
}

/**
 * Dynamically filter built-in pragmatic quick scenes by bound device domains and explicit
 * `bindings.scenes` overrides:
 *   - 0 bound `climate` entities & no custom `ac_off` -> auto-hide `空调全关`
 *   - 0 bound `light` / `switch` entities & no custom `lights_on` / `lights_off` / `home` -> auto-hide light scenes
 *   - 0 executable scenes remaining -> caller auto-hides the entire `快捷场景` block
 */
export function filterPragmaticScenes(items = [], scenesConfig = null) {
  const safeItems = Array.isArray(items) ? items : [];
  const hasLightOrSwitch = safeItems.some(
    (it) => it && (it.kind === 'light' || it.kind === 'switch')
  );
  const hasClimate = safeItems.some((it) => it && it.kind === 'climate');

  return PRAGMATIC_SCENES.filter((sc) => {
    if (resolveMappedSceneEntity(scenesConfig, sc.id)) {
      return true;
    }
    if (sc.id === 'ac_off') {
      return hasClimate;
    }
    if (sc.id === 'lights_on' || sc.id === 'lights_off' || sc.id === 'home') {
      return hasLightOrSwitch;
    }
    if (sc.id === 'away') {
      return hasLightOrSwitch || hasClimate;
    }
    return true;
  });
}

function stringSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function isRealHaHistoryMode(hass) {
  return Boolean(hass && typeof hass.callApi === 'function' && !hass.__isDemoMock);
}

/**
 * Deterministically synthesize realistic history points & binary timeline for 6h / 24h / 72h
 * strictly for Demo / offline mock preview mode (badged as `演示示例数据`).
 */
export function buildDeterministicHistorySeries(item, hours = 24, nowMs = Date.now()) {
  const seed = stringSeed(`${item.entityId}:${hours}`);
  const st = item.stateObj || { state: 'off', attributes: {} };
  const samples = 25;
  const startMs = nowMs - hours * 3600000;
  const points = [];
  const binarySegments = [];

  const isClimate = item.kind === 'climate';
  const isCover = item.kind === 'cover';
  const isDimmableLight =
    item.kind === 'light' &&
    !item.usingFallback &&
    (Number.isFinite(st.attributes?.brightness) ||
      (st.attributes?.supported_color_modes || []).some((m) => m !== 'onoff'));
  const hasContinuousLine = isClimate || isCover || isDimmableLight;

  const unit = isClimate ? '°C' : hasContinuousLine ? '%' : '';
  const metricLabel = isClimate
    ? '室温与设定趋势'
    : isCover
      ? '窗帘开合度历史'
      : isDimmableLight
        ? '灯光亮度历史'
        : '开关状态历史';

  const curVal = isClimate
    ? (Number.isFinite(st.attributes?.current_temperature)
        ? st.attributes.current_temperature
        : (Number.isFinite(st.attributes?.temperature) ? st.attributes.temperature : 24.5))
    : isCover
      ? (Number.isFinite(st.attributes?.current_position)
          ? st.attributes.current_position
          : (st.state === 'open' ? 100 : 0))
      : st.state === 'on'
        ? Math.max(10, Math.round(((st.attributes?.brightness ?? 255) / 255) * 100))
        : 0;

  for (let i = 0; i < samples; i++) {
    const frac = i / (samples - 1);
    const tMs = startMs + frac * hours * 3600000;
    const localHour = new Date(tMs).getHours() + new Date(tMs).getMinutes() / 60;
    const phase = ((seed % 97) / 97) * Math.PI * 2;
    const diurnal = Math.sin(((localHour - 8) / 24) * Math.PI * 2 + phase * 0.25);
    const ripple = Math.sin(frac * Math.PI * 5 + phase) * 0.35;

    let value = curVal;
    let isOn =
      st.state !== 'off' &&
      st.state !== 'closed' &&
      st.state !== 'unavailable' &&
      st.state !== 'unknown';

    if (i < samples - 1) {
      if (isClimate) {
        const base = Number(curVal) || 24.5;
        value = Number((base + diurnal * 1.35 + ripple * 0.35).toFixed(1));
        isOn = localHour >= 11 && localHour <= 23;
      } else if (isCover) {
        const dayOpen = localHour >= 7.5 && localHour <= 19.5 ? 75 : 10;
        value = Math.max(0, Math.min(100, Math.round(dayOpen + ripple * 15)));
        isOn = value > 5;
      } else {
        // Evening active lighting window (18:00 - 23:30) + brief morning window
        const eveningOn = (localHour >= 18 && localHour <= 23.4) || (localHour >= 6.8 && localHour <= 8.0);
        isOn = eveningOn || ((seed + i) % 9 === 0);
        if (isDimmableLight) {
          value = isOn ? Math.max(25, Math.min(100, Math.round(74 + ripple * 22))) : 0;
        } else {
          value = isOn ? 100 : 0;
        }
      }
    }

    if (hasContinuousLine) {
      points.push({ tMs, value, isOn });
    } else {
      points.push({ tMs, value: null, isOn });
    }
  }

  for (let i = 0; i < points.length - 1; i++) {
    binarySegments.push({
      x0Frac: i / (points.length - 1),
      x1Frac: (i + 1) / (points.length - 1),
      isOn: points[i].isOn
    });
  }

  const continuousPoints = hasContinuousLine ? points : [];
  const lastIsOn = points[points.length - 1]?.isOn ?? false;
  const currentDisplay = hasContinuousLine
    ? `${continuousPoints[continuousPoints.length - 1]?.value ?? 0}${unit}`
    : (lastIsOn ? '已开启' : '已关闭');

  return {
    unit,
    metricLabel,
    hasContinuousLine,
    currentDisplay,
    winStart: startMs,
    winEnd: nowMs,
    points: continuousPoints,
    binarySegments
  };
}

/**
 * Parse real Home Assistant `history/period` API payload into continuous points & real binarySegments.
 * Never coerces string states like `"cool"` or `"on"` into `100°C`, and never mixes synthetic segments.
 */
export function parseRealHaHistorySeries(item, rawApiData, hours = 24, nowMs = Date.now()) {
  if (!Array.isArray(rawApiData) || !Array.isArray(rawApiData[0]) || rawApiData[0].length === 0) {
    return null;
  }

  const validRows = [];
  for (const row of rawApiData[0]) {
    if (!row || typeof row !== 'object') continue;
    const rawTs = row.last_changed ?? row.last_updated ?? row.lu;
    let tMs = NaN;
    if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
      tMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
    } else if (typeof rawTs === 'string' && rawTs) {
      tMs = Date.parse(rawTs);
    }
    if (!Number.isFinite(tMs)) continue;
    const stateStr = String(row.state ?? '');
    const isOn =
      stateStr !== 'off' &&
      stateStr !== 'closed' &&
      stateStr !== 'unavailable' &&
      stateStr !== 'unknown';
    validRows.push({
      tMs,
      stateStr,
      isOn,
      attributes: row.attributes && typeof row.attributes === 'object' ? row.attributes : {}
    });
  }

  if (validRows.length === 0) return null;
  const hasKnownState = validRows.some(
    (r) => r.stateStr !== 'unavailable' && r.stateStr !== 'unknown'
  );
  if (!hasKnownState) return null;

  validRows.sort((a, b) => a.tMs - b.tMs);

  let winEnd = nowMs;
  let winStart = winEnd - hours * 3600000;
  if (validRows[validRows.length - 1].tMs <= winStart) {
    winEnd = validRows[validRows.length - 1].tMs;
    const rowSpan = Math.max(3600000, validRows[validRows.length - 1].tMs - validRows[0].tMs);
    winStart = Math.min(validRows[0].tMs, winEnd - rowSpan);
  } else if (validRows[validRows.length - 1].tMs > winEnd) {
    winEnd = validRows[validRows.length - 1].tMs;
  }
  const winSpan = Math.max(1000, winEnd - winStart);

  // Recompute binarySegments strictly from real HA history entries
  const binarySegments = [];
  if (validRows[0].tMs > winStart) {
    const preEnd = Math.min(1, (validRows[0].tMs - winStart) / winSpan);
    if (preEnd > 1e-5) {
      binarySegments.push({ x0Frac: 0, x1Frac: preEnd, isOn: false });
    }
  }
  for (let i = 0; i < validRows.length; i++) {
    const segStartMs = Math.max(winStart, validRows[i].tMs);
    const rawNextMs = i + 1 < validRows.length ? validRows[i + 1].tMs : winEnd;
    const segEndMs = Math.min(winEnd, Math.max(segStartMs, rawNextMs));
    if (segEndMs > segStartMs) {
      binarySegments.push({
        x0Frac: (segStartMs - winStart) / winSpan,
        x1Frac: (segEndMs - winStart) / winSpan,
        isOn: validRows[i].isOn
      });
    }
  }
  if (binarySegments.length === 0) {
    binarySegments.push({
      x0Frac: 0,
      x1Frac: 1,
      isOn: validRows[validRows.length - 1].isOn
    });
  }

  const targetEntityId = String(item?.activeEntityId || item?.entityId || '');
  const domain = targetEntityId.split('.')[0] || '';
  const isClimate = item?.kind === 'climate' || domain === 'climate';
  const isCover = item?.kind === 'cover' || domain === 'cover';
  const isPureBinarySwitch =
    item?.kind === 'switch' ||
    domain === 'switch' ||
    domain === 'binary_sensor' ||
    Boolean(item?.usingFallback);
  const isLight = !isPureBinarySwitch && (item?.kind === 'light' || domain === 'light');

  const metricLabel = isClimate
    ? '室温与设定趋势'
    : isCover
      ? '窗帘开合度历史'
      : isLight
        ? '灯光亮度历史'
        : '开关状态历史';
  const unit = isClimate ? '°C' : isCover || isLight ? '%' : '';

  const sawBrightnessAttr =
    isLight && validRows.some((r) => Number.isFinite(Number(r.attributes?.brightness)));

  // For climate.*, NEVER mix `current_temperature` and target `temperature` on the same curve:
  // use `current_temperature` uniformly if present anywhere in the history window, else fall back to `temperature`
  const hasAnyClimateCurrentTemp =
    isClimate &&
    validRows.some((r) => {
      if (r.stateStr === 'unavailable' || r.stateStr === 'unknown') return false;
      const raw = r.attributes?.current_temperature;
      const num = typeof raw === 'number' ? raw : Number.parseFloat(raw);
      return Number.isFinite(num);
    });
  const climateAttrKey = hasAnyClimateCurrentTemp ? 'current_temperature' : 'temperature';

  const resolvedMetricLabel = isClimate
    ? (hasAnyClimateCurrentTemp ? '实测室温历史' : '目标设定温度历史')
    : metricLabel;
  const interpolation =
    isCover || isLight || (isClimate && !hasAnyClimateCurrentTemp) ? 'step' : 'linear';

  const points = [];
  for (const row of validRows) {
    if (row.stateStr === 'unavailable' || row.stateStr === 'unknown') continue;
    const clampedT = Math.max(winStart, Math.min(winEnd, row.tMs));

    if (isClimate) {
      const rawTemp = row.attributes?.[climateAttrKey];
      const tempVal = typeof rawTemp === 'number' ? rawTemp : Number.parseFloat(rawTemp);
      if (Number.isFinite(tempVal)) {
        points.push({ tMs: clampedT, value: Number(tempVal.toFixed(1)), isOn: row.isOn });
      }
    } else if (isCover) {
      const rawPos = row.attributes?.current_position;
      const posAttr = typeof rawPos === 'number' ? rawPos : Number.parseFloat(rawPos);
      let posVal = NaN;
      if (Number.isFinite(posAttr)) {
        posVal = Math.max(0, Math.min(100, Math.round(posAttr)));
      } else if (row.stateStr === 'open') {
        posVal = 100;
      } else if (row.stateStr === 'closed') {
        posVal = 0;
      }
      if (Number.isFinite(posVal)) {
        points.push({ tMs: clampedT, value: posVal, isOn: row.isOn });
      }
    } else if (isLight && sawBrightnessAttr) {
      const rawBri = row.attributes?.brightness;
      const briNum = typeof rawBri === 'number' ? rawBri : Number.parseFloat(rawBri);
      let pct = NaN;
      if (row.stateStr === 'off') {
        pct = 0;
      } else if (Number.isFinite(briNum)) {
        pct = Math.max(0, Math.min(100, Math.round((briNum / 255) * 100)));
      }
      if (Number.isFinite(pct)) {
        points.push({ tMs: clampedT, value: pct, isOn: row.isOn });
      }
    } else if (!isPureBinarySwitch && !isLight) {
      const num = Number.parseFloat(row.stateStr);
      if (Number.isFinite(num)) {
        points.push({ tMs: clampedT, value: Number(num.toFixed(2)), isOn: row.isOn });
      }
    }
  }

  const latestRow = validRows[validRows.length - 1];
  const stillOnlineAtEnd =
    latestRow.stateStr !== 'unavailable' && latestRow.stateStr !== 'unknown';

  // Extend the last recorded state horizontally to `winEnd` (now) when the device still holds that state,
  // preventing curves (e.g., a lamp turned on at 08:00 and still lit now) from cutting off early at 08:00!
  if (points.length >= 1 && stillOnlineAtEnd && points[points.length - 1].tMs < winEnd) {
    const tail = points[points.length - 1];
    points.push({
      tMs: winEnd,
      value: tail.value,
      isOn: latestRow.isOn
    });
  } else if (points.length === 1) {
    points.push({
      tMs: Math.max(points[0].tMs + 1000, winEnd),
      value: points[0].value,
      isOn: points[0].isOn
    });
  }

  const hasContinuousLine = points.length >= 2;
  const currentDisplay = hasContinuousLine
    ? `${points[points.length - 1].value}${unit}`
    : (latestRow.isOn ? '已开启' : '已关闭');

  return {
    unit: hasContinuousLine ? unit : '',
    metricLabel: hasContinuousLine ? resolvedMetricLabel : '开关状态历史',
    interpolation,
    hasContinuousLine,
    currentDisplay,
    winStart,
    winEnd,
    points,
    binarySegments
  };
}

function formatClockLabel(ms, spanHours) {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (spanHours >= 48) {
    return `${d.getMonth() + 1}/${d.getDate()} ${hh}:00`;
  }
  return `${hh}:${mm}`;
}

function renderHistorySvgChart(series, hours) {
  const W = 320;
  const H = 138;
  const padL = 32;
  const padR = 10;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = series.points.map((p) => p.value);
  let minV = Math.min(...vals);
  let maxV = Math.max(...vals);
  if (series.unit === '%') {
    minV = 0;
    maxV = 100;
  } else {
    minV = Math.floor(minV - 1);
    maxV = Math.ceil(maxV + 1);
    if (maxV - minV < 2) maxV = minV + 2;
  }

  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'history-svg-chart',
    'data-testid': 'drawer-history-svg',
    role: 'img',
    'aria-label': `${series.metricLabel} (${hours}小时)`
  });

  // Horizontal guide lines
  for (const frac of [0, 0.5, 1]) {
    const y = padT + plotH * (1 - frac);
    const labelVal = minV + (maxV - minV) * frac;
    svg.append(
      svgEl('line', {
        x1: padL,
        y1: y.toFixed(1),
        x2: W - padR,
        y2: y.toFixed(1),
        class: 'chart-grid-line'
      })
    );
    const txt = svgEl('text', {
      x: padL - 5,
      y: (y + 3.5).toFixed(1),
      'text-anchor': 'end',
      class: 'chart-axis-text'
    });
    txt.textContent = series.unit === '°C' ? `${labelVal.toFixed(0)}°` : `${Math.round(labelVal)}%`;
    svg.append(txt);
  }

  const hasWinBounds =
    Number.isFinite(series.winStart) &&
    Number.isFinite(series.winEnd) &&
    series.winEnd > series.winStart;

  const coords = series.points.map((pt, idx) => {
    const xFrac = hasWinBounds
      ? Math.max(0, Math.min(1, (pt.tMs - series.winStart) / (series.winEnd - series.winStart)))
      : idx / Math.max(1, series.points.length - 1);
    const x = padL + xFrac * plotW;
    const norm = (pt.value - minV) / Math.max(1e-5, maxV - minV);
    const y = padT + plotH * (1 - Math.max(0, Math.min(1, norm)));
    return { x, y, pt };
  });

  const useStepHold = series.interpolation === 'step';
  const lineParts = [];
  for (let idx = 0; idx < coords.length; idx++) {
    const c = coords[idx];
    if (idx === 0) {
      lineParts.push(`M${c.x.toFixed(1)},${c.y.toFixed(1)}`);
    } else if (useStepHold) {
      const prev = coords[idx - 1];
      lineParts.push(`L${c.x.toFixed(1)},${prev.y.toFixed(1)} L${c.x.toFixed(1)},${c.y.toFixed(1)}`);
    } else {
      lineParts.push(`L${c.x.toFixed(1)},${c.y.toFixed(1)}`);
    }
  }
  const lineD = lineParts.join(' ');
  const areaD = `${lineD} L${coords[coords.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

  svg.append(
    svgEl('path', { d: areaD, class: 'chart-area-fill' }),
    svgEl('path', { d: lineD, class: 'chart-line-stroke' })
  );

  // Latest endpoint dot
  const last = coords[coords.length - 1];
  if (last) {
    svg.append(
      svgEl('circle', {
        cx: last.x.toFixed(1),
        cy: last.y.toFixed(1),
        r: '3.6',
        class: 'chart-end-dot'
      })
    );
  }

  // Time axis labels (start, mid, now)
  const axisTicks = hasWinBounds
    ? [
        { x: padL, anchor: 'start', text: formatClockLabel(series.winStart, hours) },
        {
          x: padL + plotW * 0.5,
          anchor: 'middle',
          text: formatClockLabel((series.winStart + series.winEnd) * 0.5, hours)
        },
        { x: padL + plotW, anchor: 'end', text: '现在' }
      ]
    : [0, Math.floor((coords.length - 1) / 2), coords.length - 1]
        .filter((idx) => Boolean(coords[idx]))
        .map((idx) => ({
          x: coords[idx].x,
          anchor: idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle',
          text: idx === coords.length - 1 ? '现在' : formatClockLabel(coords[idx].pt.tMs, hours)
        }));

  for (const tick of axisTicks) {
    const tNode = svgEl('text', {
      x: tick.x.toFixed(1),
      y: H - 6,
      'text-anchor': tick.anchor,
      class: 'chart-axis-text'
    });
    tNode.textContent = tick.text;
    svg.append(tNode);
  }

  return svg;
}

export function createDeviceDrawerController({
  hostShellEl,
  onClose,
  renderDeviceControlBody,
  isFavorite,
  onToggleFavorite,
  getHass,
  getNowMs,
  onConfirmScene
}) {
  const backdropEl = el('div', 'drawer-backdrop');
  backdropEl.hidden = true;
  backdropEl.setAttribute('data-testid', 'drawer-backdrop');

  const panelEl = el('aside', 'slide-drawer');
  panelEl.hidden = true;
  panelEl.setAttribute('data-testid', 'slide-detail-drawer');
  panelEl.setAttribute('role', 'dialog');
  panelEl.setAttribute('aria-modal', 'true');

  const headerEl = el('div', 'slide-drawer-head');
  const titleBox = el('div', 'slide-drawer-title-box');
  const titleEl = el('h3', 'slide-drawer-title', '设备详情');
  const subTitleEl = el('span', 'slide-drawer-sub', '');
  titleBox.append(titleEl, subTitleEl);

  const closeBtn = el('button', 'slide-drawer-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('data-testid', 'drawer-close-btn');
  closeBtn.setAttribute('aria-label', '关闭抽屉');
  headerEl.append(titleBox, closeBtn);

  const subTabsEl = el('div', 'drawer-subtabs');
  subTabsEl.setAttribute('role', 'tablist');

  const bodyEl = el('div', 'slide-drawer-body');
  panelEl.append(headerEl, subTabsEl, bodyEl);

  let openState = null;
  let latestItems = [];
  let historyReqSeq = 0;

  function close() {
    if (!openState) return;
    historyReqSeq++;
    openState = null;
    panelEl.classList.remove('is-open');
    backdropEl.classList.remove('is-open');
    panelEl.hidden = true;
    backdropEl.hidden = true;
    hostShellEl?.classList.remove('drawer-locked');
    onClose?.();
  }

  backdropEl.addEventListener('click', () => close());
  closeBtn.addEventListener('click', () => close());

  // Swipe-right to close gesture (strictly excludes `<input type="range">` & `.slider-row` to prevent dimming misfires!)
  let gestureStart = null;
  panelEl.addEventListener('pointerdown', (ev) => {
    if (!openState) return;
    if (
      ev.target instanceof Element &&
      ev.target.closest('input[type="range"], .slider-row, .slider-input')
    ) {
      gestureStart = null;
      return;
    }
    gestureStart = { x: ev.clientX, y: ev.clientY, id: ev.pointerId, blocked: false };
  });

  panelEl.addEventListener('pointermove', (ev) => {
    if (!gestureStart || gestureStart.id !== ev.pointerId || gestureStart.blocked) return;
    const dx = ev.clientX - gestureStart.x;
    const dy = ev.clientY - gestureStart.y;
    if (Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(dx)) {
      gestureStart.blocked = true;
      return;
    }
    if (dx > 62 && dx > Math.abs(dy) * 1.45) {
      gestureStart = null;
      close();
    }
  });

  panelEl.addEventListener('pointerup', () => {
    gestureStart = null;
  });
  panelEl.addEventListener('pointercancel', () => {
    gestureStart = null;
  });

  async function fetchRealHaHistorySeries(item, targetEntityId, hours) {
    const hass = getHass?.();
    if (!isRealHaHistoryMode(hass)) return null;
    try {
      const nowMs = getNowMs?.() ?? Date.now();
      const endIso = new Date(nowMs).toISOString();
      const startIso = new Date(nowMs - hours * 3600000).toISOString();
      const path = `history/period/${encodeURIComponent(startIso)}?filter_entity_id=${encodeURIComponent(targetEntityId)}&end_time=${encodeURIComponent(endIso)}`;
      const data = await hass.callApi('GET', path);
      return parseRealHaHistorySeries(item, data, hours, getNowMs?.() ?? nowMs);
    } catch {
      return null;
    }
  }

  function ensureRealHistoryRequest(item, force = false) {
    if (!openState || openState.mode !== 'device') return;
    const hass = getHass?.();
    if (!isRealHaHistoryMode(hass)) return;

    const targetEntityId = item.activeEntityId || item.entityId;
    const hours = openState.historyHours;
    const fetchKey = `${targetEntityId}:${hours}`;

    if (!force && (openState.loadedKey === fetchKey || openState.loadingKey === fetchKey)) {
      return;
    }

    const reqId = ++historyReqSeq;
    openState.activeReqId = reqId;
    openState.loadingKey = fetchKey;
    openState.loadedKey = null;
    openState.historyStatus = 'loading';
    openState.liveHistorySeries = null;

    const expectedOpenEntityId = openState.entityId;
    fetchRealHaHistorySeries(item, targetEntityId, hours).then((series) => {
      if (
        !openState ||
        openState.mode !== 'device' ||
        openState.activeReqId !== reqId ||
        openState.entityId !== expectedOpenEntityId ||
        openState.historyHours !== hours
      ) {
        return;
      }
      openState.loadingKey = null;
      openState.loadedKey = fetchKey;
      if (series) {
        openState.historyStatus = 'ready';
        openState.liveHistorySeries = series;
      } else {
        openState.historyStatus = 'empty';
        openState.liveHistorySeries = null;
      }
      if (openState.subTab === 'history') {
        renderCurrentContent();
      }
    });
  }

  function openDevice(item, itemsSnapshot = [], initialSubTab = 'control') {
    latestItems = itemsSnapshot;
    historyReqSeq++;
    openState = {
      mode: 'device',
      entityId: item.entityId,
      subTab: initialSubTab,
      historyHours: 24,
      activeReqId: 0,
      loadingKey: null,
      loadedKey: null,
      historyStatus: 'idle',
      liveHistorySeries: null,
      lastRealHaMode: isRealHaHistoryMode(getHass?.())
    };
    backdropEl.hidden = false;
    panelEl.hidden = false;
    backdropEl.classList.add('is-open');
    panelEl.classList.add('is-open');
    hostShellEl?.classList.add('drawer-locked');
    renderCurrentContent();
  }

  function openSceneConfirmation(sceneId, previewSummary) {
    const sceneDef = PRAGMATIC_SCENES.find((s) => s.id === sceneId);
    if (!sceneDef) return;
    historyReqSeq++;
    openState = {
      mode: 'scene',
      sceneDef,
      previewSummary,
      resultText: ''
    };
    backdropEl.hidden = false;
    panelEl.hidden = false;
    backdropEl.classList.add('is-open');
    panelEl.classList.add('is-open');
    hostShellEl?.classList.add('drawer-locked');
    renderCurrentContent();
  }

  function updateItems(itemsSnapshot = []) {
    latestItems = itemsSnapshot;
    if (!openState || openState.mode !== 'device') return;
    if (openState.subTab === 'control') {
      // Avoid rebuilding if user is actively dragging a range slider inside drawer
      const activeTag = panelEl.getRootNode()?.activeElement;
      if (activeTag && panelEl.contains(activeTag) && activeTag.tagName === 'INPUT') {
        return;
      }
      renderCurrentContent();
    } else if (openState.subTab === 'history') {
      const realModeNow = isRealHaHistoryMode(getHass?.());
      const curItem = latestItems.find((it) => it.entityId === openState.entityId);
      const curKey = curItem ? `${curItem.activeEntityId || curItem.entityId}:${openState.historyHours}` : null;
      if (
        realModeNow !== openState.lastRealHaMode ||
        (realModeNow && curKey && openState.loadedKey !== curKey && openState.loadingKey !== curKey)
      ) {
        openState.lastRealHaMode = realModeNow;
        renderCurrentContent();
      }
    }
  }

  function renderHistoryCard(series, hours, isDemoSample) {
    const chartCard = el('div', 'drawer-info-card');
    const chartHead = el('div', 'chart-card-head');
    const rightMeta = el('div', 'chart-card-head-right');
    if (isDemoSample) {
      const demoBadge = el('span', 'demo-sample-badge', '演示示例数据');
      demoBadge.setAttribute('data-testid', 'drawer-history-demo-badge');
      rightMeta.append(demoBadge);
    }
    const curReadout = el(
      'span',
      'chart-card-cur',
      series.currentDisplay ??
        `${series.points[series.points.length - 1]?.value ?? 0}${series.unit || ''}`
    );
    curReadout.setAttribute('data-testid', 'drawer-history-current');
    rightMeta.append(curReadout);

    chartHead.append(el('span', 'chart-card-title', series.metricLabel), rightMeta);
    chartCard.append(chartHead);

    if (series.hasContinuousLine !== false && Array.isArray(series.points) && series.points.length >= 2) {
      chartCard.append(renderHistorySvgChart(series, hours));
    }

    // Binary on/off ribbon timeline
    const timelineWrap = el('div', 'binary-timeline-wrap');
    timelineWrap.append(el('span', 'timeline-caption', '运行时段分布'));
    const bar = el('div', 'binary-timeline-bar');
    bar.setAttribute('data-testid', 'drawer-history-timeline');
    for (const seg of series.binarySegments) {
      const segNode = el('span', `timeline-seg${seg.isOn ? ' on' : ''}`);
      segNode.style.width = `${((seg.x1Frac - seg.x0Frac) * 100).toFixed(2)}%`;
      bar.append(segNode);
    }
    timelineWrap.append(bar);
    chartCard.append(timelineWrap);
    return chartCard;
  }

  function renderCurrentContent() {
    if (!openState) return;

    if (openState.mode === 'scene') {
      subTabsEl.hidden = true;
      titleEl.textContent = `快捷场景 · ${openState.sceneDef.label}`;
      subTitleEl.textContent = '执行前二次确认';

      const box = el('div', 'scene-confirm-box');
      box.setAttribute('data-testid', 'scene-confirm-panel');
      box.append(el('p', 'scene-confirm-desc', openState.sceneDef.desc));

      const statCard = el('div', 'drawer-info-card');
      if (openState.previewSummary.mappedSceneId) {
        statCard.append(
          el(
            'div',
            'drawer-kv-row',
            `关联 HA 自定义场景：${openState.previewSummary.mappedSceneId}`
          )
        );
      } else {
        const targetLine = el(
          'div',
          'drawer-kv-row',
          `预计联动在线设备：${openState.previewSummary.onlineCount} 台`
        );
        statCard.append(targetLine);
        if (openState.previewSummary.offlineSkipped > 0) {
          const skipLine = el(
            'div',
            'drawer-kv-row warn',
            `自动跳过离线设备：${openState.previewSummary.offlineSkipped} 台`
          );
          statCard.append(skipLine);
        }
      }
      box.append(statCard);

      if (openState.resultText) {
        const feedback = el('div', 'scene-result-banner', openState.resultText);
        feedback.setAttribute('data-testid', 'scene-exec-feedback');
        box.append(feedback);
      }

      const btnRow = el('div', 'scene-confirm-actions');
      const cancelBtn = el('button', 'drawer-secondary-btn', openState.resultText ? '完成关闭' : '取消');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => close());

      if (!openState.resultText) {
        const confirmBtn = el('button', 'drawer-primary-btn', `确认执行「${openState.sceneDef.label}」`);
        confirmBtn.type = 'button';
        confirmBtn.setAttribute('data-testid', 'scene-confirm-exec-btn');
        confirmBtn.addEventListener('click', () => {
          const summaryMsg = onConfirmScene?.(openState.sceneDef.id) || `已执行「${openState.sceneDef.label}」`;
          openState.resultText = summaryMsg;
          renderCurrentContent();
        });
        btnRow.append(cancelBtn, confirmBtn);
      } else {
        btnRow.append(cancelBtn);
      }

      box.append(btnRow);
      bodyEl.replaceChildren(box);
      return;
    }

    // Mode 1: Device Detail Drawer (`控制` | `历史` | `设置`)
    const item = latestItems.find((it) => it.entityId === openState.entityId);
    if (!item) {
      close();
      return;
    }

    subTabsEl.hidden = false;
    titleEl.textContent = item.name;
    subTitleEl.textContent = `${item.roomName} · ${item.usingFallback ? '物理墙控降级供电' : item.isOffline ? '离线' : '在线受控'}`;

    const subTabDefs = [
      { id: 'control', label: '控制' },
      { id: 'history', label: '历史' },
      { id: 'settings', label: '设置' }
    ];
    const tabBtns = subTabDefs.map((td) => {
      const b = el('button', 'drawer-subtab-btn', td.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('data-drawer-tab', td.id);
      b.setAttribute('aria-selected', String(openState.subTab === td.id));
      b.addEventListener('click', () => {
        openState.subTab = td.id;
        renderCurrentContent();
      });
      return b;
    });
    subTabsEl.replaceChildren(...tabBtns);

    if (openState.subTab === 'control') {
      const ctrlWrap = el('div', 'drawer-section-stack');
      ctrlWrap.setAttribute('data-testid', 'drawer-panel-control');
      ctrlWrap.append(renderDeviceControlBody(item));
      bodyEl.replaceChildren(ctrlWrap);
    } else if (openState.subTab === 'history') {
      const realHa = isRealHaHistoryMode(getHass?.());
      openState.lastRealHaMode = realHa;
      if (realHa) {
        ensureRealHistoryRequest(item, false);
      }

      const histWrap = el('div', 'drawer-section-stack');
      histWrap.setAttribute('data-testid', 'drawer-panel-history');

      const rangeRow = el('div', 'history-range-pills');
      for (const h of [6, 24, 72]) {
        const rb = el('button', `mode-btn${openState.historyHours === h ? ' active' : ''}`, `${h}小时`);
        rb.type = 'button';
        rb.setAttribute('data-history-hours', String(h));
        rb.addEventListener('click', () => {
          openState.historyHours = h;
          if (isRealHaHistoryMode(getHass?.())) {
            ensureRealHistoryRequest(item, true);
          }
          renderCurrentContent();
        });
        rangeRow.append(rb);
      }
      histWrap.append(rangeRow);

      if (realHa) {
        if (openState.historyStatus === 'loading' || openState.historyStatus === 'idle') {
          const loadingCard = el('div', 'drawer-info-card empty-state-card', '正在读取历史记录...');
          loadingCard.setAttribute('data-testid', 'drawer-history-loading');
          histWrap.append(loadingCard);
        } else if (openState.historyStatus === 'ready' && openState.liveHistorySeries) {
          histWrap.append(renderHistoryCard(openState.liveHistorySeries, openState.historyHours, false));
        } else {
          const emptyCard = el(
            'div',
            'drawer-info-card empty-state-card',
            '暂无历史记录（请确认 HA Recorder 已开启）'
          );
          emptyCard.setAttribute('data-testid', 'drawer-history-empty');
          histWrap.append(emptyCard);
        }
      } else {
        const demoSeries = buildDeterministicHistorySeries(
          item,
          openState.historyHours,
          getNowMs?.() ?? Date.now()
        );
        histWrap.append(renderHistoryCard(demoSeries, openState.historyHours, true));
      }

      bodyEl.replaceChildren(histWrap);
    } else {
      // `设置` sub-tab: localStorage favorite toggle + entity ID copy + capability inspection
      const setWrap = el('div', 'drawer-section-stack');
      setWrap.setAttribute('data-testid', 'drawer-panel-settings');

      const favCard = el('div', 'drawer-info-card fav-toggle-card');
      const favInfo = el('div', 'tile-info');
      favInfo.append(
        el('span', 'tile-name', '设为首页与收藏常用设备'),
        el('span', 'tile-sub', '仅保存在当前浏览器本机，立即同步到 3D 首页常用栏与设备收藏夹')
      );
      const favActive = Boolean(isFavorite?.(item.entityId));
      const favBtn = el('button', `toggle-btn${favActive ? ' fav-on' : ''}`, favActive ? '★ 已收藏' : '☆ 收藏');
      favBtn.type = 'button';
      favBtn.setAttribute('data-testid', 'drawer-favorite-toggle');
      favBtn.setAttribute('aria-pressed', String(favActive));
      favBtn.addEventListener('click', () => {
        onToggleFavorite?.(item.entityId);
        renderCurrentContent();
      });
      favCard.append(favInfo, favBtn);

      const metaCard = el('div', 'drawer-info-card');
      const idRow = el('div', 'drawer-id-row');
      const idCode = el('code', 'entity-id-code', item.entityId);
      const copyBtn = el('button', 'cover-act-btn', '复制 ID');
      copyBtn.type = 'button';
      copyBtn.setAttribute('data-testid', 'drawer-copy-entity-id');
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard?.writeText?.(item.entityId);
        } catch {
          // Ignore headless clipboard restriction
        }
        copyBtn.textContent = '已复制';
        setTimeout(() => {
          copyBtn.textContent = '复制 ID';
        }, 1400);
      });
      idRow.append(idCode, copyBtn);
      metaCard.append(el('div', 'drawer-meta-label', '主控实体 ID'), idRow);

      if (item.fallbackEntityId) {
        metaCard.append(
          el('div', 'drawer-meta-label', '物理墙控 Fallback 供电实体'),
          el('code', 'entity-id-code', item.fallbackEntityId)
        );
      }

      const attrs = item.stateObj?.attributes || {};
      const capItems = [
        ['所属空间', item.roomName],
        ['设备类型', item.kind],
        ['当前通讯状态', item.isOffline ? '离线 (unavailable)' : item.usingFallback ? '物理墙控兜底在线' : '正常在线']
      ];
      if (Array.isArray(attrs.supported_color_modes) && attrs.supported_color_modes.length) {
        capItems.push(['调光色彩模式', attrs.supported_color_modes.join(', ')]);
      }
      if (Number.isFinite(attrs.target_temp_step)) {
        capItems.push(['温度调节步进', `${attrs.target_temp_step}°C`]);
      }
      if (Number.isFinite(attrs.supported_features)) {
        capItems.push(['能力特性掩码', String(attrs.supported_features)]);
      }

      const table = el('div', 'drawer-cap-list');
      for (const [k, v] of capItems) {
        const r = el('div', 'drawer-cap-item');
        r.append(el('span', 'cap-k', k), el('span', 'cap-v', v));
        table.append(r);
      }
      metaCard.append(table);

      setWrap.append(favCard, metaCard);
      bodyEl.replaceChildren(setWrap);
    }
  }

  return {
    backdropEl,
    panelEl,
    isOpen: () => Boolean(openState),
    getOpenEntityId: () => (openState?.mode === 'device' ? openState.entityId : null),
    openDevice,
    openSceneConfirmation,
    updateItems,
    close
  };
}
