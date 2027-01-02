/**
 * Pure-JS Entity Catalog & 100% Universal Capability Derivation (`src/card/entity-catalog.js`).
 * ZERO hardcoded private entity IDs, ZERO brand serials, ZERO regional assumptions.
 *
 * Capabilities are derived strictly from standard Home Assistant entity attributes:
 *   - `climate.*`: `hvac_modes`, `preset_modes`, `fan_modes`, `swing_modes`, `min_temp`, `max_temp`, `target_temp_step`
 *   - `cover.*`: `supported_features` bitmask (OPEN=1, CLOSE=2, SET_POSITION=4, STOP=8) + 12s active motion stop window
 *   - `light.*`: `supported_color_modes` (`color_temp` -> 4 Kelvin presets clamped to device min/max Kelvin)
 *   - Health inspection: `device_class: 'battery'` (< `battery_threshold`, default 20%) + `unavailable` / `unknown`
 *   - `quick_actions`: universal YAML-configurable multi-step actions with optional `confirm`
 */
import { parseDeviceBinding } from './dom.js';

export const COVER_FEATURE_OPEN = 1;
export const COVER_FEATURE_CLOSE = 2;
export const COVER_FEATURE_SET_POSITION = 4;
export const COVER_FEATURE_STOP = 8;
export const COVER_STOP_ACTIVE_WINDOW_MS = 12_000;

export const COLOR_BRIGHTNESS_MODES = new Set([
  'brightness',
  'color_temp',
  'hs',
  'xy',
  'rgb',
  'rgbw',
  'rgbww'
]);

export const HVAC_MODE_LABELS = Object.freeze({
  off: '关闭',
  cool: '制冷',
  heat: '制热',
  dry: '除湿',
  fan_only: '送风',
  auto: '自动',
  heat_cool: '冷暖'
});

/**
 * Parse a Home Assistant service string (`"domain.service"` or `"domain/service"`) safely.
 */
export function parseServiceTarget(rawService) {
  if (typeof rawService !== 'string') return null;
  const trimmed = rawService.trim();
  if (!trimmed) return null;
  const sepIdx = trimmed.indexOf('.') >= 0 ? trimmed.indexOf('.') : trimmed.indexOf('/');
  if (sepIdx <= 0 || sepIdx >= trimmed.length - 1) return null;
  const domain = trimmed.slice(0, sepIdx).trim();
  const service = trimmed.slice(sepIdx + 1).trim();
  if (!domain || !service) return null;
  return { domain, service };
}

/**
 * Normalize user-configured `quick_actions` on any bound device.
 */
export function normalizeQuickActions(rawActions, defaultEntityId = null) {
  if (!Array.isArray(rawActions) || rawActions.length === 0) return [];
  const out = [];

  for (let idx = 0; idx < rawActions.length; idx++) {
    const raw = rawActions[idx];
    if (!raw || typeof raw !== 'object') continue;
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : null;
    if (!label || !Array.isArray(raw.steps) || raw.steps.length === 0) continue;

    const steps = [];
    for (const st of raw.steps) {
      if (!st || typeof st !== 'object') continue;
      const parsedSvc = parseServiceTarget(st.service);
      if (!parsedSvc) continue;
      const entityId =
        typeof st.entity_id === 'string' && st.entity_id.trim()
          ? st.entity_id.trim()
          : defaultEntityId;
      const data =
        st.data && typeof st.data === 'object' && !Array.isArray(st.data) ? { ...st.data } : {};
      steps.push({
        domain: parsedSvc.domain,
        service: parsedSvc.service,
        entityId: entityId || null,
        data
      });
    }

    if (steps.length === 0) continue;

    out.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `qa_${idx}`,
      label,
      icon: typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim() : '',
      confirm: Boolean(raw.confirm),
      confirmText:
        typeof raw.confirm === 'string' && raw.confirm.trim()
          ? raw.confirm.trim()
          : `确认执行「${label}」（共 ${steps.length} 步指令）？`,
      delayMs:
        Number.isFinite(raw.delay_ms) && raw.delay_ms >= 0 ? Math.round(raw.delay_ms) : 240,
      steps
    });
  }

  return out;
}

