/**
 * Overview Sidebar Panels & Device Tile Renderer (`src/card/overview-panels.js`).
 * Extracted from `ha-3d-home-card.js` to keep the CustomElement shell slim and focused on lifecycle.
 */
import { el, parseDeviceBinding } from './dom.js';
import {
  COLOR_BRIGHTNESS_MODES,
  HVAC_MODE_LABELS,
  deriveCoverCapabilities
} from './entity-catalog.js';

export function formatDeviceStatusText(item, st, pendingCovers, nowMs = Date.now()) {
  if (!st) return '未就绪';
  if (item.kind === 'light') {
    if (item.usingFallback) {
      return st.state === 'on' ? '墙控供电开启' : '墙控已断电';
    }
    if (st.state !== 'on') return '已关闭';
    if (Number.isFinite(st.attributes?.brightness)) {
      return `亮度 ${Math.max(1, Math.round((st.attributes.brightness / 255) * 100))}%`;
    }
    return '照明中';
  }
  if (item.kind === 'switch') {
    return st.state === 'on' ? '运行中' : '已关闭';
  }
  if (item.kind === 'climate') {
    const modeName = HVAC_MODE_LABELS[st.state] || st.state;
    const curT = Number.isFinite(st.attributes?.current_temperature)
      ? ` · 室温 ${st.attributes.current_temperature}°C`
      : '';
    return `${modeName}${curT}`;
  }
  if (item.kind === 'cover') {
    const pos = Number.isFinite(st.attributes?.current_position)
      ? Math.round(st.attributes.current_position)
      : st.state === 'open'
        ? 100
        : 0;
    const baseText = pos === 0 ? '已闭合' : `开启 ${pos}%`;
    const pending = pendingCovers?.get?.(item.entityId);
    if (pending && nowMs <= pending.expiresAt) {
      return `${pending.label}（当前 ${baseText}）`;
    }
    if (st.state === 'opening') return `正在开帘（当前 ${pos}%）`;
    if (st.state === 'closing') return `正在关帘（当前 ${pos}%）`;
    return baseText;
  }
  return st.state;
}

export function collectEnvSensorData({ states = {}, bindings = {}, metadataRooms = [] } = {}) {
  const metaRooms = (metadataRooms || []).filter((r) => r.type !== 'bay');
  const readNum = (rawSpec) => {
    const eid = parseDeviceBinding(rawSpec).entity;
    if (!eid || !states[eid]) return null;
    const st = states[eid];
    if (st.state === 'unavailable' || st.state === 'unknown') return null;
    const v = Number.parseFloat(st.state);
    return Number.isFinite(v) ? v : null;
  };

  const mainTemp = readNum(bindings.sensors?.temperature);
  const mainHumi = readNum(bindings.sensors?.humidity);
  const roomReadings = [];
  const roomEnvTextById = new Map();

  for (const r of metaRooms) {
    const rs = bindings.room_sensors?.[r.id];
    let rTemp = rs ? readNum(rs.temperature) : null;
    const rHumi = rs ? readNum(rs.humidity) : null;

    if (rTemp === null && bindings.climates?.[r.id]) {
      const acId = parseDeviceBinding(bindings.climates[r.id]).entity;
      const acSt = acId ? states[acId] : null;
      if (
        acSt &&
        acSt.state !== 'unavailable' &&
        Number.isFinite(acSt.attributes?.current_temperature)
      ) {
        rTemp = Number(acSt.attributes.current_temperature);
      }
    }

    if (rTemp !== null || rHumi !== null) {
      const parts = [];
      if (rTemp !== null) parts.push(`${rTemp.toFixed(1)}°C`);
      if (rHumi !== null) parts.push(`${Math.round(rHumi)}%`);
      roomReadings.push({
        roomId: r.id,
        roomName: r.name,
        temp: rTemp,
        humi: rHumi,
        text: parts.join(' · ')
      });
      roomEnvTextById.set(r.id, parts.join(' '));
    }
  }

  if ((mainTemp !== null || mainHumi !== null) && roomEnvTextById.size === 0 && metaRooms[0]) {
    const p = [];
    if (mainTemp !== null) p.push(`${mainTemp.toFixed(1)}°C`);
    if (mainHumi !== null) p.push(`${Math.round(mainHumi)}%`);
    roomEnvTextById.set(metaRooms[0].id, p.join(' '));
  }

  const hasConfiguredIndoor = Boolean(
    bindings.sensors?.temperature ||
      bindings.sensors?.humidity ||
      Object.keys(bindings.room_sensors || {}).length > 0
  );

  const tempRooms = roomReadings.filter((x) => x.temp !== null);
  const humiRooms = roomReadings.filter((x) => x.humi !== null);
  const indoorTemp =
    mainTemp !== null
      ? mainTemp
      : hasConfiguredIndoor && tempRooms.length > 0
        ? tempRooms.reduce((a, c) => a + c.temp, 0) / tempRooms.length
        : null;
  const indoorHumi =
    mainHumi !== null
      ? mainHumi
      : hasConfiguredIndoor && humiRooms.length > 0
        ? humiRooms.reduce((a, c) => a + c.humi, 0) / humiRooms.length
        : null;

  const wxId = parseDeviceBinding(bindings.weather).entity;
  const wxSt = wxId ? states[wxId] : null;
  const outTemp =
    hasConfiguredIndoor &&
    wxSt &&
    wxSt.state !== 'unavailable' &&
    Number.isFinite(wxSt.attributes?.temperature)
      ? Number(wxSt.attributes.temperature)
      : null;
  const outHumi =
    hasConfiguredIndoor &&
    wxSt &&
    wxSt.state !== 'unavailable' &&
    Number.isFinite(wxSt.attributes?.humidity)
      ? Number(wxSt.attributes.humidity)
      : null;

  return {
    hasConfiguredIndoor,
    indoorTemp,
    indoorHumi,
    outTemp,
    outHumi,
    roomReadings,
    roomEnvTextById
  };
}

