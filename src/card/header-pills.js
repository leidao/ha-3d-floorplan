/**
 * Dynamic Clickable Header Status Capsules (`src/card/header-pills.js`).
 * Strictly hides unconfigured domains so minimal configs stay clean and zero-clipping.
 */
import { el, parseDeviceBinding } from './dom.js';
import { resolveLightBindingState } from './entity-catalog.js';

export const WEATHER_CONDITION_LABELS = Object.freeze({
  sunny: '晴',
  'clear-night': '晴夜',
  partlycloudy: '多云',
  cloudy: '阴',
  rainy: '雨',
  pouring: '大雨',
  lightning: '雷电',
  'lightning-rainy': '雷阵雨',
  snowy: '雪',
  'snowy-rainy': '雨夹雪',
  hail: '冰雹',
  fog: '雾',
  windy: '大风',
  'windy-variant': '多云有风',
  exceptional: '特殊天气'
});

export function formatWeatherCondition(rawState) {
  const key = String(rawState || '').trim().toLowerCase();
  return WEATHER_CONDITION_LABELS[key] || (key ? '实况' : '天气');
}

/**
 * Render top header pills into `containerEl` (`data-testid="briefing-bar"`).
 */
export function renderHeaderPills({
  containerEl,
  skyPillEl = null,
  sunReport = null,
  states = {},
  bindings = {},
  healthReport = null,
  onOpenQuickDrawer
}) {
  if (!containerEl) return;

  if (skyPillEl) {
    skyPillEl.textContent = sunReport?.phaseLabel || '柔和自然光';
  }

  const pills = [];

  // 1. Clickable Active Lights Pill (shown when >= 1 lighting circuit is bound;
  //    generic `bindings.switches` sockets are excluded unless explicitly tagged `is_light: true`)
  const lightSpecs = [
    ...Object.values(bindings.lights || {}),
    ...Object.values(bindings.switches || {}).filter((raw) => parseDeviceBinding(raw).isLight)
  ].filter(Boolean);
  const seenPrimaryKeys = new Set();
  let totalCircuits = 0;
  let litCount = 0;

  for (const rawSpec of lightSpecs) {
    const resolved = resolveLightBindingState(rawSpec, states);
    const key = resolved.spec.entity || resolved.spec.fallback;
    if (!key || seenPrimaryKeys.has(key)) continue;
    seenPrimaryKeys.add(key);
    totalCircuits++;
    if (!resolved.isOffline && resolved.stateObj?.state === 'on') {
      litCount++;
    }
  }

  if (totalCircuits > 0) {
    const lightPill = el(
      'button',
      `pill pill-clickable${litCount > 0 ? ' active' : ''}`
    );
    lightPill.type = 'button';
    lightPill.setAttribute('data-testid', 'pill-lights');
    lightPill.title = '点击打开活跃灯光与一键全关抽屉';
    lightPill.append(
      el('span', 'pill-dot'),
      el('span', '', `${litCount}/${totalCircuits} 盏亮`)
    );
    lightPill.addEventListener('click', () => onOpenQuickDrawer?.('lights'));
    pills.push(lightPill);
  }

  // 2. Conditional Indoor Temp & Humidity Badge (zero '--°C' when unconfigured!)
  const tempId = parseDeviceBinding(bindings.sensors?.temperature).entity;
  const humiId = parseDeviceBinding(bindings.sensors?.humidity).entity;
  if (tempId || humiId) {
    const envPill = el('span', 'pill');
    envPill.setAttribute('data-testid', 'pill-env');
    const parts = [];
    let anyOffline = false;

    if (tempId) {
      const ts = states[tempId];
      const val = Number.parseFloat(ts?.state);
      if (ts && ts.state !== 'unavailable' && ts.state !== 'unknown' && Number.isFinite(val)) {
        parts.push(`${val.toFixed(1)}°C`);
      } else {
        anyOffline = true;
      }
    }
    if (humiId) {
      const hs = states[humiId];
      const val = Number.parseFloat(hs?.state);
      if (hs && hs.state !== 'unavailable' && hs.state !== 'unknown' && Number.isFinite(val)) {
        parts.push(`${Math.round(val)}%`);
      } else {
        anyOffline = true;
      }
    }

    if (parts.length > 0) {
      envPill.append(el('span', '', parts.join(' · ')));
      if (anyOffline) {
        envPill.append(el('span', 'offline-badge', '部分离线'));
      }
    } else {
      envPill.append(el('span', '', '温湿度'), el('span', 'offline-badge', '离线'));
    }
    pills.push(envPill);
  }

  // 3. Clickable Running Climates Pill (shown ONLY when climates are bound)
  const climateIds = [
    ...new Set(
      Object.values(bindings.climates || {})
        .map((v) => parseDeviceBinding(v).entity)
        .filter(Boolean)
    )
  ];
  if (climateIds.length > 0) {
    let runningAc = 0;
    let offlineAc = 0;
    for (const cid of climateIds) {
      const cs = states[cid];
      if (!cs || cs.state === 'unavailable' || cs.state === 'unknown') {
        offlineAc++;
      } else if (cs.state !== 'off') {
        runningAc++;
      }
    }
    const acPill = el('button', `pill pill-clickable${runningAc > 0 ? ' active' : ''}`);
    acPill.type = 'button';
    acPill.setAttribute('data-testid', 'pill-climate');
    acPill.title = '点击打开多空调舒适度矩阵抽屉';
    if (offlineAc === climateIds.length) {
      acPill.append(el('span', '', '空调'), el('span', 'offline-badge', '离线'));
    } else {
      acPill.textContent = runningAc > 0 ? `${runningAc} 台空调运行` : '空调待机';
    }
    acPill.addEventListener('click', () => onOpenQuickDrawer?.('climates'));
    pills.push(acPill);
  }

  // 4. Conditional Curtains Pill (shown ONLY when curtains are bound)
  const curtainIds = [
    ...new Set(
      Object.values(bindings.curtains || {})
        .map((v) => parseDeviceBinding(v).entity)
        .filter(Boolean)
    )
  ];
  if (curtainIds.length > 0) {
    const positions = [];
    let offlineCover = 0;
    for (const covId of curtainIds) {
      const cs = states[covId];
      if (!cs || cs.state === 'unavailable' || cs.state === 'unknown') {
        offlineCover++;
      } else if (Number.isFinite(cs.attributes?.current_position)) {
        positions.push(Math.round(cs.attributes.current_position));
      } else {
        positions.push(cs.state === 'closed' ? 0 : 100);
      }
    }
    const curPill = el('span', 'pill');
    curPill.setAttribute('data-testid', 'pill-curtain');
    if (offlineCover === curtainIds.length) {
      curPill.append(el('span', '', '窗帘'), el('span', 'offline-badge', '离线'));
    } else {
      const avgPos = positions.length
        ? Math.round(positions.reduce((a, c) => a + c, 0) / positions.length)
        : 0;
      curPill.textContent = avgPos === 0 ? '窗帘已合' : `窗帘 ${avgPos}%`;
    }
    pills.push(curPill);
  }

  // 5. Clickable Standard `weather.*` Pill (shown ONLY when configured & present in states)
  const wxId = parseDeviceBinding(bindings.weather).entity;
  const wxSt = wxId ? states[wxId] : null;
  if (wxId && wxSt && wxSt.state !== 'unavailable' && wxSt.state !== 'unknown') {
    const condLabel = formatWeatherCondition(wxSt.state);
    const outTemp = Number.parseFloat(wxSt.attributes?.temperature);
    const wxText = Number.isFinite(outTemp) ? `${condLabel} ${Math.round(outTemp)}°C` : condLabel;
    const wxPill = el('button', 'pill pill-clickable');
    wxPill.type = 'button';
    wxPill.setAttribute('data-testid', 'pill-weather');
    wxPill.title = '点击查看室外温湿与天气预报';
    wxPill.textContent = wxText;
    wxPill.addEventListener('click', () => onOpenQuickDrawer?.('weather'));
    pills.push(wxPill);
  }

  // 6. Clickable Health Inspection Pill (shown ONLY when low-battery or offline issues exist)
  if (healthReport && healthReport.totalIssues > 0) {
    const healthPill = el('button', 'pill pill-clickable pill-warn');
    healthPill.type = 'button';
    healthPill.setAttribute('data-testid', 'pill-health');
    healthPill.title = '点击查看低电量与离线设备巡检清单';
    healthPill.textContent = `巡检 ${healthReport.totalIssues}`;
    healthPill.addEventListener('click', () => onOpenQuickDrawer?.('health'));
    pills.push(healthPill);
  }

  containerEl.replaceChildren(...pills);
}