function findMatchingOption(availableList, candidates) {
  if (!Array.isArray(availableList) || availableList.length === 0) return null;
  for (const cand of candidates) {
    const lc = cand.toLowerCase();
    const exact = availableList.find((x) => typeof x === 'string' && x.toLowerCase() === lc);
    if (exact) return exact;
  }
  for (const cand of candidates) {
    const lc = cand.toLowerCase();
    const partial = availableList.find(
      (x) => typeof x === 'string' && x.toLowerCase().includes(lc)
    );
    if (partial) return partial;
  }
  return null;
}

function clampSteppedTemp(target, minTemp, maxTemp, step) {
  const clamped = Math.max(minTemp, Math.min(maxTemp, target));
  const safeStep = Number.isFinite(step) && step > 0 ? step : 0.5;
  const inv = 1 / safeStep;
  return Number((Math.round(clamped * inv) / inv).toFixed(2));
}

/**
 * Automatically derive up to 6 (3x2) one-tap climate presets strictly from the entity's own
 * `hvac_modes`, `preset_modes`, `fan_modes`, `swing_modes`, and temperature bounds.
 */
export function deriveClimateQuickPresets(stateObj, targetEntityId = null) {
  const attrs = stateObj?.attributes || {};
  const hvacModes =
    Array.isArray(attrs.hvac_modes) && attrs.hvac_modes.length > 0
      ? attrs.hvac_modes
      : ['off', 'cool', 'heat', 'auto'];
  const presetModes = Array.isArray(attrs.preset_modes) ? attrs.preset_modes : [];
  const fanModes = Array.isArray(attrs.fan_modes) ? attrs.fan_modes : [];
  const swingModes = Array.isArray(attrs.swing_modes) ? attrs.swing_modes : [];

  const minTemp = Number.isFinite(attrs.min_temp) ? attrs.min_temp : 16;
  const maxTemp = Number.isFinite(attrs.max_temp) ? attrs.max_temp : 30;
  const step =
    Number.isFinite(attrs.target_temp_step) && attrs.target_temp_step > 0
      ? attrs.target_temp_step
      : 0.5;
  const supportsTemp =
    Number.isFinite(attrs.temperature) ||
    Number.isFinite(attrs.min_temp) ||
    Number.isFinite(attrs.max_temp);

  const boostPreset = findMatchingOption(presetModes, ['boost', 'turbo', '强劲', '速热', '速冷']);
  const ecoPreset = findMatchingOption(presetModes, ['eco', '节能', '省电', 'away']);
  const sleepPreset = findMatchingOption(presetModes, ['sleep', 'quiet', 'comfort', '睡眠', '静音']);

  const highFan = findMatchingOption(fanModes, ['high', 'turbo', 'max', 'strong', '高风', '强劲']);
  const autoFan = findMatchingOption(fanModes, ['auto', '自动']);
  const quietFan = findMatchingOption(fanModes, ['quiet', 'silent', 'sleep', 'low', 'mute', '静音', '低风']);
  const gentleSwing = findMatchingOption(swingModes, ['off', 'horizontal', '静止', '定格']);

  const mkStep = (service, data) => ({
    domain: 'climate',
    service,
    entityId: targetEntityId,
    data
  });

  const presets = [];

  // 1. 制热速暖
  if (hvacModes.includes('heat')) {
    const steps = [mkStep('set_hvac_mode', { hvac_mode: 'heat' })];
    if (supportsTemp) {
      steps.push(
        mkStep('set_temperature', { temperature: clampSteppedTemp(26, minTemp, maxTemp, step) })
      );
    }
    if (boostPreset) {
      steps.push(mkStep('set_preset_mode', { preset_mode: boostPreset }));
    } else if (highFan) {
      steps.push(mkStep('set_fan_mode', { fan_mode: highFan }));
    }
    presets.push({ id: 'heat_fast', label: '制热速暖', sub: '26°C 快速升温', steps });
  }

  // 2. 制热省电
  if (hvacModes.includes('heat')) {
    const steps = [mkStep('set_hvac_mode', { hvac_mode: 'heat' })];
    if (supportsTemp) {
      steps.push(
        mkStep('set_temperature', { temperature: clampSteppedTemp(21, minTemp, maxTemp, step) })
      );
    }
    if (ecoPreset) {
      steps.push(mkStep('set_preset_mode', { preset_mode: ecoPreset }));
    } else if (autoFan) {
      steps.push(mkStep('set_fan_mode', { fan_mode: autoFan }));
    }
    presets.push({ id: 'heat_eco', label: '制热省电', sub: '21°C 恒温节能', steps });
  }

  // 3. 制冷舒适
  if (hvacModes.includes('cool')) {
    const steps = [mkStep('set_hvac_mode', { hvac_mode: 'cool' })];
    if (supportsTemp) {
      steps.push(
        mkStep('set_temperature', { temperature: clampSteppedTemp(26, minTemp, maxTemp, step) })
      );
    }
    if (autoFan) {
      steps.push(mkStep('set_fan_mode', { fan_mode: autoFan }));
    }
    presets.push({ id: 'cool_comfort', label: '制冷舒适', sub: '26°C 自然柔风', steps });
  }

  // 4. 除湿干爽
  if (hvacModes.includes('dry')) {
    const steps = [mkStep('set_hvac_mode', { hvac_mode: 'dry' })];
    if (quietFan || autoFan) {
      steps.push(mkStep('set_fan_mode', { fan_mode: quietFan || autoFan }));
    }
    presets.push({ id: 'dry_fresh', label: '除湿干爽', sub: '低噪控湿', steps });
  }

  // 5. 睡眠静音
  const activeSleepMode =
    stateObj?.state === 'heat' && hvacModes.includes('heat')
      ? 'heat'
      : hvacModes.includes('cool')
        ? 'cool'
        : hvacModes.includes('heat')
          ? 'heat'
          : hvacModes.includes('auto')
            ? 'auto'
            : hvacModes.includes('heat_cool')
              ? 'heat_cool'
              : null;

  if (activeSleepMode) {
    const sleepTemp = activeSleepMode === 'heat' ? 20 : 26.5;
    const steps = [mkStep('set_hvac_mode', { hvac_mode: activeSleepMode })];
    if (supportsTemp) {
      steps.push(
        mkStep('set_temperature', {
          temperature: clampSteppedTemp(sleepTemp, minTemp, maxTemp, step)
        })
      );
    }
    if (sleepPreset) {
      steps.push(mkStep('set_preset_mode', { preset_mode: sleepPreset }));
    } else if (quietFan) {
      steps.push(mkStep('set_fan_mode', { fan_mode: quietFan }));
    }
    if (gentleSwing) {
      steps.push(mkStep('set_swing_mode', { swing_mode: gentleSwing }));
    }
    presets.push({
      id: 'sleep_quiet',
      label: '睡眠静音',
      sub: quietFan || sleepPreset ? '低风静音防直吹' : '夜间安睡温度',
      steps
    });
  }

  // 6. 一键关机
  if (hvacModes.includes('off') || hvacModes.length > 0) {
    presets.push({
      id: 'power_off',
      label: '一键关机',
      sub: '关闭待机',
      steps: [mkStep('set_hvac_mode', { hvac_mode: 'off' })]
    });
  }

  return presets;
}