export function renderEnvSplitCard({ envCardEl, env, expanded = false }) {
  if (!envCardEl) return;
  if (!env.hasConfiguredIndoor || (env.indoorTemp === null && env.indoorHumi === null)) {
    envCardEl.hidden = true;
    envCardEl.replaceChildren();
    return;
  }

  const hasOutdoor = env.outTemp !== null;
  const splitMain = el('div', `env-split-main${hasOutdoor ? '' : ' single-col'}`);

  const indoorBox = el('div', 'env-half indoor');
  indoorBox.setAttribute('data-testid', 'env-indoor-pane');
  const inHead = el('div', 'env-tag-row');
  inHead.append(
    el('span', '', '室内环境'),
    env.roomReadings.length > 0
      ? el('span', '', expanded ? '收起 ▴' : `${env.roomReadings.length} 间 ▾`)
      : el('span', '', '')
  );
  const inVals = el('div', 'env-primary-row');
  if (env.indoorTemp !== null) {
    inVals.append(el('span', 'env-big-temp', `${env.indoorTemp.toFixed(1)}°C`));
  }
  if (env.indoorHumi !== null) {
    inVals.append(el('span', 'env-inline-humi', `湿度 ${Math.round(env.indoorHumi)}%`));
  }
  indoorBox.append(inHead, inVals);
  splitMain.append(indoorBox);

  if (hasOutdoor) {
    const outdoorBox = el('div', 'env-half outdoor');
    outdoorBox.setAttribute('data-testid', 'env-outdoor-pane');
    const outHead = el('div', 'env-tag-row');
    outHead.append(el('span', '', '室外实况'));
    const outVals = el('div', 'env-primary-row');
    outVals.append(el('span', 'env-big-temp', `${env.outTemp.toFixed(1)}°C`));
    if (env.outHumi !== null) {
      outVals.append(el('span', 'env-inline-humi', `湿度 ${Math.round(env.outHumi)}%`));
    }
    outdoorBox.append(outHead, outVals);
    splitMain.append(outdoorBox);
  }

  const children = [splitMain];
  if (expanded && env.roomReadings.length > 0) {
    const detailGrid = el('div', 'env-room-breakdown');
    detailGrid.setAttribute('data-testid', 'env-room-breakdown');
    for (const rr of env.roomReadings) {
      const cell = el('div', 'env-mini-room');
      cell.append(el('span', 'env-mini-name', rr.roomName), el('span', 'env-mini-val', rr.text));
      detailGrid.append(cell);
    }
    children.push(detailGrid);
  }

  envCardEl.replaceChildren(...children);
  envCardEl.hidden = false;
}

