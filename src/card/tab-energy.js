/**
 * Tab 3: Whole-Home Configurable Energy View (`src/card/tab-energy.js`).
 * STRICT RULES:
 *   1) Renders in the navigation bar ONLY when `bindings.energy` has at least 1 valid entity configured!
 *   2) Real HA vs Demo Mock strict honesty boundary:
 *      - In Real HA (`!hass?.__isDemoMock`): NEVER fabricates missing monthly kWh (`today * 24.5`) — shows `—`
 *        with `未配置月电量传感器`; NEVER fabricates 14 fake daily bars — uses explicit `daily_history` or
 *        HA `recorder/statistics_during_period` WS stats + IndexedDB sealed `energy_days` cache.
 *      - In Demo Mock (`hass?.__isDemoMock === true`): displays deterministic 14-day showcase bars with an
 *        explicit `演示示例数据` badge in the top-right header.
 *   3) Sealed historical natural-day cache (`energy_days`):
 *      - Strictly persists ONLY when `nowMs >= dayEndMs + 5 * 60 * 1000` (after 00:05 of the next day!).
 *      - Incremental window stitching deduplicates 10-minute overlap windows losslessly (`mergeIncrementalWindow`).
 *   4) Peak-Valley efficiency bar renders ONLY when user explicitly configures `tariff.peak_hours` — ZERO built-in regional tariffs!
 */
import { el, svgEl, parseDeviceBinding } from './dom.js';
import { IDB_STORES, getSharedIdbCache } from './runtime-bridge.js';

export const SEAL_WATERMARK_DELAY_MS = 5 * 60 * 1000;
export const INCREMENTAL_OVERLAP_MS = 10 * 60 * 1000;

/**
 * Pure watermark predicate: a natural day ending at `dayEndMs` (local midnight 24:00 / next-day 00:00)
 * is eligible to be sealed into IndexedDB `energy_days` ONLY at or after `dayEndMs + 5 minutes` (`00:05`).
 */
export function shouldSealDay(dayEndMs, nowMs = Date.now()) {
  if (!Number.isFinite(dayEndMs) || !Number.isFinite(nowMs)) return false;
  return nowMs >= dayEndMs + SEAL_WATERMARK_DELAY_MS;
}

function extractRowTsMs(row) {
  if (!row || typeof row !== 'object') return NaN;
  const raw =
    row.tMs ??
    row.ts ??
    row.timestamp ??
    row.startMs ??
    row.start ??
    row.last_changed ??
    row.last_updated ??
    row.date;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    return Date.parse(raw.trim());
  }
  return NaN;
}

function buildRowIdentityKey(row, ts, byDay = false) {
  const scope = row.statistic_id || row.entity_id || '';
  if (byDay) {
    const dayKey =
      typeof row.dayKey === 'string' && row.dayKey.trim()
        ? row.dayKey.trim()
        : formatLocalDayKey(new Date(ts));
    return `day:${dayKey}:${scope}`;
  }
  return `${ts}:${scope}`;
}

/**
 * Losslessly stitch incremental window `incRows` (queried with e.g. a 10-minute overlap from `cutMs`)
 * onto `baseRows` without duplicating overlapping records or corrupting pre-`cutMs` sealed history.
 */
export function mergeIncrementalWindow(baseRows = [], incRows = [], cutMs = undefined, options = {}) {
  const safeBase = Array.isArray(baseRows) ? baseRows : [];
  const safeInc = Array.isArray(incRows) ? incRows : [];
  const hasCut = Number.isFinite(cutMs);
  const byDay =
    Boolean(options?.byDay) ||
    safeBase.some((r) => Boolean(r && typeof r.dayKey === 'string' && r.dayKey.trim())) ||
    safeInc.some((r) => Boolean(r && typeof r.dayKey === 'string' && r.dayKey.trim()));

  const mergedByKey = new Map();
  let hasBaseBeforeCut = false;

  for (const row of safeBase) {
    const ts = extractRowTsMs(row);
    if (!Number.isFinite(ts)) continue;
    if (hasCut && ts < cutMs) {
      hasBaseBeforeCut = true;
    }
    mergedByKey.set(buildRowIdentityKey(row, ts, byDay), { ts, row });
  }

  for (const row of safeInc) {
    const ts = extractRowTsMs(row);
    if (!Number.isFinite(ts)) continue;
    // Protect pre-cutMs sealed rows from synthetic boundary echoes when base already covers < cutMs
    if (hasCut && hasBaseBeforeCut && ts < cutMs) {
      continue;
    }
    // In the overlap/incremental window (>= cutMs), fresher incremental bucket wins on key match
    mergedByKey.set(buildRowIdentityKey(row, ts, byDay), { ts, row });
  }

  return [...mergedByKey.values()]
    .sort((a, b) => a.ts - b.ts)
    .map((entry) => entry.row);
}

