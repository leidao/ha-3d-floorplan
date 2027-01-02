/**
 * On-Demand Lightweight Slide-Over Quick Drawers for Header Capsules (`src/card/quick-drawers.js`):
 *   1. `lights`: Active Lights Drawer (single toggle + mandatory 2-step confirm "一键全关" + `exclude_all_off` whitelist)
 *   2. `climates`: Multi-AC Comfort Matrix Drawer (room temp, setpoint, mode, +/-, cross-room batch sync/off @ 220ms)
 *   3. `weather`: Standard HA `weather.*` Drawer (outdoor temp/humidity + `get_forecasts` cached 15 min, zero regional copy)
 *   4. `health`: Device Health Inspection Drawer (low battery `< battery_threshold` + `unavailable/unknown` offline list)
 */
import { el, parseDeviceBinding } from './dom.js';
import {
  HVAC_MODE_LABELS,
  filterAllOffLightTargets
} from './entity-catalog.js';
import { formatWeatherCondition } from './header-pills.js';

export const WEATHER_FORECAST_TTL_MS = 15 * 60 * 1000;
export const CLIMATE_MATRIX_STEP_DELAY_MS = 220;

const weatherForecastCache = new Map();

export function clearWeatherForecastCacheForTest() {
  weatherForecastCache.clear();
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Execute an array of callback tasks sequentially with `delayMs` spacing (default 220ms)
 * to avoid flooding Zigbee / Wi-Fi / IR gateways.
 */
export async function runSpacedBatch(tasks = [], delayMs = CLIMATE_MATRIX_STEP_DELAY_MS, sleepFn = defaultSleep) {
  let executed = 0;
  for (let i = 0; i < tasks.length; i++) {
    if (i > 0 && delayMs > 0) {
      await sleepFn(delayMs);
    }
    await tasks[i]();
    executed++;
  }
  return executed;
}

function normalizeForecastItems(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const row of rawList.slice(0, 6)) {
    if (!row || typeof row !== 'object') continue;
    const rawDt = row.datetime || row.date || '';
    let label = String(rawDt).slice(0, 10);
    const parsedMs = Date.parse(rawDt);
    if (Number.isFinite(parsedMs)) {
      const d = new Date(parsedMs);
      label = `${d.getMonth() + 1}/${d.getDate()}`;
    }
    const high = Number.parseFloat(row.temperature);
    const low = Number.parseFloat(row.templow);
    let tempText = '';
    if (Number.isFinite(low) && Number.isFinite(high)) {
      tempText = `${Math.round(low)}° ~ ${Math.round(high)}°C`;
    } else if (Number.isFinite(high)) {
      tempText = `${Math.round(high)}°C`;
    }
    out.push({
      label: label || '预报',
      condition: formatWeatherCondition(row.condition),
      tempText
    });
  }
  return out;
}

/**
 * Fetch standard HA `weather` forecasts via `get_forecasts` with a 15-minute memory cache.
 */
export async function fetchWeatherForecastCached({
  hass,
  weatherId,
  stateObj = null,
  nowMs = Date.now()
}) {
  if (!weatherId) return [];

  const cached = weatherForecastCache.get(weatherId);
  if (cached && nowMs - cached.ts < WEATHER_FORECAST_TTL_MS) {
    return cached.items;
  }

  let rawForecast = null;
  const targetDomain = 'weather';
  const targetService = 'get_forecasts';

  if (hass && typeof hass.callWS === 'function' && !hass.__isDemoMock) {
    try {
      const res = await hass.callWS({
        type: 'call_service',
        domain: targetDomain,
        service: targetService,
        service_data: { type: 'daily' },
        target: { entity_id: weatherId },
        return_response: true
      });
      const mapObj = res?.response || res;
      if (mapObj && Array.isArray(mapObj[weatherId]?.forecast)) {
        rawForecast = mapObj[weatherId].forecast;
      }
    } catch {
      // Fall back to legacy attributes.forecast if WS get_forecasts is unsupported
    }
  }

  if (!rawForecast && Array.isArray(stateObj?.attributes?.forecast)) {
    rawForecast = stateObj.attributes.forecast;
  }

  const items = normalizeForecastItems(rawForecast || []);
  weatherForecastCache.set(weatherId, { ts: nowMs, items });
  return items;
}

/**
 * Create on-demand controller for the 4 header pill quick drawers.
 */