function buildSliderRow(labelText, min, max, value, unit, onChange, sliderAttrName, step = 1) {
  const row = el('div', 'slider-row');
  const lbl = el('span', 'slider-label', labelText);
  const input = document.createElement('input');
  input.type = 'range';
  input.className = `slider-input${sliderAttrName === 'kelvin' ? ' kelvin-gradient' : ''}`;
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.setAttribute('data-slider', sliderAttrName);

  const valEl = el('span', 'slider-val', `${value}${unit}`);
  const handleInput = () => {
    const num = Number(input.value);
    valEl.textContent = `${num}${unit}`;
    onChange(num);
  };
  input.addEventListener('input', handleInput);
  input.addEventListener('change', handleInput);

  row.append(lbl, input, valEl);
  return row;
}

function buildHonestCoverSliderRow(reportedPos, onCommitPosition) {
  const row = el('div', 'slider-row');
  const lbl = el('span', 'slider-label', '开合');
  const input = document.createElement('input');
  input.type = 'range';
  input.className = 'slider-input';
  input.min = '0';
  input.max = '100';
  input.step = '1';
  input.value = String(reportedPos);
  input.setAttribute('data-slider', 'position');

  const valEl = el('span', 'slider-val', `${reportedPos}%`);
  valEl.setAttribute('data-testid', 'cover-reported-pos');

  const handleTrigger = () => {
    onCommitPosition(Number(input.value));
  };
  input.addEventListener('input', handleTrigger);
  input.addEventListener('change', handleTrigger);

  row.append(lbl, input, valEl);
  return row;
}