function formatLocalDayKey(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildEnergyDayCacheKey(statId, dayKey) {
  return `energy_day_v2_${statId}_${dayKey}`;
}

/**
 * Persist sealed historical natural days (`nowMs >= dayEndMs + 5 min`) into IndexedDB `energy_days`.
 */
export async function persistSealedEnergyDays({
  statId,
  wsRows = [],
  defaultPeakRatio = 13 / 24,
  nowMs = Date.now(),
  idbCache = null
} = {}) {
  if (!statId || !Array.isArray(wsRows) || wsRows.length === 0) return [];
  const cache = getSharedIdbCache(idbCache);
  const sealedKeys = [];

  for (let i = 0; i < wsRows.length; i++) {
    const r = wsRows[i];
    const ts = extractRowTsMs(r);
    if (!Number.isFinite(ts)) continue;

    let kwh = NaN;
    if (Number.isFinite(r.change)) {
      kwh = Math.max(0, r.change);
    } else if (i > 0 && Number.isFinite(r.sum) && Number.isFinite(wsRows[i - 1]?.sum)) {
      kwh = Math.max(0, r.sum - wsRows[i - 1].sum);
    } else if (Number.isFinite(r.state) && r.state >= 0) {
      kwh = r.state;
    }
    if (!Number.isFinite(kwh)) continue;

    const d = new Date(ts);
    const dayKey = formatLocalDayKey(d);
    const dayEndMs = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();

    if (shouldSealDay(dayEndMs, nowMs)) {
      const cacheKey = buildEnergyDayCacheKey(statId, dayKey);
      const record = {
        dayKey,
        dayEndMs,
        start: ts,
        change: Number(kwh.toFixed(2)),
        kwh: Number(kwh.toFixed(2)),
        peakRatio: defaultPeakRatio,
        sealed: true
      };
      try {
        await cache.set(IDB_STORES.ENERGY_DAYS, cacheKey, record);
        sealedKeys.push(dayKey);
      } catch {
        // Ignore storage restriction
      }
    }
  }

  return sealedKeys;
}

/**
 * Determine if `bindings.energy` is genuinely configured with at least one valid power/kWh entity.
 */
export function hasValidEnergyBindings(bindings) {
  const e = bindings?.energy;
  if (!e || typeof e !== 'object') return false;
  if (parseDeviceBinding(e.total_power_w_entity).entity) return true;
  if (parseDeviceBinding(e.today_kwh_entity).entity) return true;
  if (parseDeviceBinding(e.month_kwh_entity).entity) return true;
  if (Array.isArray(e.devices)) {
    return e.devices.some(
      (d) =>
        d &&
        (parseDeviceBinding(d.power_entity).entity || parseDeviceBinding(d.kwh_entity).entity)
    );
  }
  return false;
}

function readNumericEntity(rawSpec, states) {
  const entityId = parseDeviceBinding(rawSpec).entity;
  if (!entityId || !states?.[entityId]) return null;
  const st = states[entityId];
  if (st.state === 'unavailable' || st.state === 'unknown') return null;
  const val = Number.parseFloat(st.state);
  return Number.isFinite(val) ? { value: val, attributes: st.attributes || {}, entityId } : null;
}

function hasConfiguredPeakHours(tariff) {
  return Boolean(
    tariff &&
      typeof tariff === 'object' &&
      typeof tariff.peak_hours === 'string' &&
      tariff.peak_hours.trim().length > 0
  );
}

/**
 * Parse `peak_hours` range strings like `"08:00-21:00"` (including overnight `"22:00-06:00"`
 * or overlapping intervals `"08:00-14:00, 12:00-21:00"`) using a 1440-minute bitmap.
 */
export function parsePeakHoursRatio(peakHoursStr, fallbackRatio = 13 / 24) {
  const safeFallback = Math.max(0, Math.min(1, fallbackRatio));
  if (typeof peakHoursStr !== 'string' || !peakHoursStr.trim()) {
    return safeFallback;
  }
  const parts = peakHoursStr.split(/[,;]+/);
  const minutesBitmap = new Uint8Array(1440);
  let matched = 0;
  const re = /^\s*(\d{1,2})(?::(\d{1,2}))?\s*-\s*(\d{1,2})(?::(\d{1,2}))?\s*$/;

  for (const part of parts) {
    const m = re.exec(part);
    if (!m) continue;
    const h1 = Number.parseInt(m[1], 10);
    const m1 = m[2] ? Number.parseInt(m[2], 10) : 0;
    const h2 = Number.parseInt(m[3], 10);
    const m2 = m[4] ? Number.parseInt(m[4], 10) : 0;
    if (m1 >= 60 || m2 >= 60) continue;
    if (h1 > 24 || h2 > 24 || (h1 === 24 && m1 > 0) || (h2 === 24 && m2 > 0)) continue;

    const startMin = h1 * 60 + m1;
    const endMin = h2 * 60 + m2;
    matched++;

    if (endMin > startMin) {
      for (let t = startMin; t < endMin; t++) minutesBitmap[t] = 1;
    } else if (endMin < startMin) {
      for (let t = startMin; t < 1440; t++) minutesBitmap[t] = 1;
      for (let t = 0; t < endMin; t++) minutesBitmap[t] = 1;
    }
  }

  if (matched === 0) {
    return safeFallback;
  }
  let markedMinutes = 0;
  for (let i = 0; i < 1440; i++) {
    markedMinutes += minutesBitmap[i];
  }
  return markedMinutes / 1440;
}

/**
 * Strictly validate and normalize external `daily_history` attribute items.
 */
export function normalizeDailyHistory(rawList, defaultPeakRatio = 13 / 24, nowMs = Date.now()) {
  if (!Array.isArray(rawList)) return null;
  const safeDefaultRatio = Number.isFinite(defaultPeakRatio)
    ? Math.max(0, Math.min(1, defaultPeakRatio))
    : 13 / 24;

  const cleaned = [];
  for (const entry of rawList) {
    if (typeof entry === 'number' || typeof entry === 'string') {
      const num = typeof entry === 'number' ? entry : Number.parseFloat(entry);
      if (!Number.isFinite(num)) continue;
      cleaned.push({
        label: null,
        kwh: Math.max(0, Number(num.toFixed(2))),
        peakRatio: safeDefaultRatio
      });
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const rawKwh = entry.kwh ?? entry.value ?? entry.consumption;
      const num = typeof rawKwh === 'number' ? rawKwh : Number.parseFloat(rawKwh);
      if (!Number.isFinite(num)) continue;
      const rawLabel = entry.label ?? entry.day ?? entry.date;
      const label =
        typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim().slice(0, 16) : null;
      const rawPr = entry.peakRatio ?? entry.peak_ratio;
      const prNum = typeof rawPr === 'number' ? rawPr : Number.parseFloat(rawPr);
      const peakRatio = Number.isFinite(prNum)
        ? Math.max(0, Math.min(1, prNum))
        : safeDefaultRatio;
      cleaned.push({
        label,
        kwh: Math.max(0, Number(num.toFixed(2))),
        peakRatio
      });
    }
  }

  const sliced = cleaned.slice(-14);
  if (sliced.length < 2) return null;

  const len = sliced.length;
  return sliced.map((item, idx) => {
    const daysAgo = len - 1 - idx;
    const d = new Date(nowMs - daysAgo * 86400000);
    const fallbackLabel = daysAgo === 0 ? '今日' : `${d.getMonth() + 1}/${d.getDate()}`;
    return {
      label: item.label || fallbackLabel,
      kwh: item.kwh,
      peakRatio: item.peakRatio
    };
  });
}

/**
 * Parse Home Assistant `recorder/statistics_during_period` daily bucket response.
 */
export function parseRecorderDailyStatistics(
  wsPayload,
  statisticId,
  defaultPeakRatio = 13 / 24,
  nowMs = Date.now()
) {
  const rows = wsPayload && typeof wsPayload === 'object' ? wsPayload[statisticId] : null;
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const todayDate = new Date(nowMs);
  const todayKey = `${todayDate.getFullYear()}-${todayDate.getMonth() + 1}-${todayDate.getDate()}`;
  const items = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r !== 'object') continue;
    let kwh = NaN;
    if (Number.isFinite(r.change)) {
      kwh = Math.max(0, r.change);
    } else if (i > 0 && Number.isFinite(r.sum) && Number.isFinite(rows[i - 1]?.sum)) {
      kwh = Math.max(0, r.sum - rows[i - 1].sum);
    } else if (Number.isFinite(r.state) && r.state >= 0) {
      kwh = r.state;
    }
    if (!Number.isFinite(kwh)) continue;

    const rawStart = r.start ?? r.end;
    let ts = NaN;
    if (typeof rawStart === 'number' && Number.isFinite(rawStart)) {
      ts = rawStart < 1e12 ? rawStart * 1000 : rawStart;
    } else if (typeof rawStart === 'string' && rawStart) {
      ts = Date.parse(rawStart);
    }
    let label = null;
    if (Number.isFinite(ts)) {
      const d = new Date(ts);
      const dKey = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      label = dKey === todayKey ? '今日' : `${d.getMonth() + 1}/${d.getDate()}`;
    }
    items.push({
      day: label,
      kwh: Number(kwh.toFixed(2)),
      peakRatio: defaultPeakRatio
    });
  }

  return normalizeDailyHistory(items, defaultPeakRatio, nowMs);
}