/**
 * Derive intersection presets across multiple bound climate entities so group sync
 * only displays presets whose primary HVAC mode is supported by every online AC in the group.
 */
export function deriveClimateIntersectionPresets(stateObjs = []) {
  const valid = stateObjs.filter(Boolean);
  if (valid.length === 0) return [];
  if (valid.length === 1) return deriveClimateQuickPresets(valid[0]);

  const perDevice = valid.map((st) => deriveClimateQuickPresets(st));
  const first = perDevice[0];
  return first.filter((preset) =>
    perDevice.every((list) => list.some((p) => p.id === preset.id))
  );
}

/**
 * Derive `cover.*` capabilities from `supported_features` bitmask and active movement window.
 * `showStop` is strictly true ONLY while moving (`opening` / `closing`) or within 12s after an action click.
 */
export function deriveCoverCapabilities(stateObj, pendingEntry = null, nowMs = Date.now()) {
  const attrs = stateObj?.attributes || {};
  const features =
    Number.isFinite(attrs.supported_features) && attrs.supported_features > 0
      ? attrs.supported_features
      : COVER_FEATURE_OPEN | COVER_FEATURE_CLOSE | COVER_FEATURE_SET_POSITION | COVER_FEATURE_STOP;

  const canOpen = Boolean(features & COVER_FEATURE_OPEN);
  const canClose = Boolean(features & COVER_FEATURE_CLOSE);
  const canSetPosition = Boolean(features & COVER_FEATURE_SET_POSITION);
  const canStop = Boolean(features & COVER_FEATURE_STOP);

  const stateStr = String(stateObj?.state ?? '');
  const isMovingState = stateStr === 'opening' || stateStr === 'closing';
  const startedAt = Number.isFinite(pendingEntry?.startedAt) ? pendingEntry.startedAt : NaN;
  const inRecentClickWindow =
    Number.isFinite(startedAt) &&
    nowMs >= startedAt &&
    nowMs - startedAt <= COVER_STOP_ACTIVE_WINDOW_MS;

  const showStop = canStop && (isMovingState || inRecentClickWindow);
  const positionPresets = canSetPosition ? [25, 50, 75] : [];

  return {
    features,
    canOpen,
    canClose,
    canSetPosition,
    canStop,
    isMovingState,
    showStop,
    positionPresets
  };
}