export function buildDeviceControlTile(
  item,
  {
    insideDrawer = false,
    favorites = new Set(),
    pendingCovers = null,
    nowMs = Date.now(),
    getLiveState,
    onOpenDrawer,
    onToggleBinary,
    onOptimisticCall,
    onCoverCall
  }
) {
  const st = item.stateObj;
  const isOffline = item.isOffline;
  const isOn =
    !isOffline &&
    (item.kind === 'cover'
      ? (st.attributes?.current_position ?? (st.state === 'open' ? 100 : 0)) > 0
      : st.state !== 'off');

  const tile = el('div', `device-tile${isOn ? ' is-on' : ''}${isOffline ? ' is-offline' : ''}`);
  tile.setAttribute('data-entity-id', item.entityId);
  if (item.activeEntityId) {
    tile.setAttribute('data-active-entity-id', item.activeEntityId);
  }
  tile.setAttribute('data-device-kind', item.kind);

  const head = el('div', 'tile-head');
  const info = el('div', 'tile-info');
  const isFav = favorites.has(item.entityId);
  const nameEl = el('span', 'tile-name', `${isFav ? '★ ' : ''}${item.name}`);
  const subEl = el('span', 'tile-sub');

  if (isOffline) {
    subEl.append(el('span', '', `${item.roomName} · `), el('span', 'offline-badge', '离线'));
  } else {
    subEl.textContent = `${item.roomName} · ${formatDeviceStatusText(item, st, pendingCovers, nowMs)}`;
  }
  info.append(nameEl, subEl);
  if (!insideDrawer) {
    info.title = '点击打开设备详情与历史趋势抽屉';
    info.addEventListener('click', () => onOpenDrawer?.(item));
  }
  head.append(info);

  if (item.kind === 'light' || item.kind === 'switch') {
    const controlTargetId = item.activeEntityId || item.entityId;
    const toggleLabel = isOffline
      ? '离线'
      : item.usingFallback
        ? isOn
          ? '墙控供电中'
          : '墙控已断电'
        : isOn
          ? '已开启'
          : '已关闭';
    const toggleBtn = el('button', 'toggle-btn', toggleLabel);
    toggleBtn.type = 'button';
    toggleBtn.disabled = isOffline;
    toggleBtn.setAttribute('data-action', 'toggle');
    toggleBtn.addEventListener('click', () => onToggleBinary?.(controlTargetId));
    head.append(toggleBtn);
    tile.append(head);

    if (item.usingFallback && !isOffline) {
      const fbNotice = el(
        'div',
        'fallback-badge',
        item.lightKind === 'strip' || item.name.includes('灯带')
          ? '仅确认供电 · 调光待灯带上线'
          : '仅确认供电 · 调光待主灯上线'
      );
      fbNotice.setAttribute('data-testid', 'fallback-badge');
      tile.append(fbNotice);
    } else if (item.kind === 'light' && !isOffline) {
      const modes = Array.isArray(st.attributes?.supported_color_modes)
        ? st.attributes.supported_color_modes
        : [];
      const supportsBrightness =
        modes.some((m) => COLOR_BRIGHTNESS_MODES.has(m)) ||
        Number.isFinite(st.attributes?.brightness);
      const supportsColorTemp = modes.includes('color_temp');

      if (supportsBrightness) {
        const briPct =
          st.state === 'on'
            ? Math.max(1, Math.round(((st.attributes?.brightness ?? 255) / 255) * 100))
            : 0;
        tile.append(
          buildSliderRow(
            '亮度',
            1,
            100,
            briPct || 100,
            '%',
            (val) => {
              const bri255 = Math.max(3, Math.min(255, Math.round((val / 100) * 255)));
              onOptimisticCall?.(
                item.entityId,
                { state: 'on', attributes: { brightness: bri255 } },
                'light',
                'turn_on',
                { brightness: bri255 }
              );
            },
            'brightness'
          )
        );
      }

      if (supportsColorTemp) {
        const minK = Number.isFinite(st.attributes?.min_color_temp_kelvin)
          ? st.attributes.min_color_temp_kelvin
          : 2700;
        const maxK = Number.isFinite(st.attributes?.max_color_temp_kelvin)
          ? st.attributes.max_color_temp_kelvin
          : 6500;
        const curK = Number.isFinite(st.attributes?.color_temp_kelvin)
          ? st.attributes.color_temp_kelvin
          : 3200;
        tile.append(
          buildSliderRow(
            '色温',
            minK,
            maxK,
            curK,
            'K',
            (val) => {
              onOptimisticCall?.(
                item.entityId,
                { state: 'on', attributes: { color_temp_kelvin: val } },
                'light',
                'turn_on',
                { color_temp_kelvin: val }
              );
            },
            'kelvin',
            100
          )
        );
      }
    }
  } else if (item.kind === 'climate') {
    tile.append(head);
    if (!isOffline) {
      const hvacModes =
        Array.isArray(st.attributes?.hvac_modes) && st.attributes.hvac_modes.length
          ? st.attributes.hvac_modes
          : ['off', 'cool', 'heat', 'auto'];
      const hasTargetTemp = Number.isFinite(st.attributes?.temperature);
      const targetTemp = hasTargetTemp ? st.attributes.temperature : 25;
      const minTemp = Number.isFinite(st.attributes?.min_temp) ? st.attributes.min_temp : 16;
      const maxTemp = Number.isFinite(st.attributes?.max_temp) ? st.attributes.max_temp : 30;
      const step =
        Number.isFinite(st.attributes?.target_temp_step) && st.attributes.target_temp_step > 0
          ? st.attributes.target_temp_step
          : 0.5;
      const tempAdjustable = st.state !== 'off' && st.state !== 'fan_only' && hasTargetTemp;

      const row = el('div', 'climate-row');
      const modeWrap = el('div', 'mode-pills');
      for (const mode of hvacModes) {
        const mBtn = el(
          'button',
          `mode-btn${st.state === mode ? ' active' : ''}`,
          HVAC_MODE_LABELS[mode] || mode
        );
        mBtn.type = 'button';
        mBtn.setAttribute('data-hvac-mode', mode);
        mBtn.addEventListener('click', () => {
          onOptimisticCall?.(
            item.entityId,
            { state: mode },
            'climate',
            'set_hvac_mode',
            { hvac_mode: mode }
          );
        });
        modeWrap.append(mBtn);
      }

      const stepper = el('div', `stepper${tempAdjustable ? '' : ' is-disabled'}`);
      const minusBtn = el('button', 'step-btn', '−');
      minusBtn.type = 'button';
      minusBtn.disabled = !tempAdjustable || targetTemp <= minTemp;
      minusBtn.setAttribute('data-action', 'temp-down');

      const valSpan = el('span', 'step-val', hasTargetTemp ? `${targetTemp.toFixed(1)}°C` : '待机');

      const plusBtn = el('button', 'step-btn', '+');
      plusBtn.type = 'button';
      plusBtn.disabled = !tempAdjustable || targetTemp >= maxTemp;
      plusBtn.setAttribute('data-action', 'temp-up');

      const adjustTemp = (delta) => {
        const liveSt = getLiveState?.(item.entityId);
        if (!liveSt || liveSt.state === 'off' || liveSt.state === 'fan_only') return;
        const cur = Number.isFinite(liveSt.attributes?.temperature)
          ? liveSt.attributes.temperature
          : targetTemp;
        const inv = 1 / step;
        const stepped = Math.round((cur + delta) * inv) / inv;
        const nextT = Math.max(minTemp, Math.min(maxTemp, Number(stepped.toFixed(2))));
        onOptimisticCall?.(
          item.entityId,
          { state: liveSt.state, attributes: { temperature: nextT } },
          'climate',
          'set_temperature',
          { temperature: nextT }
        );
      };

      minusBtn.addEventListener('click', () => adjustTemp(-step));
      plusBtn.addEventListener('click', () => adjustTemp(step));
      stepper.append(minusBtn, valSpan, plusBtn);
      row.append(modeWrap, stepper);
      tile.append(row);
    }
  } else if (item.kind === 'cover') {
    const pending = pendingCovers?.get?.(item.entityId);
    const caps = deriveCoverCapabilities(st, pending, nowMs);
    const curPos = !isOffline
      ? Number.isFinite(st.attributes?.current_position)
        ? Math.round(st.attributes.current_position)
        : st.state === 'open'
          ? 100
          : 0
      : 0;

    const actionsWrap = el('div', 'cover-actions');
    if (caps.canOpen) {
      const openBtn = el('button', 'cover-act-btn', '开帘');
      openBtn.type = 'button';
      openBtn.disabled = isOffline;
      openBtn.setAttribute('data-action', 'cover-open');
      openBtn.addEventListener('click', () => {
        onCoverCall?.(
          item.entityId,
          'open_cover',
          {},
          { targetPos: 100, label: '正在开帘 → 100%' }
        );
      });
      actionsWrap.append(openBtn);
    }

    if (caps.showStop) {
      const stopBtn = el('button', 'cover-act-btn', '暂停');
      stopBtn.type = 'button';
      stopBtn.disabled = isOffline;
      stopBtn.setAttribute('data-action', 'cover-stop');
      stopBtn.addEventListener('click', () => {
        onCoverCall?.(item.entityId, 'stop_cover');
      });
      actionsWrap.append(stopBtn);
    }

    if (caps.canClose) {
      const closeBtn = el('button', 'cover-act-btn', '关帘');
      closeBtn.type = 'button';
      closeBtn.disabled = isOffline;
      closeBtn.setAttribute('data-action', 'cover-close');
      closeBtn.addEventListener('click', () => {
        onCoverCall?.(
          item.entityId,
          'close_cover',
          {},
          { targetPos: 0, label: '正在关帘 → 0%' }
        );
      });
      actionsWrap.append(closeBtn);
    }

    head.append(actionsWrap);
    tile.append(head);

    if (!isOffline && caps.canSetPosition) {
      tile.append(
        buildHonestCoverSliderRow(curPos, (targetVal) => {
          onCoverCall?.(
            item.entityId,
            'set_cover_position',
            { position: targetVal },
            { targetPos: targetVal, label: `调节中 → ${targetVal}%` }
          );
        })
      );
    }
  }

  return tile;
}