export function estimateCost(kwh, tariff = {}, peakRatio = undefined) {
  const safeKwh = Number.isFinite(kwh) ? Math.max(0, kwh) : 0;
  const safeTariff = tariff && typeof tariff === 'object' ? tariff : {};
  const currency =
    typeof safeTariff.currency === 'string' && safeTariff.currency ? safeTariff.currency : '¥';
  const explicitPeakHours = hasConfiguredPeakHours(safeTariff);
  const mode = safeTariff.mode === 'tou' ? 'tou' : 'flat';

  if (mode === 'tou') {
    const peakRate = Number.isFinite(safeTariff.peak_rate)
      ? Math.max(0, safeTariff.peak_rate)
      : 0.62;
    const valleyRate = Number.isFinite(safeTariff.valley_rate)
      ? Math.max(0, safeTariff.valley_rate)
      : 0.36;
    const ratio = Number.isFinite(peakRatio)
      ? Math.max(0, Math.min(1, peakRatio))
      : parsePeakHoursRatio(safeTariff.peak_hours);
    const blended = safeKwh * (ratio * peakRate + (1 - ratio) * valleyRate);
    return {
      currency,
      cost: blended,
      peakRatio: ratio,
      rateLabel: explicitPeakHours
        ? `峰谷单价 峰${currency}${peakRate.toFixed(2)} / 谷${currency}${valleyRate.toFixed(2)} (${safeTariff.peak_hours.trim()})`
        : `峰谷单价 峰${currency}${peakRate.toFixed(2)} / 谷${currency}${valleyRate.toFixed(2)}`
    };
  }
  const flatRate = Number.isFinite(safeTariff.flat_rate)
    ? Math.max(0, safeTariff.flat_rate)
    : 0.56;
  return {
    currency,
    cost: safeKwh * flatRate,
    peakRatio: 1,
    rateLabel: `统一单价 ${currency}${flatRate.toFixed(2)}/kWh`
  };
}