/**
 * Derive 4 color-temperature presets for `light.*` supporting `color_temp`.
 */
export function deriveLightColorTempPresets(stateObj) {
  const attrs = stateObj?.attributes || {};
  const modes = Array.isArray(attrs.supported_color_modes) ? attrs.supported_color_modes : [];
  if (!modes.includes('color_temp')) return [];

  const minK = Number.isFinite(attrs.min_color_temp_kelvin) ? attrs.min_color_temp_kelvin : 2000;
  const maxK = Number.isFinite(attrs.max_color_temp_kelvin) ? attrs.max_color_temp_kelvin : 6500;
  const clampK = (k) => Math.max(minK, Math.min(maxK, k));

  return [
    {
      id: 'daylight',
      label: '日光 5000K',
      kelvin: clampK(5000),
      brightness: 255,
      brightnessPct: 100
    },
    {
      id: 'reading',
      label: '阅读 4000K',
      kelvin: clampK(4000),
      brightness: 217,
      brightnessPct: 85
    },
    {
      id: 'relax',
      label: '休闲 3000K',
      kelvin: clampK(3000),
      brightness: 166,
      brightnessPct: 65
    },
    {
      id: 'night',
      label: '夜灯 2700K 10%',
      kelvin: clampK(2700),
      brightness: 26,
      brightnessPct: 10
    }
  ];
}

/**
 * Filter currently lit lighting items for "一键全关", respecting `exclude_all_off` whitelist
 * (both per-binding `{ exclude_all_off: true }` and global `bindings.exclude_all_off: [...]`).
 * Strictly targets `kind === 'light'` by default (plus switches explicitly marked `is_light: true`)
 * so generic smart plugs / routers / aquariums bound under `bindings.switches` are never cut off.
 */
export function filterAllOffLightTargets(items = [], globalExcludeIds = []) {
  const excludeSet = new Set(
    Array.isArray(globalExcludeIds)
      ? globalExcludeIds.filter((x) => typeof x === 'string').map((x) => x.trim())
      : []
  );

  const litItems = [];
  const targets = [];
  const protectedItems = [];

  for (const item of items) {
    if (!item) continue;
    const isLighting = item.kind === 'light' || (item.kind === 'switch' && item.isLightSwitch === true);
    if (!isLighting) continue;
    if (item.isOffline || item.stateObj?.state !== 'on') continue;
    litItems.push(item);

    const activeId = item.activeEntityId || item.entityId;
    const isExcluded =
      Boolean(item.excludeAllOff) ||
      excludeSet.has(item.entityId) ||
      (activeId && excludeSet.has(activeId));

    if (isExcluded) {
      protectedItems.push(item);
    } else {
      targets.push(item);
    }
  }

  return {
    litItems,
    targets,
    protectedItems
  };
}