export function createQuickDrawerController({
  hostShellEl,
  getHass,
  getNowMs,
  onToggleLight,
  onTurnOffLightItem,
  onClimateSetMode,
  onClimateSetTemp,
  onOpenDeviceDetail,
  sleepFn = defaultSleep
}) {
  const backdropEl = el('div', 'drawer-backdrop quick-drawer-backdrop');
  backdropEl.hidden = true;
  backdropEl.setAttribute('data-testid', 'quick-drawer-backdrop');

  const panelEl = el('aside', 'slide-drawer quick-slide-drawer');
  panelEl.hidden = true;
  panelEl.setAttribute('data-testid', 'quick-pill-drawer');
  panelEl.setAttribute('role', 'dialog');
  panelEl.setAttribute('aria-modal', 'true');

  const headerEl = el('div', 'slide-drawer-head');
  const titleBox = el('div', 'slide-drawer-title-box');
  const titleEl = el('h3', 'slide-drawer-title', '快捷状态');
  const subTitleEl = el('span', 'slide-drawer-sub', '');
  titleBox.append(titleEl, subTitleEl);

  const closeBtn = el('button', 'slide-drawer-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('data-testid', 'quick-drawer-close-btn');
  closeBtn.setAttribute('aria-label', '关闭快捷抽屉');
  headerEl.append(titleBox, closeBtn);

  const bodyEl = el('div', 'slide-drawer-body');
  panelEl.append(headerEl, bodyEl);

  let activeMode = null;
  let confirmAllOff = false;
  let batchSyncTemp = null;
  let batchStatusMsg = '';
  let weatherLoading = false;
  let weatherForecastItems = [];
  let weatherReqToken = 0;
  let latestSnapshot = {
    items: [],
    states: {},
    bindings: {},
    healthReport: null
  };

  function close() {
    if (!activeMode) return;
    activeMode = null;
    confirmAllOff = false;
    batchStatusMsg = '';
    weatherReqToken++;
    panelEl.classList.remove('is-open');
    backdropEl.classList.remove('is-open');
    panelEl.hidden = true;
    backdropEl.hidden = true;
    // Tear down body DOM on close so quick drawers remain lightweight & on-demand
    bodyEl.replaceChildren();
    hostShellEl?.classList.remove('drawer-locked');
  }

  backdropEl.addEventListener('click', () => close());
  closeBtn.addEventListener('click', () => close());

  function open(mode, snapshot = null) {
    if (snapshot) latestSnapshot = snapshot;
    activeMode = mode;
    confirmAllOff = false;
    batchStatusMsg = '';
    backdropEl.hidden = false;
    panelEl.hidden = false;
    backdropEl.classList.add('is-open');
    panelEl.classList.add('is-open');
    hostShellEl?.classList.add('drawer-locked');

    if (mode === 'weather') {
      triggerWeatherFetch();
    }
    renderBody();
  }

  function update(snapshot) {
    latestSnapshot = snapshot;
    if (!activeMode) return;
    renderBody();
  }

  function triggerWeatherFetch() {
    const wxId = parseDeviceBinding(latestSnapshot.bindings?.weather).entity;
    const wxSt = wxId ? latestSnapshot.states?.[wxId] : null;
    if (!wxId) {
      weatherForecastItems = [];
      weatherLoading = false;
      return;
    }
    const token = ++weatherReqToken;
    weatherLoading = true;
    const nowMs = getNowMs?.() ?? Date.now();
    fetchWeatherForecastCached({
      hass: getHass?.(),
      weatherId: wxId,
      stateObj: wxSt,
      nowMs
    }).then((items) => {
      if (token !== weatherReqToken || activeMode !== 'weather') return;
      weatherLoading = false;
      weatherForecastItems = items;
      renderBody();
    });
  }

  function renderLightsDrawer() {
    const { items, bindings } = latestSnapshot;
    const { litItems, targets, protectedItems } = filterAllOffLightTargets(
      items,
      bindings?.exclude_all_off
    );

    titleEl.textContent = '活跃照明控制';
    subTitleEl.textContent =
      litItems.length > 0 ? `当前共有 ${litItems.length} 路照明开启` : '当前全屋照明均已关闭';

    const stack = el('div', 'drawer-section-stack');
    stack.setAttribute('data-testid', 'quick-drawer-lights');

    // Top "一键全关" card with mandatory secondary confirmation & exclude_all_off protection
    if (litItems.length > 0) {
      const actionCard = el('div', 'drawer-info-card');
      if (protectedItems.length > 0) {
        const wlNote = el(
          'div',
          'quick-whitelist-note',
          `已保护 ${protectedItems.length} 路常亮白名单灯具，全关时自动跳过防摸黑`
        );
        wlNote.setAttribute('data-testid', 'quick-lights-whitelist-note');
        actionCard.append(wlNote);
      }

      if (targets.length === 0) {
        actionCard.append(el('div', 'tile-sub', '当前亮着的灯具均在常亮保护白名单内'));
      } else if (!confirmAllOff) {
        const allOffBtn = el(
          'button',
          'drawer-primary-btn',
          `一键全关（${targets.length} 盏）`
        );
        allOffBtn.type = 'button';
        allOffBtn.setAttribute('data-testid', 'quick-lights-all-off-btn');
        allOffBtn.addEventListener('click', () => {
          confirmAllOff = true;
          renderBody();
        });
        actionCard.append(allOffBtn);
      } else {
        const confirmRow = el('div', 'quick-confirm-bar');
        confirmRow.setAttribute('data-testid', 'quick-lights-confirm-bar');
        confirmRow.append(
          el('span', 'quick-confirm-txt', `确认关闭 ${targets.length} 盏照明？`)
        );
        const btnWrap = el('div', 'scene-confirm-actions');
        const cancelBtn = el('button', 'drawer-secondary-btn', '取消');
        cancelBtn.type = 'button';
        cancelBtn.setAttribute('data-testid', 'quick-lights-cancel-btn');
        cancelBtn.addEventListener('click', () => {
          confirmAllOff = false;
          renderBody();
        });

        const execBtn = el('button', 'drawer-primary-btn', '确认全关');
        execBtn.type = 'button';
        execBtn.setAttribute('data-testid', 'quick-lights-confirm-btn');
        execBtn.addEventListener('click', () => {
          confirmAllOff = false;
          for (const t of targets) {
            if (onTurnOffLightItem) {
              onTurnOffLightItem(t);
            } else {
              onToggleLight?.(t.activeEntityId || t.entityId);
            }
          }
          renderBody();
        });
        btnWrap.append(cancelBtn, execBtn);
        confirmRow.append(btnWrap);
        actionCard.append(confirmRow);
      }
      stack.append(actionCard);
    }

    if (litItems.length === 0) {
      stack.append(el('div', 'drawer-info-card empty-state-card', '当前没有正在亮着的灯具'));
    } else {
      for (const item of litItems) {
        const isProtected = protectedItems.includes(item);
        const row = el('div', 'dev-row-card is-on');
        row.setAttribute('data-quick-light-id', item.entityId);

        const infoBtn = el('button', 'dev-row-main');
        infoBtn.type = 'button';
        const nameLine = el('div', 'dev-row-name-line');
        nameLine.append(el('span', 'tile-name', item.name));
        if (isProtected) {
          nameLine.append(el('span', 'fallback-mini-tag', '常亮白名单'));
        }
        const bri = Number.isFinite(item.stateObj?.attributes?.brightness)
          ? `亮度 ${Math.max(1, Math.round((item.stateObj.attributes.brightness / 255) * 100))}%`
          : '开启中';
        infoBtn.append(nameLine, el('span', 'tile-sub', `${item.roomName} · ${bri}`));
        infoBtn.addEventListener('click', () => {
          close();
          onOpenDeviceDetail?.(item);
        });

        const toggleBtn = el('button', 'toggle-btn', '关灯');
        toggleBtn.type = 'button';
        toggleBtn.setAttribute('data-testid', `quick-light-toggle-${item.entityId}`);
        toggleBtn.addEventListener('click', () => {
          onToggleLight?.(item.activeEntityId || item.entityId);
        });

        row.append(infoBtn, toggleBtn);
        stack.append(row);
      }
    }

    bodyEl.replaceChildren(stack);
  }

  function renderClimatesDrawer() {
    const climates = (latestSnapshot.items || []).filter((it) => it.kind === 'climate');
    const onlineClimates = climates.filter((it) => !it.isOffline);
    const runningClimates = onlineClimates.filter((it) => it.stateObj?.state !== 'off');

    titleEl.textContent = '全屋空调舒适度矩阵';
    subTitleEl.textContent = `${runningClimates.length}/${climates.length} 台空调运行中`;

    if (batchSyncTemp === null) {
      const seedAc = runningClimates[0] || onlineClimates[0];
      const seedT = seedAc?.stateObj?.attributes?.temperature;
      batchSyncTemp = Number.isFinite(seedT) ? seedT : 26;
    }

    const stack = el('div', 'drawer-section-stack');
    stack.setAttribute('data-testid', 'quick-drawer-climates');

    // Cross-room batch sync bar (220ms sequential dispatch)
    if (onlineClimates.length >= 2) {
      const batchCard = el('div', 'drawer-info-card');
      batchCard.append(el('div', 'drawer-meta-label', '跨房批量调控（间隔 220ms 顺序下发）'));

      const ctrlRow = el('div', 'climate-row');
      const stepper = el('div', 'stepper');
      const downBtn = el('button', 'step-btn', '−');
      downBtn.type = 'button';
      downBtn.addEventListener('click', () => {
        batchSyncTemp = Math.max(16, Number((batchSyncTemp - 0.5).toFixed(1)));
        renderBody();
      });
      const valEl = el('span', 'step-val', `${batchSyncTemp.toFixed(1)}°C`);
      const upBtn = el('button', 'step-btn', '+');
      upBtn.type = 'button';
      upBtn.addEventListener('click', () => {
        batchSyncTemp = Math.min(30, Number((batchSyncTemp + 0.5).toFixed(1)));
        renderBody();
      });
      stepper.append(downBtn, valEl, upBtn);

      const btnGroup = el('div', 'mode-pills');
      const syncBtn = el('button', 'mode-btn active', '同步同温');
      syncBtn.type = 'button';
      syncBtn.setAttribute('data-testid', 'quick-climate-sync-btn');
      syncBtn.addEventListener('click', async () => {
        const targetT = batchSyncTemp;
        const refMode =
          runningClimates[0]?.stateObj?.state && runningClimates[0].stateObj.state !== 'off'
            ? runningClimates[0].stateObj.state
            : 'cool';
        batchStatusMsg = `正在顺序同步 ${onlineClimates.length} 台空调至 ${targetT.toFixed(1)}°C…`;
        renderBody();
        const tasks = onlineClimates.map((ac) => async () => {
          const modes = ac.stateObj?.attributes?.hvac_modes || [];
          if (ac.stateObj?.state === 'off' && modes.includes(refMode)) {
            onClimateSetMode?.(ac.entityId, refMode);
          }
          onClimateSetTemp?.(ac.entityId, targetT);
        });
        await runSpacedBatch(tasks, CLIMATE_MATRIX_STEP_DELAY_MS, sleepFn);
        batchStatusMsg = `已同步 ${onlineClimates.length} 台空调至 ${targetT.toFixed(1)}°C`;
        if (activeMode === 'climates') renderBody();
      });

      const allOffBtn = el('button', 'mode-btn', '全屋关空调');
      allOffBtn.type = 'button';
      allOffBtn.setAttribute('data-testid', 'quick-climate-all-off-btn');
      allOffBtn.addEventListener('click', async () => {
        const activeList = onlineClimates.filter((ac) => ac.stateObj?.state !== 'off');
        if (activeList.length === 0) {
          batchStatusMsg = '全屋空调均已处于关闭状态';
          renderBody();
          return;
        }
        batchStatusMsg = `正在顺序关闭 ${activeList.length} 台空调…`;
        renderBody();
        const tasks = activeList.map((ac) => async () => {
          onClimateSetMode?.(ac.entityId, 'off');
        });
        await runSpacedBatch(tasks, CLIMATE_MATRIX_STEP_DELAY_MS, sleepFn);
        batchStatusMsg = `已顺序关闭 ${activeList.length} 台空调`;
        if (activeMode === 'climates') renderBody();
      });

      btnGroup.append(syncBtn, allOffBtn);
      ctrlRow.append(stepper, btnGroup);
      batchCard.append(ctrlRow);

      if (batchStatusMsg) {
        const note = el('div', 'scene-result-banner', batchStatusMsg);
        note.setAttribute('data-testid', 'quick-climate-batch-status');
        batchCard.append(note);
      }
      stack.append(batchCard);
    }

    for (const ac of climates) {
      const st = ac.stateObj;
      const isOff = ac.isOffline || !st || st.state === 'off';
      const card = el('div', `device-tile${!isOff ? ' is-on' : ''}${ac.isOffline ? ' is-offline' : ''}`);
      card.setAttribute('data-quick-climate-id', ac.entityId);

      const head = el('div', 'tile-head');
      const info = el('div', 'tile-info');
      const curT = Number.isFinite(st?.attributes?.current_temperature)
        ? `室温 ${st.attributes.current_temperature}°C`
        : '室温 —';
      const setT = Number.isFinite(st?.attributes?.temperature)
        ? `设定 ${st.attributes.temperature}°C`
        : '';
      info.append(
        el('span', 'tile-name', `${ac.roomName} · ${ac.name}`),
        el(
          'span',
          'tile-sub',
          ac.isOffline
            ? '当前离线'
            : [HVAC_MODE_LABELS[st.state] || st.state, curT, setT].filter(Boolean).join(' · ')
        )
      );
      info.addEventListener('click', () => {
        close();
        onOpenDeviceDetail?.(ac);
      });
      head.append(info);
      card.append(head);

      if (!ac.isOffline && st) {
        const hvacModes =
          Array.isArray(st.attributes?.hvac_modes) && st.attributes.hvac_modes.length
            ? st.attributes.hvac_modes
            : ['off', 'cool', 'heat', 'auto'];
        const step =
          Number.isFinite(st.attributes?.target_temp_step) && st.attributes.target_temp_step > 0
            ? st.attributes.target_temp_step
            : 0.5;
        const minT = Number.isFinite(st.attributes?.min_temp) ? st.attributes.min_temp : 16;
        const maxT = Number.isFinite(st.attributes?.max_temp) ? st.attributes.max_temp : 30;
        const targetT = Number.isFinite(st.attributes?.temperature) ? st.attributes.temperature : 25;
        const adjustable = st.state !== 'off' && st.state !== 'fan_only';

        const row = el('div', 'climate-row');
        const modesEl = el('div', 'mode-pills');
        for (const m of hvacModes) {
          const mb = el('button', `mode-btn${st.state === m ? ' active' : ''}`, HVAC_MODE_LABELS[m] || m);
          mb.type = 'button';
          mb.addEventListener('click', () => onClimateSetMode?.(ac.entityId, m));
          modesEl.append(mb);
        }

        const stepper = el('div', `stepper${adjustable ? '' : ' is-disabled'}`);
        const minus = el('button', 'step-btn', '−');
        minus.type = 'button';
        minus.disabled = !adjustable || targetT <= minT;
        minus.addEventListener('click', () => {
          const next = Math.max(minT, Number((targetT - step).toFixed(2)));
          onClimateSetTemp?.(ac.entityId, next);
        });
        const plus = el('button', 'step-btn', '+');
        plus.type = 'button';
        plus.disabled = !adjustable || targetT >= maxT;
        plus.addEventListener('click', () => {
          const next = Math.min(maxT, Number((targetT + step).toFixed(2)));
          onClimateSetTemp?.(ac.entityId, next);
        });
        stepper.append(minus, el('span', 'step-val', `${targetT.toFixed(1)}°C`), plus);
        row.append(modesEl, stepper);
        card.append(row);
      }

      stack.append(card);
    }

    bodyEl.replaceChildren(stack);
  }

  function renderWeatherDrawer() {
    const wxId = parseDeviceBinding(latestSnapshot.bindings?.weather).entity;
    const wxSt = wxId ? latestSnapshot.states?.[wxId] : null;

    titleEl.textContent = '室外天气与预报';
    subTitleEl.textContent = wxSt?.attributes?.friendly_name || wxId || '标准天气实体';

    const stack = el('div', 'drawer-section-stack');
    stack.setAttribute('data-testid', 'quick-drawer-weather');

    if (!wxSt || wxSt.state === 'unavailable' || wxSt.state === 'unknown') {
      stack.append(el('div', 'drawer-info-card empty-state-card', '天气实体当前离线或未就绪'));
      bodyEl.replaceChildren(stack);
      return;
    }

    const nowCard = el('div', 'drawer-info-card');
    const cond = formatWeatherCondition(wxSt.state);
    const temp = Number.parseFloat(wxSt.attributes?.temperature);
    const humi = Number.parseFloat(wxSt.attributes?.humidity);
    const wind = Number.parseFloat(wxSt.attributes?.wind_speed);

    const heroRow = el('div', 'env-primary-row');
    heroRow.append(
      el('span', 'env-big-temp', Number.isFinite(temp) ? `${temp.toFixed(1)}°C` : cond),
      el('span', 'env-inline-humi', Number.isFinite(temp) ? cond : '')
    );
    nowCard.append(heroRow);

    const metaParts = [];
    if (Number.isFinite(humi)) metaParts.push(`相对湿度 ${Math.round(humi)}%`);
    if (Number.isFinite(wind)) {
      const unit = wxSt.attributes?.wind_speed_unit || 'km/h';
      metaParts.push(`风速 ${wind} ${unit}`);
    }
    if (metaParts.length > 0) {
      nowCard.append(el('div', 'tile-sub', metaParts.join(' · ')));
    }
    stack.append(nowCard);

    const fcCard = el('div', 'drawer-info-card');
    fcCard.append(el('div', 'drawer-meta-label', '未来天气预报'));
    if (weatherLoading) {
      fcCard.append(el('div', 'tile-sub', '正在同步天气预报…'));
    } else if (weatherForecastItems.length === 0) {
      fcCard.append(el('div', 'tile-sub', '当前天气实体未返回分日预报明细'));
    } else {
      const list = el('div', 'drawer-cap-list');
      list.setAttribute('data-testid', 'quick-weather-forecast-list');
      for (const fc of weatherForecastItems) {
        const row = el('div', 'drawer-cap-item');
        row.append(
          el('span', 'cap-k', `${fc.label} · ${fc.condition}`),
          el('span', 'cap-v', fc.tempText || '—')
        );
        list.append(row);
      }
      fcCard.append(list);
    }
    stack.append(fcCard);

    bodyEl.replaceChildren(stack);
  }

  function renderHealthDrawer() {
    const report = latestSnapshot.healthReport || {
      threshold: 20,
      lowBattery: [],
      offline: [],
      degraded: [],
      totalIssues: 0
    };

    titleEl.textContent = '设备健康巡检';
    subTitleEl.textContent =
      report.totalIssues > 0
        ? `发现 ${report.totalIssues} 项待关注设备提醒`
        : '全屋设备通讯与电量正常';

    const stack = el('div', 'drawer-section-stack');
    stack.setAttribute('data-testid', 'quick-drawer-health');

    if (report.totalIssues === 0) {
      stack.append(
        el('div', 'drawer-info-card empty-state-card', '所有绑定设备均在线，未发现低电量传感器')
      );
      bodyEl.replaceChildren(stack);
      return;
    }

    if (report.lowBattery.length > 0) {
      const batCard = el('div', 'drawer-info-card');
      batCard.setAttribute('data-testid', 'quick-health-battery-list');
      batCard.append(
        el('div', 'drawer-meta-label', `低电量提醒（< ${report.threshold}%）`)
      );
      const list = el('div', 'drawer-cap-list');
      for (const b of report.lowBattery) {
        const row = el('div', 'drawer-cap-item');
        row.append(el('span', 'cap-k', b.name), el('span', 'cap-v warn-text', `${b.level}%`));
        list.append(row);
      }
      batCard.append(list);
      stack.append(batCard);
    }

    if (report.offline.length > 0 || report.degraded.length > 0) {
      const offCard = el('div', 'drawer-info-card');
      offCard.setAttribute('data-testid', 'quick-health-offline-list');
      offCard.append(el('div', 'drawer-meta-label', '离线或物理墙控降级设备'));
      const list = el('div', 'drawer-cap-list');
      for (const o of [...report.offline, ...report.degraded]) {
        const row = el('div', 'drawer-cap-item');
        row.append(
          el('span', 'cap-k', `${o.roomName} · ${o.name}`),
          el('span', 'cap-v', o.reason)
        );
        list.append(row);
      }
      offCard.append(list);
      stack.append(offCard);
    }

    bodyEl.replaceChildren(stack);
  }

  function renderBody() {
    if (!activeMode) return;
    if (activeMode === 'lights') renderLightsDrawer();
    else if (activeMode === 'climates') renderClimatesDrawer();
    else if (activeMode === 'weather') renderWeatherDrawer();
    else if (activeMode === 'health') renderHealthDrawer();
  }

  return {
    backdropEl,
    panelEl,
    isOpen: () => Boolean(activeMode),
    getMode: () => activeMode,
    open,
    update,
    close
  };
}