function extractExplicitEntityPeakRatio(attrs) {
  const peakAttr = Number.parseFloat(attrs?.peak_kwh);
  const valleyAttr = Number.parseFloat(attrs?.valley_kwh);
  if (Number.isFinite(peakAttr) && Number.isFinite(valleyAttr) && peakAttr >= 0 && valleyAttr >= 0) {
    const sum = peakAttr + valleyAttr;
    if (sum > 0) {
      return Math.max(0, Math.min(1, peakAttr / sum));
    }
  }
  return null;
}

function resolveEntityPeakRatio(attrs, tariff) {
  const explicit = extractExplicitEntityPeakRatio(attrs);
  return explicit !== null ? explicit : parsePeakHoursRatio(tariff?.peak_hours);
}

function buildDemo14DaySeries(todayKwh, monthKwh, defaultPeakRatio = 13 / 24, nowMs = Date.now()) {
  const safeDefaultRatio = Number.isFinite(defaultPeakRatio)
    ? Math.max(0, Math.min(1, defaultPeakRatio))
    : 13 / 24;
  const avgDaily =
    todayKwh > 0 ? Math.max(4.5, todayKwh * 1.04) : Math.max(6.0, (monthKwh || 180) / 26);
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(nowMs - i * 86400000);
    const label = i === 0 ? '今日' : `${d.getMonth() + 1}/${d.getDate()}`;
    if (i === 0) {
      const kwh =
        todayKwh > 0
          ? Number(todayKwh.toFixed(2))
          : Number(Math.max(2.2, avgDaily).toFixed(1));
      days.push({ label, kwh, peakRatio: safeDefaultRatio });
      continue;
    }
    const wave = Math.sin((13 - i) * 0.95) * 0.16 + Math.cos((13 - i) * 1.7) * 0.08;
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    const kwh = Number(Math.max(2.2, avgDaily * (1 + wave + (isWeekend ? 0.12 : 0))).toFixed(1));
    const jitter = (((13 - i) % 5) - 2) * 0.015;
    const peakRatio = Number(Math.max(0, Math.min(1, safeDefaultRatio + jitter)).toFixed(2));
    days.push({ label, kwh, peakRatio });
  }
  return days;
}

// Per-container Recorder WS statistics cache with incremental window stitching + sealed IndexedDB persistence
const recorderCacheByContainer = new WeakMap();

async function readSealedDaysFromIdb(statId, nowMs, cache) {
  const sealedRows = [];
  for (let daysAgo = 14; daysAgo >= 1; daysAgo--) {
    const d = new Date(nowMs - daysAgo * 86400000);
    const dayKey = formatLocalDayKey(d);
    const dayEndMs = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
    if (!shouldSealDay(dayEndMs, nowMs)) continue;
    try {
      const hit = await cache.get(IDB_STORES.ENERGY_DAYS, buildEnergyDayCacheKey(statId, dayKey));
      if (hit && Number.isFinite(hit.kwh)) {
        sealedRows.push({
          start:
            hit.start ??
            new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime(),
          change: hit.kwh,
          dayKey
        });
      }
    } catch {
      // Ignore read errors
    }
  }
  return sealedRows;
}

function computeIncrementalDailyQueryWindow(prevRows, nowMs) {
  const fullWindowStartMs = nowMs - 14 * 86400000;
  if (!Array.isArray(prevRows) || prevRows.length === 0) {
    return { queryStartMs: fullWindowStartMs, cutMs: undefined };
  }

  const coveredSealedDays = new Set();
  for (const r of prevRows) {
    const ts = extractRowTsMs(r);
    if (!Number.isFinite(ts)) continue;
    const d = new Date(ts);
    const dayKey =
      typeof r.dayKey === 'string' && r.dayKey.trim() ? r.dayKey.trim() : formatLocalDayKey(d);
    const dayEndMs = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
    if (shouldSealDay(dayEndMs, nowMs)) {
      coveredSealedDays.add(dayKey);
    }
  }

  if (coveredSealedDays.size === 0) {
    return { queryStartMs: fullWindowStartMs, cutMs: undefined };
  }

  // Walk the 14-day window from oldest to today to locate the earliest missing or unsealed natural day
  const todayAnchor = new Date(nowMs);
  const todayMidnightMs = new Date(
    todayAnchor.getFullYear(),
    todayAnchor.getMonth(),
    todayAnchor.getDate(),
    0,
    0,
    0,
    0
  ).getTime();

  let firstUnsealedDayStartMs = todayMidnightMs;
  for (let daysAgo = 13; daysAgo >= 0; daysAgo--) {
    const d = new Date(nowMs - daysAgo * 86400000);
    const dayKey = formatLocalDayKey(d);
    const dayStartMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
    const dayEndMs = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
    if (!shouldSealDay(dayEndMs, nowMs) || !coveredSealedDays.has(dayKey)) {
      firstUnsealedDayStartMs = dayStartMs;
      break;
    }
  }

  const cutMs = firstUnsealedDayStartMs - INCREMENTAL_OVERLAP_MS;
  const queryStartMs = Math.max(fullWindowStartMs, cutMs);
  return { queryStartMs, cutMs };
}