/**
 * Scan bound devices & `device_class: 'battery'` sensors for low battery (< threshold)
 * and offline (`unavailable` / `unknown`) health issues.
 */
export function scanHealthIssues({
  items = [],
  states = {},
  bindings = {},
  batteryThreshold = 20
} = {}) {
  const threshold =
    Number.isFinite(batteryThreshold) && batteryThreshold > 0 ? batteryThreshold : 20;
  const lowBattery = [];
  const offline = [];
  const degraded = [];

  const seenLowBat = new Set();
  const seenOffline = new Set();

  // 1. Check bound catalog items for offline / wall-switch fallback / inline battery attribute
  for (const item of items) {
    if (!item) continue;
    if (item.isOffline) {
      if (!seenOffline.has(item.entityId)) {
        seenOffline.add(item.entityId);
        offline.push({
          entityId: item.entityId,
          name: item.name || item.entityId,
          roomName: item.roomName || '全屋',
          reason: '离线'
        });
      }
    } else if (item.usingFallback) {
      degraded.push({
        entityId: item.entityId,
        fallbackEntityId: item.activeEntityId,
        name: item.name || item.entityId,
        roomName: item.roomName || '全屋',
        reason: '仅墙控供电'
      });
    }

    const rawBat = item.stateObj?.attributes?.battery_level ?? item.stateObj?.attributes?.battery;
    const batVal = typeof rawBat === 'number' ? rawBat : Number.parseFloat(rawBat);
    if (Number.isFinite(batVal) && batVal >= 0 && batVal < threshold && !seenLowBat.has(item.entityId)) {
      seenLowBat.add(item.entityId);
      lowBattery.push({
        entityId: item.entityId,
        name: item.name || item.entityId,
        level: Math.round(batVal)
      });
    }
  }

  // 2. Check bound extra sensors / health_entities for offline state
  const extraBoundIds = new Set();
  const collectSpec = (raw) => {
    const eid = parseDeviceBinding(raw).entity;
    if (eid) extraBoundIds.add(eid);
  };
  if (bindings?.sensors && typeof bindings.sensors === 'object') {
    Object.values(bindings.sensors).forEach(collectSpec);
  }
  if (bindings?.room_sensors && typeof bindings.room_sensors === 'object') {
    for (const rs of Object.values(bindings.room_sensors)) {
      if (rs && typeof rs === 'object') {
        collectSpec(rs.temperature);
        collectSpec(rs.humidity);
      }
    }
  }
  if (Array.isArray(bindings?.health_entities)) {
    bindings.health_entities.forEach(collectSpec);
  }

  for (const eid of extraBoundIds) {
    if (seenOffline.has(eid)) continue;
    const st = states?.[eid];
    if (!st || st.state === 'unavailable' || st.state === 'unknown') {
      seenOffline.add(eid);
      offline.push({
        entityId: eid,
        name: st?.attributes?.friendly_name || eid,
        roomName: '传感器',
        reason: '离线'
      });
    }
  }

  // 3. Scan `states` for `device_class: 'battery'` sensors below threshold (or offline battery sensors)
  if (states && typeof states === 'object') {
    for (const [eid, st] of Object.entries(states)) {
      if (!st || typeof st !== 'object') continue;
      if (st.attributes?.device_class !== 'battery') continue;

      if (st.state === 'unavailable' || st.state === 'unknown') {
        if (extraBoundIds.has(eid) && !seenOffline.has(eid)) {
          seenOffline.add(eid);
          offline.push({
            entityId: eid,
            name: st.attributes?.friendly_name || eid,
            roomName: '电池巡检',
            reason: '离线'
          });
        }
        continue;
      }

      const num = Number.parseFloat(st.state);
      if (Number.isFinite(num) && num >= 0 && num < threshold && !seenLowBat.has(eid)) {
        seenLowBat.add(eid);
        lowBattery.push({
          entityId: eid,
          name: st.attributes?.friendly_name || eid,
          level: Math.round(num)
        });
      }
    }
  }

  lowBattery.sort((a, b) => a.level - b.level);

  return {
    threshold,
    lowBattery,
    offline,
    degraded,
    totalIssues: lowBattery.length + offline.length + degraded.length
  };
}

/**
 * Resolve a light binding with optional physical wall-switch `fallback`.
 */
export function resolveLightBindingState(rawSpec, states = {}) {
  const spec = parseDeviceBinding(rawSpec);
  const primarySt = spec.entity ? states[spec.entity] : null;
  const primaryOnline =
    Boolean(primarySt) && primarySt.state !== 'unavailable' && primarySt.state !== 'unknown';

  if (primaryOnline) {
    return {
      spec,
      activeEntityId: spec.entity,
      stateObj: primarySt,
      primaryStateObj: primarySt,
      usingFallback: false,
      isOffline: false
    };
  }

  if (spec.fallback) {
    const fbSt = states[spec.fallback];
    const fbOnline = Boolean(fbSt) && fbSt.state !== 'unavailable' && fbSt.state !== 'unknown';
    if (fbOnline) {
      return {
        spec,
        activeEntityId: spec.fallback,
        stateObj: fbSt,
        primaryStateObj: primarySt,
        usingFallback: true,
        isOffline: false
      };
    }
  }

  return {
    spec,
    activeEntityId: spec.entity,
    stateObj: primarySt,
    primaryStateObj: primarySt,
    usingFallback: false,
    isOffline: true
  };
}

function guessRoomId(key, rooms) {
  const lower = String(key || '').toLowerCase();
  const found = rooms.find((r) => lower.includes(String(r.id).toLowerCase()));
  return found ? found.id : rooms[0]?.id || null;
}

/**
 * Build unified grouped device catalog from card `bindings`, live `states`, and 3D `metadata`.
 */