function startRecorderFetchWithSealedCache({
  hass,
  statId,
  cacheState,
  baseTodayPeakRatio,
  nowMs,
  idbCache
}) {
  const cache = getSharedIdbCache(idbCache);
  const inMemRows = Array.isArray(cacheState.rawRows) ? cacheState.rawRows : [];
  const hasAsyncIdbStore =
    Boolean(idbCache) || (typeof globalThis !== 'undefined' && Boolean(globalThis.indexedDB));

  const fetchAndStitch = (prevRows) => {
    const { queryStartMs, cutMs } = computeIncrementalDailyQueryWindow(prevRows, nowMs);
    return Promise.resolve(
      hass.callWS({
        type: 'recorder/statistics_during_period',
        start_time: new Date(queryStartMs).toISOString(),
        end_time: new Date(nowMs).toISOString(),
        statistic_ids: [statId],
        period: 'day',
        types: ['change', 'state', 'sum']
      })
    ).then((wsRes) => {
      const incRows = Array.isArray(wsRes?.[statId]) ? wsRes[statId] : [];
      const stitchedRows =
        prevRows.length > 0
          ? mergeIncrementalWindow(prevRows, incRows, cutMs, { byDay: true })
          : incRows;

      cacheState.rawRows = stitchedRows;
      cacheState.lastEndMs = nowMs;

      // Persist newly sealed historical days asynchronously without blocking UI render
      void persistSealedEnergyDays({
        statId,
        wsRows: stitchedRows,
        defaultPeakRatio: baseTodayPeakRatio,
        nowMs,
        idbCache: cache
      });

      return parseRecorderDailyStatistics({ [statId]: stitchedRows }, statId, baseTodayPeakRatio, nowMs);
    });
  };

  // When in-memory rows exist or no IndexedDB is available in this runtime, callWS synchronously on entry
  if (inMemRows.length > 0 || !hasAsyncIdbStore) {
    return fetchAndStitch(inMemRows);
  }

  // After a page refresh in browser / IDB runtime: hydrate sealed days first so Recorder only fetches incremental tail
  return readSealedDaysFromIdb(statId, nowMs, cache).then((sealedRows) => fetchAndStitch(sealedRows));
}