export function collectEntityCatalog({ bindings = {}, states = {}, metadata = null } = {}) {
  const rooms = Array.isArray(metadata?.rooms)
    ? metadata.rooms.filter((r) => r.type !== 'bay')
    : [];
  const roomNameById = new Map(rooms.map((r) => [r.id, r.name]));
  const globalExcludeSet = new Set(
    Array.isArray(bindings?.exclude_all_off)
      ? bindings.exclude_all_off.filter((x) => typeof x === 'string').map((x) => x.trim())
      : []
  );

  const items = [];
  const seenPrimaryIds = new Set();

  // 1. Lights
  const metaLightMap = new Map((metadata?.lights || []).map((l) => [l.id, l]));
  for (const [slotId, rawSpec] of Object.entries(bindings.lights || {})) {
    const resolved = resolveLightBindingState(rawSpec, states);
    const primaryId = resolved.spec.entity;
    if (!primaryId || seenPrimaryIds.has(primaryId)) continue;
    seenPrimaryIds.add(primaryId);
    if (resolved.spec.fallback) seenPrimaryIds.add(resolved.spec.fallback);

    const lm = metaLightMap.get(slotId);
    const roomId = lm?.roomId || guessRoomId(slotId, rooms) || 'other';
    const friendlyName =
      resolved.spec.name ||
      resolved.primaryStateObj?.attributes?.friendly_name ||
      lm?.name ||
      resolved.stateObj?.attributes?.friendly_name ||
      slotId;

    items.push({
      kind: 'light',
      lightKind: lm?.kind || 'ceiling',
      slotId,
      entityId: primaryId,
      activeEntityId: resolved.activeEntityId,
      fallbackEntityId: resolved.spec.fallback,
      usingFallback: resolved.usingFallback,
      isOffline: resolved.isOffline,
      excludeAllOff: resolved.spec.excludeAllOff || globalExcludeSet.has(primaryId),
      quickActions: normalizeQuickActions(
        resolved.spec.quickActions,
        resolved.activeEntityId || primaryId
      ),
      roomId,
      roomName: roomNameById.get(roomId) || '其他空间',
      name: friendlyName,
      stateObj: resolved.stateObj || null
    });
  }

  // 2. Standalone Switches / Custom Appliances
  for (const [slotKey, rawSpec] of Object.entries(bindings.switches || {})) {
    const spec = parseDeviceBinding(rawSpec);
    const entityId = spec.entity;
    if (!entityId || seenPrimaryIds.has(entityId)) continue;
    seenPrimaryIds.add(entityId);
    const st = states[entityId];
    const roomId = roomNameById.has(slotKey) ? slotKey : guessRoomId(slotKey, rooms) || 'other';
    items.push({
      kind: 'switch',
      slotId: slotKey,
      entityId,
      activeEntityId: entityId,
      usingFallback: false,
      isOffline: !st || st.state === 'unavailable' || st.state === 'unknown',
      excludeAllOff: spec.excludeAllOff || globalExcludeSet.has(entityId),
      isLightSwitch: Boolean(spec.isLight),
      quickActions: normalizeQuickActions(spec.quickActions, entityId),
      roomId,
      roomName: roomNameById.get(roomId) || '其他空间',
      name: spec.name || st?.attributes?.friendly_name || slotKey,
      stateObj: st || null
    });
  }

  // 3. Climates
  for (const [slotKey, rawSpec] of Object.entries(bindings.climates || {})) {
    const spec = parseDeviceBinding(rawSpec);
    const entityId = spec.entity;
    if (!entityId || seenPrimaryIds.has(entityId)) continue;
    seenPrimaryIds.add(entityId);
    const st = states[entityId];
    const roomId = roomNameById.has(slotKey) ? slotKey : guessRoomId(slotKey, rooms) || 'other';
    items.push({
      kind: 'climate',
      slotId: slotKey,
      entityId,
      activeEntityId: entityId,
      usingFallback: false,
      isOffline: !st || st.state === 'unavailable' || st.state === 'unknown',
      excludeAllOff: false,
      quickActions: normalizeQuickActions(spec.quickActions, entityId),
      roomId,
      roomName: roomNameById.get(roomId) || '其他空间',
      name: spec.name || st?.attributes?.friendly_name || `${roomNameById.get(roomId) || ''}空调`,
      stateObj: st || null
    });
  }

  // 4. Curtains / Covers
  const metaCurtainMap = new Map((metadata?.curtains || []).map((c) => [c.id, c]));
  for (const [slotId, rawSpec] of Object.entries(bindings.curtains || {})) {
    const spec = parseDeviceBinding(rawSpec);
    const entityId = spec.entity;
    if (!entityId || seenPrimaryIds.has(entityId)) continue;
    seenPrimaryIds.add(entityId);
    const cm = metaCurtainMap.get(slotId);
    const st = states[entityId];
    const roomId = cm?.roomId || guessRoomId(slotId, rooms) || 'other';
    items.push({
      kind: 'cover',
      slotId,
      entityId,
      activeEntityId: entityId,
      usingFallback: false,
      isOffline: !st || st.state === 'unavailable' || st.state === 'unknown',
      excludeAllOff: false,
      quickActions: normalizeQuickActions(spec.quickActions, entityId),
      roomId,
      roomName: roomNameById.get(roomId) || '其他空间',
      name: spec.name || st?.attributes?.friendly_name || cm?.name || '电动窗帘',
      stateObj: st || null
    });
  }

  const roomsWithDevices = [];
  const seenRoomTab = new Set();
  for (const r of rooms) {
    if (items.some((it) => it.roomId === r.id)) {
      roomsWithDevices.push({ id: r.id, name: r.name });
      seenRoomTab.add(r.id);
    }
  }
  for (const it of items) {
    if (!seenRoomTab.has(it.roomId)) {
      roomsWithDevices.push({ id: it.roomId, name: it.roomName });
      seenRoomTab.add(it.roomId);
    }
  }

  return { roomsWithDevices, items };
}

/**
 * Collect the exact set of entity IDs bound to this card (plus `sun.sun` & `weather`).
 */
export function collectWatchedEntityIds(bindings = {}) {
  const watched = new Set(['sun.sun']);
  const addRaw = (raw) => {
    const parsed = parseDeviceBinding(raw);
    if (parsed.entity) watched.add(parsed.entity);
    if (parsed.fallback) watched.add(parsed.fallback);
    for (const qa of parsed.quickActions) {
      for (const st of qa?.steps || []) {
        if (typeof st?.entity_id === 'string' && st.entity_id.trim()) {
          watched.add(st.entity_id.trim());
        }
      }
    }
  };

  for (const group of [
    bindings.lights,
    bindings.switches,
    bindings.climates,
    bindings.fans,
    bindings.curtains,
    bindings.sensors
  ]) {
    if (group && typeof group === 'object') {
      Object.values(group).forEach(addRaw);
    }
  }

  if (bindings.room_sensors && typeof bindings.room_sensors === 'object') {
    for (const rs of Object.values(bindings.room_sensors)) {
      if (rs && typeof rs === 'object') {
        addRaw(rs.temperature);
        addRaw(rs.humidity);
      }
    }
  }

  if (bindings.weather) addRaw(bindings.weather);

  if (bindings.energy && typeof bindings.energy === 'object') {
    addRaw(bindings.energy.total_power_w_entity);
    addRaw(bindings.energy.today_kwh_entity);
    addRaw(bindings.energy.month_kwh_entity);
    if (Array.isArray(bindings.energy.devices)) {
      for (const d of bindings.energy.devices) {
        if (d && typeof d === 'object') {
          addRaw(d.power_entity);
          addRaw(d.kwh_entity);
        }
      }
    }
  }

  if (Array.isArray(bindings.health_entities)) {
    bindings.health_entities.forEach(addRaw);
  }

  return watched;
}

/**
 * Compute a compact deterministic fingerprint strictly over watched entities + battery sensors.
 * Unrelated HA state pushes produce the exact same string so `set hass` skips DOM & WebGL work.
 */
export function computeRelevantHassFingerprint({
  hass,
  bindings = {},
  optimistic = null,
  pendingCovers = null
} = {}) {
  if (!hass) return 'no-hass';
  const states = hass.states || {};
  const watched = collectWatchedEntityIds(bindings);
  const parts = [
    hass.connected === false ? 'disc' : 'conn',
    hass.themes?.darkMode ? 'dark' : 'light',
    hass.__isDemoMock ? 'demo' : 'real'
  ];

  for (const eid of watched) {
    let st;
    try {
      st = states[eid];
    } catch {
      parts.push(`${eid}:err`);
      continue;
    }
    if (!st) {
      parts.push(`${eid}:nil`);
      continue;
    }
    const a = st.attributes || {};
    parts.push(
      [
        eid,
        st.state ?? '',
        st.last_updated ?? '',
        a.brightness ?? '',
        a.color_temp_kelvin ?? '',
        a.temperature ?? '',
        a.current_temperature ?? '',
        a.humidity ?? '',
        a.current_position ?? '',
        a.preset_mode ?? '',
        a.fan_mode ?? '',
        a.swing_mode ?? '',
        a.elevation ?? '',
        a.azimuth ?? '',
        a.cloud_coverage ?? '',
        Array.isArray(a.daily_history) ? a.daily_history.length : ''
      ].join(':')
    );
  }

  // Also include `device_class: 'battery'` sensors for health inspection badge reactivity
  for (const [eid, st] of Object.entries(states)) {
    if (watched.has(eid)) continue;
    if (st?.attributes?.device_class === 'battery') {
      parts.push(`bat:${eid}:${st.state ?? ''}:${st.last_updated ?? ''}`);
    }
  }

  if (optimistic && optimistic.size > 0) {
    for (const [eid, opt] of optimistic.entries()) {
      parts.push(`opt:${eid}:${opt.state ?? ''}:${JSON.stringify(opt.attributes || {})}`);
    }
  }

  if (pendingCovers && pendingCovers.size > 0) {
    for (const [eid, pend] of pendingCovers.entries()) {
      parts.push(`pend:${eid}:${pend.targetPos ?? ''}:${pend.label ?? ''}`);
    }
  }

  return parts.join('|');
}