export function renderEnergyTab({
  containerEl,
  bindings = {},
  states = {},
  hass = null,
  selectedDayIdx = 13,
  onSelectDay,
  nowMs = Date.now(),
  idbCache = null
}) {
  if (!containerEl) return;
  try {
    const isDemoMock = Boolean(hass?.__isDemoMock);
    const energyCfg = bindings?.energy && typeof bindings.energy === 'object' ? bindings.energy : {};
    const tariff = energyCfg.tariff && typeof energyCfg.tariff === 'object' ? energyCfg.tariff : {};
    const explicitPeakHours = hasConfiguredPeakHours(tariff);

    const totalPowerInfo = readNumericEntity(energyCfg.total_power_w_entity, states);
    const todayKwhInfo = readNumericEntity(energyCfg.today_kwh_entity, states);
    const monthKwhInfo = readNumericEntity(energyCfg.month_kwh_entity, states);

    const deviceRows = [];
    let sumDevicePower = 0;
    let sumDeviceKwh = 0;
    const rawDevices = Array.isArray(energyCfg.devices) ? energyCfg.devices : [];
    for (const dCfg of rawDevices) {
      if (!dCfg || typeof dCfg !== 'object' || !dCfg.name) continue;
      const pInfo = readNumericEntity(dCfg.power_entity, states);
      const kInfo = readNumericEntity(dCfg.kwh_entity, states);
      const powerW = pInfo ? Math.max(0, pInfo.value) : null;
      const kwh = kInfo ? Math.max(0, kInfo.value) : null;
      if (powerW !== null) sumDevicePower += powerW;
      if (kwh !== null) sumDeviceKwh += kwh;
      deviceRows.push({
        name: String(dCfg.name),
        room: dCfg.room ? String(dCfg.room) : '全屋',
        powerW,
        kwh
      });
    }

    deviceRows.sort((a, b) => (b.powerW ?? b.kwh ?? 0) - (a.powerW ?? a.kwh ?? 0));

    const totalPowerW = Math.max(0, totalPowerInfo ? totalPowerInfo.value : sumDevicePower);
    const hasDirectTodayKwh =
      Boolean(todayKwhInfo) || deviceRows.some((r) => r.kwh !== null);
    const baseTodayKwh = Math.max(0, todayKwhInfo ? todayKwhInfo.value : sumDeviceKwh);
    const explicitTodayPeakRatio = extractExplicitEntityPeakRatio(todayKwhInfo?.attributes);
    const baseTodayPeakRatio =
      explicitTodayPeakRatio !== null
        ? explicitTodayPeakRatio
        : parsePeakHoursRatio(tariff?.peak_hours);

    const hasRealMonthKwh = Boolean(monthKwhInfo);
    const seedMonthKwh = hasRealMonthKwh
      ? Math.max(0, monthKwhInfo.value)
      : isDemoMock
        ? Math.max(0, Number((baseTodayKwh * 24.5).toFixed(1)))
        : null;

    const explicitDaily =
      normalizeDailyHistory(todayKwhInfo?.attributes?.daily_history, baseTodayPeakRatio, nowMs) ||
      normalizeDailyHistory(monthKwhInfo?.attributes?.daily_history, baseTodayPeakRatio, nowMs);

    let recorderDays = null;
    let recorderLoading = false;
    const statId =
      parseDeviceBinding(energyCfg.today_kwh_entity).entity ||
      parseDeviceBinding(energyCfg.month_kwh_entity).entity;

    if (!explicitDaily && !isDemoMock && statId && typeof hass?.callWS === 'function') {
      const bucketKey = `${statId}:${Math.floor(nowMs / 300000)}`;
      let cacheState = recorderCacheByContainer.get(containerEl);
      if (!cacheState) {
        cacheState = { key: null, status: 'idle', days: null, rawRows: null, lastEndMs: null, seq: 0 };
        recorderCacheByContainer.set(containerEl, cacheState);
      }
      if (cacheState.key === bucketKey) {
        if (cacheState.status === 'ready') recorderDays = cacheState.days;
        else if (cacheState.status === 'loading') recorderLoading = true;
      } else {
        const reqSeq = ++cacheState.seq;
        cacheState.key = bucketKey;
        cacheState.status = 'loading';
        cacheState.days = null;
        recorderLoading = true;

        startRecorderFetchWithSealedCache({
          hass,
          statId,
          cacheState,
          baseTodayPeakRatio,
          nowMs,
          idbCache
        })
          .then((parsed) => {
            if (cacheState.seq !== reqSeq) return;
            cacheState.status = parsed ? 'ready' : 'empty';
            cacheState.days = parsed;
            if (typeof document === 'undefined' || !document) return;
            renderEnergyTab({
              containerEl,
              bindings,
              states,
              hass,
              selectedDayIdx,
              onSelectDay,
              nowMs,
              idbCache
            });
          })
          .catch(() => {
            if (cacheState.seq !== reqSeq) return;
            cacheState.status = 'empty';
            cacheState.days = null;
            if (typeof document === 'undefined' || !document) return;
            renderEnergyTab({
              containerEl,
              bindings,
              states,
              hass,
              selectedDayIdx,
              onSelectDay,
              nowMs,
              idbCache
            });
          });
      }
    }

    const rawDays =
      explicitDaily ||
      recorderDays ||
      (isDemoMock
        ? buildDemo14DaySeries(baseTodayKwh, seedMonthKwh, baseTodayPeakRatio, nowMs)
        : null);
    const days = rawDays ? rawDays.map((d) => ({ ...d })) : null;
    const showingDemoChart = !explicitDaily && !recorderDays && isDemoMock;

    const todaySeriesEntry =
      days && days.length >= 2 && days[days.length - 1]?.label === '今日'
        ? days[days.length - 1]
        : null;

    const todayKwh = todaySeriesEntry
      ? hasDirectTodayKwh
        ? baseTodayKwh
        : todaySeriesEntry.kwh
      : baseTodayKwh;
    const todayPeakRatio = todaySeriesEntry
      ? explicitTodayPeakRatio !== null
        ? explicitTodayPeakRatio
        : todaySeriesEntry.peakRatio
      : baseTodayPeakRatio;

    if (todaySeriesEntry) {
      todaySeriesEntry.kwh = todayKwh;
      todaySeriesEntry.peakRatio = todayPeakRatio;
    }

    const todayCost = estimateCost(todayKwh, tariff, todayPeakRatio);

    const monthKwh = hasRealMonthKwh
      ? seedMonthKwh
      : isDemoMock
        ? Math.max(0, Number((todayKwh * 24.5).toFixed(1)))
        : null;
    const monthPeakRatio = resolveEntityPeakRatio(monthKwhInfo?.attributes, tariff);
    const monthCost = monthKwh !== null ? estimateCost(monthKwh, tariff, monthPeakRatio) : null;

    const wrap = el('div', 'energy-tab-wrap');
    wrap.setAttribute('data-testid', 'energy-tab-content');

    // 1. Top 3 KPI cards
    const kpiGrid = el('div', 'energy-kpi-grid');

    const powerCard = el('div', 'energy-kpi-card');
    powerCard.setAttribute('data-testid', 'energy-kpi-power');
    powerCard.append(
      el('span', 'kpi-label', '当前全屋总功率'),
      el('div', 'kpi-value', `${Math.round(totalPowerW)} W`),
      el(
        'span',
        'kpi-sub',
        totalPowerW >= 1000 ? `约 ${(totalPowerW / 1000).toFixed(2)} kW 实时负载` : '低功耗平稳运行中'
      )
    );

    const todayCard = el('div', 'energy-kpi-card');
    todayCard.setAttribute('data-testid', 'energy-kpi-today');
    todayCard.append(
      el('span', 'kpi-label', '今日累计用电'),
      el('div', 'kpi-value', `${todayKwh.toFixed(1)} kWh`),
      el('span', 'kpi-sub', `估算电费 ${todayCost.currency}${todayCost.cost.toFixed(2)}`)
    );

    const monthCard = el('div', 'energy-kpi-card');
    monthCard.setAttribute('data-testid', 'energy-kpi-month');
    if (monthKwh !== null && monthCost !== null) {
      monthCard.append(
        el('span', 'kpi-label', '本月累计用电'),
        el('div', 'kpi-value', `${monthKwh.toFixed(1)} kWh`),
        el(
          'span',
          'kpi-sub',
          `${!hasRealMonthKwh && isDemoMock ? '演示估算 ' : '估算电费 '}${monthCost.currency}${monthCost.cost.toFixed(2)}`
        )
      );
    } else {
      monthCard.append(
        el('span', 'kpi-label', '本月累计用电'),
        el('div', 'kpi-value', '—'),
        el('span', 'kpi-sub', '未配置月电量传感器')
      );
    }

    kpiGrid.append(powerCard, todayCard, monthCard);
    wrap.append(kpiGrid);

    // 1.5 Optional Peak-Valley Efficiency Bar — rendered ONLY when `tariff.peak_hours` is explicitly configured!
    if (explicitPeakHours) {
      const peakPct = Math.round(todayPeakRatio * 100);
      const valleyPct = Math.max(0, 100 - peakPct);
      const touSection = el('section', 'energy-section-card energy-tou-card');
      touSection.setAttribute('data-testid', 'energy-tou-efficiency-bar');

      const touHead = el('div', 'energy-section-head');
      touHead.append(
        el('h3', 'energy-section-title', `峰谷用电占比（峰段 ${tariff.peak_hours.trim()}）`),
        el('span', 'energy-day-readout', `峰 ${peakPct}% · 谷 ${valleyPct}%`)
      );

      const touTrack = el('div', 'tou-split-track');
      const peakSeg = el('div', 'tou-seg-peak');
      peakSeg.style.width = `${peakPct}%`;
      const valleySeg = el('div', 'tou-seg-valley');
      valleySeg.style.width = `${valleyPct}%`;
      touTrack.append(peakSeg, valleySeg);

      touSection.append(touHead, touTrack);
      wrap.append(touSection);
    }

    // 2. 14-Day Daily Bar Trend SVG
    const chartSection = el('section', 'energy-section-card');
    const chartHeader = el('div', 'energy-section-head');
    chartHeader.append(el('h3', 'energy-section-title', '近 14 天每日用电趋势'));

    if (days && days.length >= 2) {
      const lastIdx = days.length - 1;
      const activeIdx = Math.max(0, Math.min(lastIdx, selectedDayIdx));
      const activeDay = days[activeIdx] || days[lastIdx];
      const activeDayCost =
        todaySeriesEntry && activeIdx === lastIdx
          ? todayCost
          : estimateCost(activeDay.kwh, tariff, activeDay.peakRatio);

      const headerRight = el('div', 'chart-card-head-right');
      if (showingDemoChart) {
        const demoBadge = el('span', 'demo-sample-badge', '演示示例数据');
        demoBadge.setAttribute('data-testid', 'energy-14d-demo-badge');
        headerRight.append(demoBadge);
      }

      const dayReadout = el(
        'span',
        'energy-day-readout',
        `${activeDay.label}：${activeDay.kwh.toFixed(1)} kWh · 约 ${activeDayCost.currency}${activeDayCost.cost.toFixed(2)}` +
          (tariff.mode === 'tou' && explicitPeakHours
            ? `（峰 ${Math.round(activeDay.peakRatio * 100)}% / 谷 ${Math.round((1 - activeDay.peakRatio) * 100)}%）`
            : '')
      );
      dayReadout.setAttribute('data-testid', 'energy-day-readout');
      headerRight.append(dayReadout);
      chartHeader.append(headerRight);

      const W = 560;
      const H = 132;
      const padL = 32;
      const padR = 10;
      const padT = 14;
      const padB = 26;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;
      const maxDayKwh = Math.max(5, ...days.map((d) => d.kwh)) * 1.12;

      const svg = svgEl('svg', {
        viewBox: `0 0 ${W} ${H}`,
        class: 'energy-bar-svg',
        'data-testid': 'energy-14d-svg',
        role: 'img',
        'aria-label': '近 14 天每日用电柱状图'
      });

      for (const frac of [0, 0.5, 1]) {
        const y = padT + plotH * (1 - frac);
        svg.append(
          svgEl('line', {
            x1: padL,
            y1: y.toFixed(1),
            x2: W - padR,
            y2: y.toFixed(1),
            class: 'chart-grid-line'
          })
        );
        const lbl = svgEl('text', {
          x: padL - 5,
          y: (y + 3.5).toFixed(1),
          'text-anchor': 'end',
          class: 'chart-axis-text'
        });
        lbl.textContent = `${Math.round(maxDayKwh * frac)}`;
        svg.append(lbl);
      }

      const slotW = plotW / days.length;
      const barW = Math.min(22, slotW * 0.58);
      days.forEach((d, idx) => {
        const cx = padL + slotW * (idx + 0.5);
        const barH = Math.max(3, (d.kwh / maxDayKwh) * plotH);
        const bx = cx - barW * 0.5;
        const by = padT + plotH - barH;
        const isSelected = idx === activeIdx;

        const g = svgEl('g', {
          class: `energy-bar-group${isSelected ? ' selected' : ''}`,
          'data-day-index': String(idx),
          style: 'cursor:pointer;'
        });
        g.append(
          svgEl('rect', {
            x: (cx - slotW * 0.48).toFixed(1),
            y: padT,
            width: (slotW * 0.96).toFixed(1),
            height: plotH + padB,
            fill: 'transparent'
          })
        );
        g.append(
          svgEl('rect', {
            x: bx.toFixed(1),
            y: by.toFixed(1),
            width: barW.toFixed(1),
            height: barH.toFixed(1),
            rx: '4',
            class: 'energy-bar-rect'
          })
        );

        if ((lastIdx - idx) % 2 === 0) {
          const xt = svgEl('text', {
            x: cx.toFixed(1),
            y: H - 6,
            'text-anchor': 'middle',
            class: 'chart-axis-text',
            'data-testid': 'energy-x-tick',
            'data-tick-index': String(idx)
          });
          xt.textContent = d.label;
          g.append(xt);
        }

        g.addEventListener('click', () => onSelectDay?.(idx));
        g.addEventListener('pointerenter', (ev) => {
          if (ev.pointerType === 'mouse') onSelectDay?.(idx);
        });
        svg.append(g);
      });

      chartSection.append(chartHeader, svg);
    } else {
      const emptyMsg = recorderLoading
        ? '正在读取近 14 日分日统计...'
        : '暂未获取到近 14 日分日统计（需在 HA 开启电量长期统计 Recorder）';
      const emptyBox = el('div', 'empty-state-card', emptyMsg);
      emptyBox.setAttribute(
        'data-testid',
        recorderLoading ? 'energy-14d-loading' : 'energy-14d-empty'
      );
      chartSection.append(chartHeader, emptyBox);
    }
    wrap.append(chartSection);

    // 3. Per-device power & consumption ranking bars
    if (deviceRows.length > 0) {
      const rankSection = el('section', 'energy-section-card');
      rankSection.setAttribute('data-testid', 'energy-device-ranking');
      rankSection.append(el('h3', 'energy-section-title', '分设备实时功率与耗电排行'));

      const peakMetric = Math.max(
        1,
        ...deviceRows.map((r) => (r.powerW !== null ? r.powerW : (r.kwh ?? 0) * 100))
      );
      const list = el('div', 'energy-rank-list');
      for (const row of deviceRows) {
        const metric = row.powerW !== null ? row.powerW : (row.kwh ?? 0) * 100;
        const pct = Math.max(4, Math.min(100, Math.round((metric / peakMetric) * 100)));
        const itemNode = el('div', 'energy-rank-row');

        const topLine = el('div', 'energy-rank-head');
        topLine.append(
          el('span', 'energy-rank-name', `${row.room} · ${row.name}`),
          el(
            'span',
            'energy-rank-val',
            [
              row.powerW !== null ? `${Math.round(row.powerW)} W` : null,
              row.kwh !== null ? `今日 ${row.kwh.toFixed(2)} kWh` : null
            ]
              .filter(Boolean)
              .join(' · ')
          )
        );

        const track = el('div', 'energy-rank-track');
        const fill = el('div', 'energy-rank-fill');
        fill.style.width = `${pct}%`;
        track.append(fill);

        itemNode.append(topLine, track);
        list.append(itemNode);
      }
      rankSection.append(list);
      wrap.append(rankSection);
    }

    const tariffNote = el(
      'div',
      'energy-tariff-footnote',
      `按自定义单价估算（${todayCost.rateLabel}），实际账单以供电局结算为准。`
    );
    wrap.append(tariffNote);

    containerEl.replaceChildren(wrap);
  } catch {
    const fallbackWrap = el('div', 'energy-tab-wrap');
    const errCard = el(
      'div',
      'empty-state-card',
      '能源传感器属性存在异常格式，已安全隔离，请检查 bindings.energy 实体状态。'
    );
    errCard.setAttribute('data-testid', 'energy-tab-error-fallback');
    fallbackWrap.append(errCard);
    containerEl.replaceChildren(fallbackWrap);
  }
}
